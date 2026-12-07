---
check: script
allow: [Read, Glob, Grep, "Edit(**)", "Bash(git switch *)", "Bash(git status *)", "Bash(git diff *)", "Bash(git add *)", "Bash(git commit *)", "Bash({{TEST_COMMAND}} *)"]
---
# 01_build — make the small change the request asks for

One job: change the code on the task's branch so the request is done and the tests pass. This is the express template: there is no plan stage, so the request itself must be small and clear.

## Inputs

| Kind | Path | Why |
| --- | --- | --- |
| working | `{{TASK_DIR}}/request.md` | what to build |
| working | `{{STAGE_DIR}}/feedback.md` (only if it exists) | why the last build was not accepted |
| reference | `.yaat/_shared/project.md` | the rules for this repo |
| reference | the files the request touches | read only what you need |

## Process

1. If the request is unclear, or bigger than one small change, change no code. Write the summary with `blocked:` on its first line and the questions that would unblock it, and stop.
2. Get on the task's branch: `git switch {{BRANCH}}`, or `git switch -c {{BRANCH}} {{BASE}}` if it doesn't exist yet.
3. Make the change the request asks for, and nothing else. Add or update a test for every behavior change.
4. Run `{{TEST_COMMAND}}` until it passes.
5. Commit the code changes on `{{BRANCH}}` with the message `yaat {{TASK_ID}}: <one-line summary>`. Never add files inside `.yaat/`.
6. Write the summary.

## Outputs

- The commit on `{{BRANCH}}`.
- `{{STAGE_DIR}}/output/summary.md`: what changed, which files, how it was tested (or `blocked:` and the questions).

## Check

A script: yaat runs `{{TEST_COMMAND}}` on `{{BRANCH}}`. yaat writes `check.md`; you never do.
