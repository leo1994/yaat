---
check: script
allow: [Read, Glob, Grep, "Edit(**)", "Bash(git switch *)", "Bash(git status *)", "Bash(git diff *)", "Bash(git add *)", "Bash(git commit *)", "Bash({{TEST_COMMAND}} *)"]
---
# 02_build — make the change the plan asks for

One job: change the code on the task's branch so the plan is done and the tests pass.

## Inputs

| Kind | Path | Why |
| --- | --- | --- |
| working | `{{TASK_DIR}}/01_plan/output/plan.md` | what to build |
| working | `{{STAGE_DIR}}/feedback.md` (only if it exists) | why the last build was not accepted |
| reference | `.yaat/_shared/project.md` | the rules for this repo |
| reference | the files the plan names | read only what you need |

## Process

1. If `{{TASK_DIR}}/01_plan/check.md` does not start with `pass`, stop and say so.
2. Get on the task's branch: `git switch {{BRANCH}}`, or `git switch -c {{BRANCH}} {{BASE}}` if it doesn't exist yet.
3. Make the changes the plan describes, and nothing else. Add or update tests for every behavior change.
4. Run `{{TEST_COMMAND}}` until it passes.
5. Commit the code changes on `{{BRANCH}}` with the message `yaat {{TASK_ID}}: <one-line summary>`. Never add files inside `.yaat/`.
6. Write the summary.

## Outputs

- The commit on `{{BRANCH}}`.
- `{{STAGE_DIR}}/output/summary.md`: what changed, which files, how it was tested.

## Check

A script: yaat runs `{{TEST_COMMAND}}` on `{{BRANCH}}`. yaat writes `check.md`; you never do.
