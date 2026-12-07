import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { createInterface, type Interface } from 'node:readline';
import { run, status, type IO } from './runner.ts';
import { ensureInit, findRepoRoot } from './workspace.ts';

const HELP = `yaat — a team of coding agents where all state lives in folders

Usage:
  yaat run "<what to do>"     create a task and run it until the first check
  yaat run                    continue the open task where it stopped
  yaat run --from <stage>     send the open task back to a stage (e.g. 02_build);
                              the latest failure goes along as its input
  yaat status                 the state of every task, read only from the folders
  yaat init                   create .yaat/ without starting a task

Every stage runs the official Claude Code CLI (\`claude -p\`) with only the
permissions its contract allows. Sign in to Claude Code first.
Set YAAT_CLAUDE_BIN to use another path to the claude binary.`;

function version(): string {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  return String(pkg.version);
}

function who(): string {
  const r = spawnSync('git', ['config', 'user.name'], { encoding: 'utf8' });
  const name = r.status === 0 ? r.stdout.trim() : '';
  return name || userInfo().username;
}

function terminalIO(): IO & { close(): void } {
  let rl: Interface | null = null;
  const lines: string[] = [];
  const waiting: Array<(l: string | null) => void> = [];
  let closed = false;
  const open = (): Interface => {
    if (rl) return rl;
    rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    rl.on('line', (l) => {
      const w = waiting.shift();
      if (w) w(l);
      else lines.push(l);
    });
    rl.on('close', () => {
      closed = true;
      for (const w of waiting.splice(0)) w(null);
    });
    return rl;
  };
  return {
    log: (line) => console.log(line),
    ask: (question) => {
      open();
      process.stdout.write(question);
      if (lines.length > 0) return Promise.resolve(lines.shift()!);
      if (closed) return Promise.resolve(null);
      return new Promise((resolve) => waiting.push(resolve));
    },
    close: () => rl?.close(),
  };
}

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    console.log(HELP);
    return command ? 0 : 1;
  }
  if (command === '--version' || command === '-v') {
    console.log(version());
    return 0;
  }
  const root = findRepoRoot(process.cwd());
  if (command === 'status') return status(root, { log: (l) => console.log(l), ask: async () => null });
  if (command === 'init') {
    if (!ensureInit(root, (l) => console.log(l))) console.log('.yaat/ already exists.');
    return 0;
  }
  if (command === 'run') {
    let from: string | undefined;
    const words: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i];
      if (a === '--from') {
        from = rest[++i];
        if (!from) throw new Error('--from needs a stage, e.g. --from 02_build');
      } else if (a === '--help' || a === '-h') {
        console.log(HELP);
        return 0;
      } else if (a.startsWith('--')) {
        throw new Error(`unknown option ${a}`);
      } else {
        words.push(a);
      }
    }
    const io = terminalIO();
    try {
      return await run(root, { request: words.length > 0 ? words.join(' ') : undefined, from }, io, {
        claudeBin: process.env.YAAT_CLAUDE_BIN || 'claude',
        now: () => new Date(),
        who: who(),
      });
    } finally {
      io.close();
    }
  }
  throw new Error(`unknown command "${command}". Try: yaat --help`);
}
