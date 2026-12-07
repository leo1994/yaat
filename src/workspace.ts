// The .yaat/ folder: finding it, creating it, and reading tasks, stages and contracts from it.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getList, getString, parseFrontmatter } from './frontmatter.ts';

export const DEFAULTS_DIR = fileURLToPath(new URL('../defaults/', import.meta.url));
const STAGE_NAME = /^\d{2}_[A-Za-z0-9_-]+$/;
const TASK_NAME = /^(\d{3,})-[A-Za-z0-9-]+$/;

export type CheckKind = 'human' | 'script' | 'agent';

export interface Task {
  id: string;
  name: string;
  dir: string;
  rel: string;
}

export interface Stage {
  name: string;
  dir: string;
  rel: string;
}

export interface Contract {
  check: CheckKind;
  allow: string[];
  deny: string[];
  /** Optional Claude model for this stage (e.g. sonnet); the person's default when absent. */
  model?: string;
}

export interface TaskMeta {
  id: string;
  base: string;
  branch: string;
  request: string;
}

export function git(root: string, args: string[]): string {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.error) throw new Error(`could not run git: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

export function findRepoRoot(cwd: string): string {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('yaat runs inside a git repository; this folder is not in one');
  return r.stdout.trim();
}

export function currentBranch(root: string): string {
  return git(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
}

export function yaatDir(root: string): string {
  return join(root, '.yaat');
}

/** Paths written into contracts and permission rules: relative to the repo root, with forward slashes. */
export function relPath(root: string, abs: string): string {
  return relative(root, abs).split(sep).join('/');
}

export function detectTestCommand(root: string): string | null {
  const pkg = join(root, 'package.json');
  if (existsSync(pkg)) {
    try {
      const test = JSON.parse(readFileSync(pkg, 'utf8'))?.scripts?.test;
      if (typeof test === 'string' && !test.includes('no test specified')) return 'npm test';
    } catch {
      // an unreadable package.json is the project's business; fall through
    }
  }
  if (existsSync(join(root, 'go.mod'))) return 'go test ./...';
  if (existsSync(join(root, 'Cargo.toml'))) return 'cargo test';
  if (existsSync(join(root, 'pyproject.toml')) || existsSync(join(root, 'pytest.ini'))) return 'pytest';
  return null;
}

/** Creates .yaat/ from the defaults if it doesn't exist. Returns true when it created it. */
export function ensureInit(root: string, log: (s: string) => void): boolean {
  const dir = yaatDir(root);
  if (existsSync(join(dir, 'AGENTS.md'))) return false;
  const detected = detectTestCommand(root);
  const testCommand = detected ?? 'npm test';
  mkdirSync(join(dir, '_shared'), { recursive: true });
  mkdirSync(join(dir, 'tasks'), { recursive: true });
  cpSync(join(DEFAULTS_DIR, 'AGENTS.md'), join(dir, 'AGENTS.md'));
  const project = readFileSync(join(DEFAULTS_DIR, '_shared', 'project.md'), 'utf8').replaceAll('{{TEST_COMMAND}}', testCommand);
  writeFileSync(join(dir, '_shared', 'project.md'), project);
  cpSync(join(DEFAULTS_DIR, 'templates'), join(dir, 'templates'), { recursive: true });
  log(`Created .yaat/ (the plan, rules and task template live there).`);
  if (!detected) log(`Couldn't detect how to run the tests; using "npm test". Change test_command in .yaat/_shared/project.md if that's wrong.`);
  return true;
}

export function readTestCommand(root: string): string {
  const file = join(yaatDir(root), '_shared', 'project.md');
  const { data } = parseFrontmatter(readFileSync(file, 'utf8'), '.yaat/_shared/project.md');
  return getString(data, 'test_command', '.yaat/_shared/project.md');
}

export function listTasks(root: string): Task[] {
  const dir = join(yaatDir(root), 'tasks');
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((n) => TASK_NAME.test(n) && statSync(join(dir, n)).isDirectory())
    .sort((a, b) => Number(TASK_NAME.exec(a)![1]) - Number(TASK_NAME.exec(b)![1]))
    .map((name) => ({ id: TASK_NAME.exec(name)![1], name, dir: join(dir, name), rel: relPath(root, join(dir, name)) }));
}

export function listStages(root: string, task: Task): Stage[] {
  return readdirSync(task.dir)
    .filter((n) => STAGE_NAME.test(n) && statSync(join(task.dir, n)).isDirectory())
    .sort()
    .map((name) => ({ name, dir: join(task.dir, name), rel: relPath(root, join(task.dir, name)) }));
}

export function readContract(stage: Stage): Contract {
  const file = join(stage.dir, 'CONTEXT.md');
  if (!existsSync(file)) throw new Error(`${stage.rel} has no CONTEXT.md`);
  const { data } = parseFrontmatter(readFileSync(file, 'utf8'), `${stage.rel}/CONTEXT.md`);
  const check = getString(data, 'check', `${stage.rel}/CONTEXT.md`);
  if (check !== 'human' && check !== 'script' && check !== 'agent') {
    throw new Error(`${stage.rel}/CONTEXT.md: check must be human, script or agent (got "${check}")`);
  }
  const model = typeof data.model === 'string' && data.model !== '' ? data.model : undefined;
  return { check, allow: getList(data, 'allow'), deny: getList(data, 'deny'), model };
}

export function readTaskMeta(task: Task): TaskMeta {
  const source = `${task.rel}/request.md`;
  const { data, body } = parseFrontmatter(readFileSync(join(task.dir, 'request.md'), 'utf8'), source);
  return {
    id: getString(data, 'id', source),
    base: getString(data, 'base', source),
    branch: getString(data, 'branch', source),
    request: body.replace(/^#\s*Request\s*\n/, '').trim(),
  };
}

export function slugify(text: string): string {
  const s = text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (s === '') return 'task';
  if (s.length <= 40) return s;
  const cut = s.slice(0, 40);
  const lastDash = cut.lastIndexOf('-');
  return (lastDash > 10 ? cut.slice(0, lastDash) : cut).replace(/-+$/, '');
}

/** Copies a template the repo doesn't have yet from yaat's defaults (new templates ship with new versions). */
export function ensureTemplate(root: string, name: string, log: (s: string) => void): void {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`"${name}" is not a template name`);
  const dir = join(yaatDir(root), 'templates', name);
  if (existsSync(dir)) return;
  const shipped = join(DEFAULTS_DIR, 'templates', name);
  if (!existsSync(shipped)) throw new Error(`no template "${name}" in .yaat/templates/`);
  cpSync(shipped, dir, { recursive: true });
  log(`Added .yaat/templates/${name}/.`);
}

export function createTask(root: string, request: string, now: Date, templateName = 'task'): Task {
  const text = request.trim();
  if (text === '') throw new Error('the request is empty: yaat run "<what to do>"');
  const tasks = listTasks(root);
  const next = tasks.length === 0 ? 1 : Number(tasks[tasks.length - 1].id) + 1;
  const id = String(next).padStart(3, '0');
  const name = `${id}-${slugify(text)}`;
  const dir = join(yaatDir(root), 'tasks', name);
  const template = join(yaatDir(root), 'templates', templateName);
  if (!existsSync(template)) throw new Error(`.yaat/templates/${templateName}/ is missing`);
  let base = currentBranch(root);
  if (base === 'HEAD') throw new Error('the repo is in detached HEAD; check out a branch first');
  // Still on a finished task's branch: the new task starts from where that one started, not on top of it.
  const previous = tasks.find((t) => existsSync(join(t.dir, 'request.md')) && readTaskMeta(t).branch === base);
  if (previous) base = readTaskMeta(previous).base;
  const vars: Record<string, string> = {
    TASK_ID: id,
    TASK_DIR: relPath(root, dir),
    BRANCH: `yaat/${name}`,
    BASE: base,
    TEST_COMMAND: readTestCommand(root),
    CREATED: now.toISOString(),
    TEMPLATE: templateName,
  };
  copyTemplate(template, dir, dir, root, vars, text);
  return { id, name, dir, rel: relPath(root, dir) };
}

function copyTemplate(from: string, to: string, taskDir: string, root: string, vars: Record<string, string>, request: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from)) {
    const src = join(from, entry);
    const dst = join(to, entry);
    if (statSync(src).isDirectory()) {
      copyTemplate(src, dst, taskDir, root, vars, request);
      continue;
    }
    if (!entry.endsWith('.md')) {
      cpSync(src, dst);
      continue;
    }
    const top = relative(taskDir, dirname(dst)).split(sep)[0];
    const stageDir = top && STAGE_NAME.test(top) ? join(taskDir, top) : taskDir;
    let text = readFileSync(src, 'utf8');
    for (const [k, v] of Object.entries({ ...vars, STAGE_DIR: relPath(root, stageDir) })) text = text.replaceAll(`{{${k}}}`, v);
    const leftover = /\{\{(?!REQUEST\}\})[A-Z_]+\}\}/.exec(text);
    if (leftover) throw new Error(`${relPath(root, src)} uses an unknown placeholder ${leftover[0]}`);
    // The request goes in last, so text inside it is never treated as a placeholder.
    text = text.replaceAll('{{REQUEST}}', request);
    writeFileSync(dst, text);
  }
}

export function hasOutput(stage: Stage): boolean {
  const dir = join(stage.dir, 'output');
  if (!existsSync(dir)) return false;
  return readdirSync(dir).some((n) => n !== '.gitkeep');
}
