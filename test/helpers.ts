import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Deps, IO } from '../src/runner.ts';
import { ensureInit } from '../src/workspace.ts';

export const FAKE_CLAUDE = fileURLToPath(new URL('./fake-claude.js', import.meta.url));

/** A throwaway git repo whose "tests" pass only when hello.txt says ok. */
export function makeRepo(): string {
  const root = mkdtempSync(join(tmpdir(), 'yaat-test-'));
  const git = (...a: string[]) => execFileSync('git', a, { cwd: root, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  writeFileSync(join(root, 'check.js'), "const fs = require('fs');\nprocess.exit(fs.existsSync('hello.txt') && fs.readFileSync('hello.txt', 'utf8').trim() === 'ok' ? 0 : 1);\n");
  git('add', 'check.js');
  git('commit', '-q', '-m', 'init');
  ensureInit(root, () => {});
  const project = join(root, '.yaat', '_shared', 'project.md');
  writeFileSync(project, readFileSync(project, 'utf8').replace(/^test_command: .*$/m, 'test_command: node check.js'));
  return root;
}

export interface ScriptedIO extends IO {
  lines: string[];
  text(): string;
}

export function scriptedIO(answers: string[]): ScriptedIO {
  const queue = [...answers];
  const lines: string[] = [];
  return {
    lines,
    log: (l) => lines.push(l),
    ask: async (q) => {
      lines.push(q);
      return queue.length > 0 ? queue.shift()! : null;
    },
    text: () => lines.join('\n'),
  };
}

export function deps(): Deps {
  return { claudeBin: FAKE_CLAUDE, now: () => new Date('2026-12-07T12:00:00Z'), who: 'Tester' };
}

export function fakeCalls(logFile: string): Array<{ stage: string; args: string[] }> {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
