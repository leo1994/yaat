import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseVerdict } from '../src/check.ts';
import { buildClaudeArgs, describeEvent } from '../src/claude.ts';
import { parseFrontmatter } from '../src/frontmatter.ts';
import { run, taskStatus } from '../src/runner.ts';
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

  test('the CLI status reads only the folders', async () => {
    await run(root, { request: 'Add hello.txt' }, scriptedIO(['stop']), deps());
    const r = spawnSync(process.execPath, [BIN, 'status'], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /001-add-hello-txt {2}… 01_plan {2}· 02_build {2}· 03_review {2}— waiting for a check at 01_plan/);
  });
});
