// check.md: the first non-empty line is the verdict, `pass` or `fail: <reason>`.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Verdict = { status: 'pass' } | { status: 'fail'; reason: string };
export type CheckState = Verdict | { status: 'none' };

export function parseVerdict(line: string): Verdict | null {
  const l = line.trim();
  if (/^pass\b/i.test(l)) return { status: 'pass' };
  const m = /^fail\b\s*:?\s*(.*)$/i.exec(l);
  if (m) return { status: 'fail', reason: m[1].trim() || 'no reason given' };
  return null;
}

export function firstLine(text: string): string {
  return text.split(/\r?\n/).find((l) => l.trim() !== '')?.trim() ?? '';
}

export function readCheck(stageDir: string): CheckState {
  const file = join(stageDir, 'check.md');
  if (!existsSync(file)) return { status: 'none' };
  const verdict = parseVerdict(firstLine(readFileSync(file, 'utf8')));
  return verdict ?? { status: 'fail', reason: 'check.md has no verdict on its first line' };
}

export function writeCheck(stageDir: string, verdictLine: string, details = ''): void {
  if (!parseVerdict(verdictLine)) throw new Error(`not a verdict: "${verdictLine}"`);
  const text = details.trim() === '' ? `${verdictLine}\n` : `${verdictLine}\n\n${details.trim()}\n`;
  writeFileSync(join(stageDir, 'check.md'), text);
}

/** Moves a file or folder into the stage's history/ folder, so nothing is ever lost. */
export function archive(stageDir: string, name: string): void {
  const file = join(stageDir, name);
  if (!existsSync(file)) return;
  const history = join(stageDir, 'history');
  mkdirSync(history, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const ext = name.endsWith('.md') ? '.md' : '';
  const base = ext ? name.slice(0, -ext.length) : name;
  let target = join(history, `${base}-${stamp}${ext}`);
  for (let i = 2; existsSync(target); i++) target = join(history, `${base}-${stamp}-${i}${ext}`);
  renameSync(file, target);
}
