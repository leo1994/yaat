#!/usr/bin/env node
// A stand-in for `claude -p` in tests: it reads the stage from the prompt and writes what the
// contract asks for, without calling any model. It also records how it was called.
//
// FAKE_REVIEW=fail        the review proposes "fail: ..."
// FAKE_BUILD_PASS_AFTER=n the build only makes the tests pass from its n-th run on
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const prompt = args[args.indexOf('-p') + 1];
const stage = /^Stage: (.+)$/m.exec(prompt)[1];
const name = stage.split('/').pop();
const out = join(stage, 'output');
mkdirSync(out, { recursive: true });

const logFile = process.env.FAKE_LOG;
if (logFile) appendFileSync(logFile, JSON.stringify({ stage: name, args }) + '\n');

const feedback = existsSync(join(stage, 'feedback.md')) ? readFileSync(join(stage, 'feedback.md'), 'utf8') : '';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();

const role = name.replace(/^\d{2}_/, '');
const sibling = (r) => readdirSync(join(stage, '..')).find((n) => n.endsWith(`_${r}`));

if (role === 'plan') {
  writeFileSync(join(out, 'plan.md'), `# Plan\n\n1. Add hello.txt\n${feedback ? '\n(revised after feedback)\n' : ''}`);
} else if (role === 'build') {
  if (process.env.FAKE_SLEEP) execFileSync('sleep', [process.env.FAKE_SLEEP]);
  const req = readFileSync(join(stage, '..', 'request.md'), 'utf8');
  const branch = /^branch: (.+)$/m.exec(req)[1];
  const base = /^base: (.+)$/m.exec(req)[1];
  const branches = git('branch', '--list', branch);
  if (branches) git('switch', branch);
  else git('switch', '-c', branch, base);
  const countFile = join(stage, '..', '.build-runs');
  const runs = (existsSync(countFile) ? Number(readFileSync(countFile, 'utf8')) : 0) + 1;
  writeFileSync(countFile, String(runs));
  const passAfter = Number(process.env.FAKE_BUILD_PASS_AFTER || 1);
  writeFileSync('hello.txt', runs >= passAfter ? 'ok\n' : 'broken\n');
  git('add', 'hello.txt');
  git('commit', '-q', '--allow-empty', '-m', `yaat build run ${runs}`);
  writeFileSync(join(out, 'summary.md'), `# Summary\n\nWrote hello.txt (run ${runs}).\n${feedback ? 'Used the feedback.\n' : ''}`);
} else if (role === 'review') {
  const summary = readFileSync(join(stage, '..', sibling('build'), 'output', 'summary.md'), 'utf8');
  const fixed = summary.includes('Used the feedback');
  const verdict = process.env.FAKE_REVIEW === 'fail' && !fixed ? 'fail: hello.txt is not polite enough' : 'pass';
  writeFileSync(join(out, 'review.md'), `${verdict}\n\n- looked at hello.txt\n`);
}
if (args.includes('stream-json')) {
  // Same shape as Claude Code's stream-json events.
  const emit = (e) => console.log(JSON.stringify(e));
  emit({ type: 'system', subtype: 'init' });
  emit({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: join(process.cwd(), stage, 'CONTEXT.md') } }] } });
  emit({ type: 'result', subtype: 'success', is_error: false, num_turns: 3, duration_ms: 4200, result: `fake claude: ${name} done` });
} else {
  console.log(`fake claude: ${name} done`);
}
