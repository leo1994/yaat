import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseVerdict } from '../src/check.ts';
import { buildClaudeArgs, describeEvent } from '../src/claude.ts';
import { parseFrontmatter } from '../src/frontmatter.ts';
import { formatDuration, run, taskStatus } from '../src/runner.ts';
import { listTasks, slugify } from '../src/workspace.ts';
import { deps, fakeCalls, makeRepo, scriptedIO } from './helpers.ts';

const BIN = fileURLToPath(new URL('../bin/yaat.js', import.meta.url));

describe('frontmatter', () => {
  test('reads values and one-line lists, quotes included', () => {
    const { data, body } = parseFrontmatter('---\ncheck: human\nallow: [Read, "Bash(git commit *)", \'Edit(a, b/**)\']\n---\n# Body\n');
    assert.equal(data.check, 'human');
    assert.deepEqual(data.allow, ['Read', 'Bash(git commit *)', 'Edit(a, b/**)']);
    assert.equal(body, '# Body\n');
  });

  test('fails loudly on anything outside the subset', () => {
    assert.throws(() => parseFrontmatter('---\nallow:\n  - Read\n---\n'), /unsupported frontmatter line/);
    assert.throws(() => parseFrontmatter('---\na: 1\na: 2\n---\n'), /appears twice/);
    assert.throws(() => parseFrontmatter('---\na: [x, "y]\n---\n'), /unclosed quote/);
  });
});

describe('verdicts', () => {
  test('pass and fail with a reason', () => {
    assert.deepEqual(parseVerdict('pass'), { status: 'pass' });
    assert.deepEqual(parseVerdict('PASS (Leo)'), { status: 'pass' });
    assert.deepEqual(parseVerdict('fail: tests are red'), { status: 'fail', reason: 'tests are red' });
    assert.equal(parseVerdict('looks good'), null);
  });
});

describe('claude events', () => {
  test('tool calls, refusals and the result become short lines', () => {
    const tool = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'hm' }, { type: 'tool_use', name: 'Read', input: { file_path: '/repo/src/a.ts' } }] } });
    assert.equal(describeEvent(tool, '/repo'), '    · Read src/a.ts');
    const refused = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: 'Permission to use Bash has been denied' }] } });
    assert.match(describeEvent(refused, '/repo')!, /refused/);
    const result = JSON.stringify({ type: 'result', result: 'Wrote the plan.', num_turns: 4, duration_ms: 61000 });
    assert.equal(describeEvent(result, '/repo'), 'Wrote the plan.\n    (4 turns, 61s)');
    assert.equal(describeEvent(JSON.stringify({ type: 'system', subtype: 'init' }), '/repo'), null);
    assert.equal(describeEvent('plain text', '/repo'), 'plain text');
  });
});

describe('claude arguments', () => {
  test('always dontAsk, always the standing denies, never a bypass', () => {
    const args = buildClaudeArgs({ prompt: 'x', allow: ['Read', 'Edit(a/**)'], deny: [] });
    assert.deepEqual(args.slice(0, 2), ['-p', 'x']);
    assert.equal(args[args.indexOf('--permission-mode') + 1], 'dontAsk');
    assert.ok(args.includes('Bash(git push *)'));
    assert.ok(args.includes('--strict-mcp-config'), 'a stage never loads the person\'s MCP servers');
    assert.ok(args.includes('Edit(**/check.md)'));
    assert.throws(() => buildClaudeArgs({ prompt: 'x', allow: ['--dangerously-skip-permissions'], deny: [] }), /never/);
  });
});

test('slugify keeps it short and plain', () => {
  assert.equal(slugify('Adicionar o modo bandeiras da Ásia!'), 'adicionar-o-modo-bandeiras-da-asia');
  assert.equal(slugify('???'), 'task');
  assert.ok(slugify('a very long request that keeps going and going and going').length <= 40);
});

describe('running a task', () => {
  let root: string;
  let log: string;
  let cwd: string;

  beforeEach(() => {
    root = makeRepo();
    log = join(root, '..', `${root.split('/').pop()}.calls`);
    process.env.FAKE_LOG = log;
    cwd = process.cwd();
    process.chdir(root); // the fake claude works relative to the repo, like the real one
  });

  afterEach(() => {
    process.chdir(cwd);
    delete process.env.FAKE_LOG;
    delete process.env.FAKE_REVIEW;
    delete process.env.FAKE_BUILD_PASS_AFTER;
  });

  const stageDir = (stage: string) => join(listTasks(root)[0].dir, stage);
  const check = (stage: string) => readFileSync(join(stageDir(stage), 'check.md'), 'utf8');

  test('happy path: plan approved, tests pass, review confirmed', async () => {
    const io = scriptedIO(['ok', 'ok']);
    assert.equal(await run(root, { request: 'Add hello.txt' }, io, deps()), 0);
    assert.match(check('01_plan'), /^pass\n/);
    assert.match(check('02_build'), /^pass\n/);
    assert.match(check('03_review'), /^pass\n[\s\S]*confirmed by Tester/);
    assert.match(io.text(), /Done: every check in 001-add-hello-txt passed/);
    assert.match(io.text(), /    · Read .yaat\/tasks\/001-add-hello-txt\/01_plan\/CONTEXT.md/);
    assert.match(io.text(), /fake claude: 01_plan done\n    \(3 turns, 4s\)/);
    const calls = fakeCalls(log);
    assert.deepEqual(calls.map((c) => c.stage), ['01_plan', '02_build', '03_review']);
    for (const c of calls) {
      assert.equal(c.args[c.args.indexOf('--permission-mode') + 1], 'dontAsk');
      assert.ok(!c.args.some((a) => /bypass/i.test(a)));
    }
    const plan = calls[0].args;
    assert.ok(plan.includes('Edit(.yaat/tasks/001-add-hello-txt/01_plan/output/**)'), 'the plan may only write its own output');
    assert.ok(calls[1].args.includes('Bash(node check.js *)'), 'the build may run the project tests');
    assert.ok(!calls[2].args.includes('Bash(node check.js *)'), 'the review reads the build check instead of running the tests again');
    assert.equal(execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), 'yaat/001-add-hello-txt');
  });

  test('stop leaves the output on disk, and run picks up at the check', async () => {
    const first = scriptedIO(['stop']);
    assert.equal(await run(root, { request: 'Add hello.txt' }, first, deps()), 0);
    assert.ok(existsSync(join(stageDir('01_plan'), 'output', 'plan.md')));
    assert.ok(!existsSync(join(stageDir('01_plan'), 'check.md')));
    assert.equal(taskStatus(root, listTasks(root)[0]).summary, 'waiting for a check at 01_plan');

    const second = scriptedIO(['ok', 'ok']);
    assert.equal(await run(root, {}, second, deps()), 0);
    assert.deepEqual(fakeCalls(log).map((c) => c.stage), ['01_plan', '02_build', '03_review'], 'the plan ran only once');
  });

  test('a failed plan runs again with the reason as feedback, and history keeps the old attempt', async () => {
    const io = scriptedIO(['fail: too vague', 'ok', 'ok']);
    assert.equal(await run(root, { request: 'Add hello.txt' }, io, deps()), 0);
    const calls = fakeCalls(log);
    assert.deepEqual(calls.map((c) => c.stage), ['01_plan', '01_plan', '02_build', '03_review']);
    assert.match(calls[1].args[1], /Read .*01_plan\/feedback\.md before anything else/);
    assert.match(readFileSync(join(stageDir('01_plan'), 'feedback.md'), 'utf8'), /too vague/);
    const history = readdirSync(join(stageDir('01_plan'), 'history'));
    assert.ok(history.some((n) => n.startsWith('check-')));
    assert.ok(history.some((n) => n.startsWith('output-')));
  });

  test('a failing test script offers a retry with the failure as input', async () => {
    process.env.FAKE_BUILD_PASS_AFTER = '2';
    const io = scriptedIO(['ok', 'retry', 'ok']);
    assert.equal(await run(root, { request: 'Add hello.txt' }, io, deps()), 0);
    assert.deepEqual(fakeCalls(log).map((c) => c.stage), ['01_plan', '02_build', '02_build', '03_review']);
    assert.match(io.text(), /✗ 02_build: `node check.js` failed/);
    assert.match(check('02_build'), /^pass\n/);
  });

  const flakyTests = () => {
    // Fails the first time it runs, passes after that: a flaky test.
    writeFileSync(join(root, 'flaky.js'), "const fs = require('fs');\nconst n = (fs.existsSync('.flaky') ? Number(fs.readFileSync('.flaky', 'utf8')) : 0) + 1;\nfs.writeFileSync('.flaky', String(n));\nprocess.exit(n === 1 ? 1 : 0);\n");
    const project = join(root, '.yaat', '_shared', 'project.md');
    writeFileSync(project, readFileSync(project, 'utf8').replace(/^test_command: .*$/m, 'test_command: node flaky.js'));
  };

  test('recheck runs only the check again: the build is not redone', async () => {
    flakyTests();
    const io = scriptedIO(['ok', 'recheck', 'ok']);
    assert.equal(await run(root, { request: 'Add hello.txt' }, io, deps()), 0);
    assert.deepEqual(fakeCalls(log).map((c) => c.stage), ['01_plan', '02_build', '03_review']);
    assert.match(check('02_build'), /^pass\n/);
    assert.ok(readdirSync(join(stageDir('02_build'), 'history')).some((n) => n.startsWith('check-')), 'the failed check is kept in history');
    assert.ok(!existsSync(join(stageDir('02_build'), 'feedback.md')), 'no stale feedback left behind');
  });

  test('after stopping on a failed script check, run asks again instead of redoing the stage', async () => {
    flakyTests();
    assert.equal(await run(root, { request: 'Add hello.txt' }, scriptedIO(['ok', 'stop']), deps()), 0);
    assert.match(check('02_build'), /^fail: `node flaky\.js` failed/);
    const again = scriptedIO(['recheck', 'ok']);
    assert.equal(await run(root, {}, again, deps()), 0);
    assert.match(again.text(), /02_build failed its check/);
    assert.deepEqual(fakeCalls(log).map((c) => c.stage), ['01_plan', '02_build', '03_review'], 'the build ran once');
  });

  test('a failed review stops the task; only --from sends it back', async () => {
    process.env.FAKE_REVIEW = 'fail';
    const first = scriptedIO(['ok', 'ok']);
    assert.equal(await run(root, { request: 'Add hello.txt' }, first, deps()), 0);
    assert.match(check('03_review'), /^fail: hello\.txt is not polite enough/);
    assert.match(first.text(), /yaat run --from 02_build/);

    const again = scriptedIO([]);
    assert.equal(await run(root, {}, again, deps()), 0);
    assert.equal(fakeCalls(log).length, 3, 'nothing goes back on its own');
    assert.match(again.text(), /stopped at 03_review/);

    const back = scriptedIO(['ok']);
    assert.equal(await run(root, { from: '02_build' }, back, deps()), 0);
    const calls = fakeCalls(log);
    assert.deepEqual(calls.slice(3).map((c) => c.stage), ['02_build', '03_review']);
    assert.match(readFileSync(join(stageDir('02_build'), 'feedback.md'), 'utf8'), /not polite enough/);
    assert.match(check('03_review'), /^pass\n/);
    assert.match(back.text(), /Done/);
  });

  test('express: build and review, no plan; the review runs on its contract model', async () => {
    const io = scriptedIO(['ok']);
    assert.equal(await run(root, { request: 'Fix the typo', template: 'express' }, io, deps()), 0);
    const calls = fakeCalls(log);
    assert.deepEqual(calls.map((c) => c.stage), ['01_build', '02_review']);
    assert.equal(calls[1].args[calls[1].args.indexOf('--model') + 1], 'sonnet');
    assert.ok(!calls[0].args.includes('--model'), 'no model in the contract: the person keeps their default');
    assert.match(readFileSync(join(listTasks(root)[0].dir, 'request.md'), 'utf8'), /^template: express$/m);
    assert.match(io.text(), /Done/);
  });

  test('--from with a note: the note goes to the stage in feedback.md', async () => {
    await run(root, { request: 'Add hello.txt' }, scriptedIO(['stop']), deps());
    assert.equal(await run(root, { from: '01_plan', note: 'ele = the flag, in the daily challenge' }, scriptedIO(['ok', 'ok']), deps()), 0);
    const feedback = readFileSync(join(stageDir('01_plan'), 'feedback.md'), 'utf8');
    assert.match(feedback, /Tester says:\n\n> ele = the flag, in the daily challenge/);
    assert.match(fakeCalls(log)[1].args[1], /feedback\.md before anything else/);
  });

  test('every stage logs where its time went, and status adds it up', async () => {
    await run(root, { request: 'Add hello.txt' }, scriptedIO(['ok', 'ok']), deps());
    const plan = readFileSync(join(stageDir('01_plan'), 'log.md'), 'utf8');
    assert.match(plan, /^- \S+ session \d+s$/m);
    assert.match(plan, /^- \S+ you \d+s$/m);
    assert.match(readFileSync(join(stageDir('02_build'), 'log.md'), 'utf8'), /^- \S+ check \d+s$/m);
    appendFileSync(join(stageDir('01_plan'), 'log.md'), '- 2026-12-07T12:00:00.000Z session 125s\n');
    const r = spawnSync(process.execPath, [BIN, 'status'], { cwd: root, encoding: 'utf8' });
    assert.match(r.stdout, /✓ 01_plan 2m0\ds/);
    assert.match(r.stdout, /time: \S+ \(Claude 2m0\ds, checks \S+, waiting for you \S+\)/);
    assert.equal(formatDuration(42), '42s');
    assert.equal(formatDuration(192), '3m12s');
    assert.equal(formatDuration(3720), '1h02m');
  });

  test('a new task started on a finished task branch starts from that task base', async () => {
    await run(root, { request: 'Add hello.txt' }, scriptedIO(['ok', 'ok']), deps());
    await run(root, { request: 'Second task' }, scriptedIO(['stop']), deps());
    assert.match(readFileSync(join(listTasks(root)[1].dir, 'request.md'), 'utf8'), /^base: main$/m);
  });

  test('the CLI status reads only the folders', async () => {
    await run(root, { request: 'Add hello.txt' }, scriptedIO(['stop']), deps());
    const r = spawnSync(process.execPath, [BIN, 'status'], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /001-add-hello-txt {2}… 01_plan {2}· 02_build {2}· 03_review {2}— waiting for a check at 01_plan/);
  });
});
