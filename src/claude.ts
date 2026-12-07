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
    '--output-format',
    'text',
  ];
  if (spec.allow.length > 0) args.push('--allowedTools', ...spec.allow);
  args.push('--disallowedTools', ...deny);
  if (args.some((a) => /bypassPermissions|dangerously-skip-permissions/i.test(a))) {
    throw new Error('yaat never runs Claude Code with permissions bypassed');
  }
  return args;
}

export function runClaude(root: string, args: string[], bin: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] });
    child.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') reject(new Error(`couldn't find "${bin}". Install Claude Code and sign in first: https://code.claude.com`));
      else reject(err);
    });
    child.on('close', (code) => resolve(code ?? 1));
  });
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
