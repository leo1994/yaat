// Runs a task's stages in order. Every decision is read from, and written to, the task folder.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { archive, firstLine, parseVerdict, readCheck, writeCheck, type Verdict } from './check.ts';
import { buildClaudeArgs, runClaude, stagePrompt } from './claude.ts';
import {
  createTask,
  currentBranch,
  ensureInit,
  ensureTemplate,
  hasOutput,
  listStages,
  listTasks,
  readContract,
  readTaskMeta,
  readTestCommand,
  type Contract,
  type Stage,
  type Task,
} from './workspace.ts';

export interface IO {
  log(line: string): void;
  /** Returns the answer, or null when there is no one left to answer (end of input). */
  ask(question: string): Promise<string | null>;
}

export interface Deps {
  claudeBin: string;
  now(): Date;
  who: string;
  /** Where the test command's output goes while it runs (the terminal, in the CLI). */
  stream?: (chunk: string) => void;
}

/** Runs the project's test command, showing its output live and keeping the last lines for check.md. */
function runScript(command: string, root: string, deps: Deps): Promise<{ code: number | null; tail: string }> {
  return new Promise((resolve) => {
    // CI=1 keeps test runners out of watch mode; no stdin, so nothing can wait on a keypress.
    const child = spawn(command, { cwd: root, shell: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: process.env.CI ?? '1' } });
    let buffer = '';
    const onData = (d: Buffer) => {
      const s = d.toString();
      deps.stream?.(s);
      buffer = (buffer + s).slice(-200_000);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    const timer = setTimeout(() => child.kill('SIGTERM'), 30 * 60 * 1000);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: null, tail: String(err) });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, tail: buffer.trimEnd().split('\n').slice(-80).join('\n') });
    });
  });
}

type Outcome = 'next' | 'again' | 'recheck' | 'stop' | 'halt';

export type TimeEvent = 'session' | 'check' | 'you';

/** Each stage keeps a plain-text log of where its time went: the Claude session, the check, and the wait for a person. */
function logTime(stage: Stage, event: TimeEvent, ms: number, when: Date): void {
  const file = join(stage.dir, 'log.md');
  if (!existsSync(file)) writeFileSync(file, '# Time spent\n\n');
  appendFileSync(file, `- ${when.toISOString()} ${event} ${Math.round(ms / 1000)}s\n`);
}

export function readTimes(stage: Stage): Record<TimeEvent, number> {
  const totals: Record<TimeEvent, number> = { session: 0, check: 0, you: 0 };
  const file = join(stage.dir, 'log.md');
  if (!existsSync(file)) return totals;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^- \S+ (session|check|you) (\d+)s$/.exec(line.trim());
    if (m) totals[m[1] as TimeEvent] += Number(m[2]);
  }
  return totals;
}

export function formatDuration(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m${String(secs % 60).padStart(2, '0')}s`;
  return `${Math.floor(secs / 3600)}h${String(Math.floor((secs % 3600) / 60)).padStart(2, '0')}m`;
}

export interface RunOptions {
  request?: string;
  /** Which template a new task is copied from (default: task). */
  template?: string;
  from?: string;
  /** With --from: a note from the person, passed to the stage in feedback.md. */
  note?: string;
}

export async function run(root: string, opts: RunOptions, io: IO, deps: Deps): Promise<number> {
  ensureInit(root, io.log);
  let task: Task;
  if (opts.request !== undefined) {
    if (opts.from) throw new Error('--from sends an existing task back; it does not go with a new request');
    const template = opts.template ?? 'task';
    ensureTemplate(root, template, io.log);
    task = createTask(root, opts.request, deps.now(), template);
    const meta = readTaskMeta(task);
    io.log(`Task ${task.name} created. Branch: ${meta.branch} (from ${meta.base}).`);
  } else {
    const open = openTask(root);
    if (!open) {
      io.log('No open task. Start one with: yaat run "<what to do>"');
      return 1;
    }
    task = open;
    io.log(`Task ${task.name}.`);
  }
  if (opts.note && !opts.from) throw new Error('a note goes with --from: yaat run --from <stage> "<note>"');
  if (opts.from) sendBack(root, task, opts.from, opts.note, io, deps);
  return runStages(root, task, io, deps);
}

export function openTask(root: string): Task | null {
  const tasks = listTasks(root);
  for (let i = tasks.length - 1; i >= 0; i--) {
    if (!isDone(root, tasks[i])) return tasks[i];
  }
  return null;
}

function isDone(root: string, task: Task): boolean {
  return listStages(root, task).every((s) => readCheck(s.dir).status === 'pass');
}

function findStage(stages: Stage[], name: string): number {
  const i = stages.findIndex((s) => s.name === name || s.name.startsWith(`${name}_`) || s.name.slice(0, 2) === name);
  if (i === -1) throw new Error(`no stage "${name}"; stages are ${stages.map((s) => s.name).join(', ')}`);
  return i;
}

/** A person sends the task back to an earlier stage. The latest failure goes along as that stage's feedback. */
function sendBack(root: string, task: Task, from: string, note: string | undefined, io: IO, deps: Deps): void {
  const stages = listStages(root, task);
  const start = findStage(stages, from);
  let failed: { stage: Stage; reason: string } | null = null;
  for (let i = stages.length - 1; i >= start; i--) {
    const c = readCheck(stages[i].dir);
    if (c.status === 'fail') {
      failed = { stage: stages[i], reason: c.reason };
      break;
    }
  }
  for (let i = start; i < stages.length; i++) {
    for (const name of ['check.md', 'feedback.md', 'output']) archive(stages[i].dir, name);
  }
  const target = stages[start];
  const lines = [`Sent back to ${target.name} by ${deps.who} on ${deps.now().toISOString()}.`, ''];
  if (note && note.trim() !== '') lines.push(`${deps.who} says:`, '', ...note.trim().split('\n').map((l) => `> ${l}`), '');
  if (failed) {
    lines.push(`The ${failed.stage.name} check said:`, '', `> fail: ${failed.reason}`, '');
    lines.push(`Its full output is now in \`${failed.stage.rel}/history/\` (the newest output-* folder).`);
  } else if (!note) {
    lines.push('No later stage had failed and there was no note: the person asked for this stage to run again.');
  }
  writeFeedback(target, lines.join('\n'));
  io.log(`Sent back to ${target.name}.`);
}

function writeFeedback(stage: Stage, body: string): void {
  archive(stage.dir, 'feedback.md');
  writeFileSync(join(stage.dir, 'feedback.md'), `# Why this stage runs again\n\n${body.trim()}\n`);
}

async function runStages(root: string, task: Task, io: IO, deps: Deps): Promise<number> {
  const stages = listStages(root, task);
  if (stages.length === 0) throw new Error(`${task.rel} has no stages`);
  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i];
    const contract = readContract(stage);
    for (;;) {
      const state = readCheck(stage.dir);
      if (state.status === 'pass') break;
      if (state.status === 'fail') {
        if (contract.check === 'agent') {
          stoppedHint(io, stage, state.reason, stages[i - 1]);
          return 0;
        }
        if (contract.check === 'script' && hasOutput(stage)) {
          // A script check failed earlier and the person stopped: ask again what to do with the stage's work.
          io.log(`${stage.name} failed its check: ${state.reason}`);
          const choice = await askScriptChoice(io, stage, deps);
          if (choice === 'stop') {
            io.log(`Stopped at ${stage.name}. Run "yaat run" to continue from here.`);
            return 0;
          }
          if (choice === 'recheck') {
            archive(stage.dir, 'check.md');
            archive(stage.dir, 'feedback.md');
            continue;
          }
        }
        // Run the stage again, with the reason in feedback.md.
        archive(stage.dir, 'check.md');
        archive(stage.dir, 'output');
      }
      if (!hasOutput(stage)) {
        const started = Date.now();
        const code = await runSession(root, stage, contract, io, deps);
        logTime(stage, 'session', Date.now() - started, deps.now());
        if (code !== 0) {
          archive(stage.dir, 'output');
          io.log(`Claude Code exited with code ${code} in ${stage.name}; nothing was checked. Run "yaat run" to try this stage again.`);
          return 1;
        }
        if (!hasOutput(stage)) {
          io.log(`${stage.name} finished without writing anything to ${stage.rel}/output/.`);
        }
      }
      const outcome = await checkStage(root, task, stage, contract, io, deps);
      if (outcome === 'next') break;
      if (outcome === 'stop') {
        io.log(`Stopped at ${stage.name}. Run "yaat run" to continue from here.`);
        return 0;
      }
      if (outcome === 'halt') {
        const c = readCheck(stage.dir);
        stoppedHint(io, stage, c.status === 'fail' ? c.reason : 'failed', stages[i - 1]);
        return 0;
      }
      if (outcome === 'recheck') {
        // Only the check runs again: the stage's work stays (a flaky test, a fixed environment).
        archive(stage.dir, 'check.md');
        archive(stage.dir, 'feedback.md');
        continue;
      }
      // 'again': run this stage once more, with the reason in feedback.md.
      archive(stage.dir, 'check.md');
      archive(stage.dir, 'output');
    }
  }
  const meta = readTaskMeta(task);
  io.log(`Done: every check in ${task.name} passed. The change is on ${meta.branch}.`);
  return 0;
}

function stoppedHint(io: IO, stage: Stage, reason: string, previous: Stage | undefined): void {
  io.log(`The task stopped at ${stage.name}: fail: ${reason}`);
  if (previous) io.log(`To send it back, with that reason as input: yaat run --from ${previous.name}`);
  io.log(`To review it again instead: yaat run --from ${stage.name}`);
}

async function runSession(root: string, stage: Stage, contract: Contract, io: IO, deps: Deps): Promise<number> {
  mkdirSync(join(stage.dir, 'output'), { recursive: true });
  const prompt = stagePrompt(stage.rel, existsSync(join(stage.dir, 'feedback.md')));
  const args = buildClaudeArgs({ prompt, allow: contract.allow, deny: contract.deny, model: contract.model });
  io.log(`▸ ${stage.name}: running Claude Code${contract.model ? ` (${contract.model})` : ''}…`);
  return runClaude(root, args, deps.claudeBin, io.log);
}

function showOutput(stage: Stage, io: IO): void {
  const dir = join(stage.dir, 'output');
  const files = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.md')).sort() : [];
  for (const f of files) {
    const lines = readFileSync(join(dir, f), 'utf8').trimEnd().split('\n');
    io.log(`\n── ${stage.rel}/output/${f} ${'─'.repeat(8)}`);
    io.log(lines.slice(0, 120).join('\n'));
    if (lines.length > 120) io.log(`… (${lines.length - 120} more lines in the file)`);
  }
  io.log('');
}

/** After a failed script check: check again (flaky test), run the stage again with the failure, or stop. */
async function askScriptChoice(io: IO, stage: Stage, deps: Deps): Promise<'recheck' | 'again' | 'stop'> {
  io.log('  recheck: run only the check again; the work stays (for a flaky test)');
  io.log('  retry:   run the stage again, with this failure as its input');
  io.log('  stop:    leave it as it is');
  const started = Date.now();
  try {
    for (;;) {
      const raw = await io.ask('Your choice [recheck / retry / stop]: ');
      if (raw === null || /^(stop|q|quit)$/i.test(raw.trim())) return 'stop';
      if (/^(recheck|check|c)$/i.test(raw.trim())) return 'recheck';
      if (/^(retry|r)$/i.test(raw.trim())) return 'again';
      io.log('Answer recheck, retry or stop.');
    }
  } finally {
    logTime(stage, 'you', Date.now() - started, deps.now());
  }
}

type Answer = { kind: 'ok' } | { kind: 'fail'; reason: string } | { kind: 'stop' };

async function askVerdict(io: IO, stage: Stage, deps: Deps): Promise<Answer> {
  const started = Date.now();
  try {
    return await askVerdictLoop(io);
  } finally {
    logTime(stage, 'you', Date.now() - started, deps.now());
  }
}

async function askVerdictLoop(io: IO): Promise<Answer> {
  for (;;) {
    const raw = await io.ask('Your check [ok / fail: <reason> / stop]: ');
    if (raw === null) return { kind: 'stop' };
    const a = raw.trim();
    if (/^(ok|y|yes|pass)$/i.test(a)) return { kind: 'ok' };
    if (/^(stop|q|quit)$/i.test(a)) return { kind: 'stop' };
    const m = /^fail\b\s*:?\s*(.*)$/i.exec(a);
    if (m) {
      if (m[1].trim() === '') {
        io.log('Say why, so the next attempt can use it: fail: <reason>');
        continue;
      }
      return { kind: 'fail', reason: m[1].trim() };
    }
    io.log('Answer ok, fail: <reason>, or stop.');
  }
}

async function checkStage(root: string, task: Task, stage: Stage, contract: Contract, io: IO, deps: Deps): Promise<Outcome> {
  const when = deps.now().toISOString();
  if (contract.check === 'human') {
    showOutput(stage, io);
    const a = await askVerdict(io, stage, deps);
    if (a.kind === 'stop') return 'stop';
    if (a.kind === 'ok') {
      writeCheck(stage.dir, 'pass', `Approved by ${deps.who} on ${when}.`);
      return 'next';
    }
    writeCheck(stage.dir, `fail: ${a.reason}`, `By ${deps.who} on ${when}.`);
    writeFeedback(stage, `${deps.who} did not accept the last attempt (${when}):\n\n> ${a.reason}`);
    return 'again';
  }

  if (contract.check === 'script') {
    const meta = readTaskMeta(task);
    const command = readTestCommand(root);
    const on = currentBranch(root);
    let verdict: Verdict;
    let details: string;
    if (on !== meta.branch) {
      verdict = { status: 'fail', reason: `the repo is on ${on}, not on ${meta.branch}` };
      details = `The build must leave the repo on ${meta.branch}, with its changes committed there.`;
    } else {
      io.log(`▸ ${stage.name}: running \`${command}\` on ${meta.branch} (its output follows)…`);
      const checkStarted = Date.now();
      const r = await runScript(command, root, deps);
      logTime(stage, 'check', Date.now() - checkStarted, deps.now());
      const tail = r.tail;
      verdict = r.code === 0 ? { status: 'pass' } : { status: 'fail', reason: `\`${command}\` failed (exit ${r.code ?? 'timeout'})` };
      details = `${verdict.status === 'pass' ? `\`${command}\` passed` : 'Output (last lines)'} on ${meta.branch}, ${when}.\n\n\`\`\`\n${tail}\n\`\`\``;
    }
    if (verdict.status === 'pass') {
      writeCheck(stage.dir, 'pass', details);
      io.log(`✓ ${stage.name}: \`${command}\` passed.`);
      return 'next';
    }
    writeCheck(stage.dir, `fail: ${verdict.reason}`, details);
    writeFeedback(stage, `The script check failed (${when}): ${verdict.reason}\n\n${details}`);
    io.log(`✗ ${stage.name}: ${verdict.reason}\n${details}`);
    return askScriptChoice(io, stage, deps);
  }

  // agent: the stage's output proposes the verdict on its first line; a person confirms or overrides it.
  showOutput(stage, io);
  const proposed = proposedVerdict(stage);
  const proposedLine = proposed ? (proposed.status === 'pass' ? 'pass' : `fail: ${proposed.reason}`) : null;
  io.log(proposedLine ? `Proposed verdict: ${proposedLine}` : 'The stage did not start its output with "pass" or "fail: <reason>".');
  const a = await askVerdict(io, stage, deps);
  if (a.kind === 'stop') return 'stop';
  let final: string;
  if (a.kind === 'ok') {
    final = proposedLine ?? 'fail: the stage gave no verdict';
    writeCheck(stage.dir, final, `Proposed by the ${stage.name} stage, confirmed by ${deps.who} on ${when}.`);
  } else {
    final = `fail: ${a.reason}`;
    writeCheck(stage.dir, final, `Set by ${deps.who} on ${when}. The stage had proposed: ${proposedLine ?? '(nothing)'}`);
  }
  return final === 'pass' ? 'next' : 'halt';
}

function proposedVerdict(stage: Stage): Verdict | null {
  const dir = join(stage.dir, 'output');
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((n) => n.endsWith('.md')).sort((a, b) => (a === 'review.md' ? -1 : b === 'review.md' ? 1 : a.localeCompare(b)));
  for (const f of files) {
    const v = parseVerdict(firstLine(readFileSync(join(dir, f), 'utf8')));
    if (v) return v;
  }
  return null;
}

export interface StageStatus {
  name: string;
  state: 'pass' | 'fail' | 'waiting' | 'todo';
  reason?: string;
  times: Record<TimeEvent, number>;
}

export function taskStatus(root: string, task: Task): { stages: StageStatus[]; summary: string } {
  const stages = listStages(root, task).map((s): StageStatus => {
    const c = readCheck(s.dir);
    const times = readTimes(s);
    if (c.status === 'pass') return { name: s.name, state: 'pass', times };
    if (c.status === 'fail') return { name: s.name, state: 'fail', reason: c.reason, times };
    return { name: s.name, state: hasOutput(s) ? 'waiting' : 'todo', times };
  });
  const first = stages.find((s) => s.state !== 'pass');
  let summary: string;
  if (!first) summary = 'done';
  else if (first.state === 'fail') summary = `stopped at ${first.name}: fail: ${first.reason}`;
  else if (first.state === 'waiting') summary = `waiting for a check at ${first.name}`;
  else summary = `next: ${first.name}`;
  return { stages, summary };
}

export function status(root: string, io: IO): number {
  const tasks = listTasks(root);
  if (tasks.length === 0) {
    io.log('No tasks yet. Start one with: yaat run "<what to do>"');
    return 0;
  }
  const mark = { pass: '✓', fail: '✗', waiting: '…', todo: '·' } as const;
  for (const task of tasks) {
    const { stages, summary } = taskStatus(root, task);
    const spent = (s: StageStatus) => s.times.session + s.times.check + s.times.you;
    const cell = (s: StageStatus) => `${mark[s.state]} ${s.name}${spent(s) > 0 ? ` ${formatDuration(spent(s))}` : ''}`;
    io.log(`${task.name}  ${stages.map(cell).join('  ')}  — ${summary}`);
    const total = stages.reduce((a, s) => a + spent(s), 0);
    if (total > 0) {
      const sum = (k: TimeEvent) => stages.reduce((a, s) => a + s.times[k], 0);
      io.log(`    time: ${formatDuration(total)} (Claude ${formatDuration(sum('session'))}, checks ${formatDuration(sum('check'))}, waiting for you ${formatDuration(sum('you'))})`);
    }
  }
  return 0;
}
