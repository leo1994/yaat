// Runs one stage as one non-interactive Claude Code session (`claude -p`).
// yaat calls the official, unmodified CLI: each person uses their own login or key.
import { spawn } from 'node:child_process';

/** Denied in every stage, whatever the contract says. Deny rules always win over allow rules. */
export const ALWAYS_DENY = [
  'Bash(git push *)',
  'Edit(**/check.md)',
  'Edit(**/feedback.md)',
  'Edit(.yaat/_shared/**)',
  'Edit(.yaat/templates/**)',
  'Edit(.yaat/AGENTS.md)',
];

export interface SessionSpec {
  prompt: string;
  allow: string[];
  deny: string[];
  model?: string;
}

export function buildClaudeArgs(spec: SessionSpec): string[] {
  const deny = [...new Set([...ALWAYS_DENY, ...spec.deny])];
  const args = [
    '-p',
    spec.prompt,
    // Anything not explicitly allowed is refused, so an unattended stage never waits on a prompt
    // and never gets more than its contract grants.
    '--permission-mode',
    'dontAsk',
    // Events as they happen, so the person sees what the stage is doing instead of a silent wait.
    '--output-format',
    'stream-json',
    '--verbose',
    // No MCP servers from the person's own setup: a stage gets only the tools its contract allows.
    '--strict-mcp-config',
  ];
  if (spec.model) args.push('--model', spec.model);
  if (spec.allow.length > 0) args.push('--allowedTools', ...spec.allow);
  args.push('--disallowedTools', ...deny);
  if (args.some((a) => /bypassPermissions|dangerously-skip-permissions/i.test(a))) {
    throw new Error('yaat never runs Claude Code with permissions bypassed');
  }
  return args;
}

export function runClaude(root: string, args: string[], bin: string, log: (line: string) => void): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
    let pending = '';
    child.stdout.on('data', (d: Buffer) => {
      pending += d.toString();
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        const shown = describeEvent(line, root);
        if (shown !== null) log(shown);
      }
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') reject(new Error(`couldn't find "${bin}". Install Claude Code and sign in first: https://code.claude.com`));
      else reject(err);
    });
    child.on('close', (code) => {
      if (pending.trim() !== '') {
        const shown = describeEvent(pending, root);
        if (shown !== null) log(shown);
      }
      resolve(code ?? 1);
    });
  });
}

/** Turns one line of `--output-format stream-json` into one short line for the terminal, or null to skip it. */
export function describeEvent(line: string, root: string): string | null {
  const text = line.trim();
  if (text === '') return null;
  let event: any;
  try {
    event = JSON.parse(text);
  } catch {
    return text; // not an event: show it as it came
  }
  if (event.type === 'assistant') {
    const parts: string[] = [];
    for (const block of event.message?.content ?? []) {
      if (block.type === 'tool_use') parts.push(`    · ${block.name} ${toolTarget(block.input ?? {}, root)}`.trimEnd());
    }
    return parts.length > 0 ? parts.join('\n') : null;
  }
  if (event.type === 'user') {
    const denied = (event.message?.content ?? []).filter(
      (b: any) => b.type === 'tool_result' && b.is_error && /permission|denied|not allowed/i.test(JSON.stringify(b.content ?? '')),
    );
    return denied.length > 0 ? '    ✗ refused: the stage contract does not allow that' : null;
  }
  if (event.type === 'result') {
    const secs = typeof event.duration_ms === 'number' ? `${Math.round(event.duration_ms / 1000)}s` : '';
    const turns = typeof event.num_turns === 'number' ? `${event.num_turns} turns` : '';
    const stats = [turns, secs].filter(Boolean).join(', ');
    const body = typeof event.result === 'string' ? event.result.trim() : '';
    return `${body}${stats ? `\n    (${stats})` : ''}`;
  }
  return null;
}

function toolTarget(input: Record<string, unknown>, root: string): string {
  const pick = input.file_path ?? input.path ?? input.pattern ?? input.command ?? input.url ?? '';
  let s = String(pick).replace(/\s+/g, ' ');
  if (s.startsWith(`${root}/`)) s = s.slice(root.length + 1);
  return s.length > 90 ? `${s.slice(0, 87)}…` : s;
}

export function stagePrompt(stageRel: string, hasFeedback: boolean): string {
  const lines = [
    'You are running one stage of a yaat task, in the git repository that is your current directory.',
    '',
    `Stage: ${stageRel}`,
    `Contract: ${stageRel}/CONTEXT.md`,
    '',
    'Read the contract first and follow it exactly. Read only the inputs it lists. Write only what it says to write.',
    'Never write check.md or feedback.md, and never change anything in .yaat/_shared/ or .yaat/templates/: yaat and the people running it do that.',
  ];
  if (hasFeedback) {
    lines.push('', `This stage is running again. Read ${stageRel}/feedback.md before anything else: it says why the last attempt was not accepted.`);
  }
  lines.push('', 'When you are done, reply with at most three lines saying what you did.');
  return lines.join('\n');
}
