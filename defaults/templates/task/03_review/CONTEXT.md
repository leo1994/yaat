---
check: agent
model: sonnet
allow: [Read, Glob, Grep, "Edit({{STAGE_DIR}}/output/**)", "Bash(git diff *)", "Bash(git log *)", "Bash(git show *)", "Bash({{TEST_COMMAND}} *)"]
---
# 03_review — review the change without touching it

One job: decide whether the change on `{{BRANCH}}` does what the plan says, and say exactly what is wrong if it doesn't. You can't change code: you may only write your review.

## Inputs

| Kind | Path | Why |
| --- | --- | --- |
| working | `{{TASK_DIR}}/01_plan/output/plan.md` | what was supposed to be built |
| working | `{{TASK_DIR}}/02_build/output/summary.md` | what the build says it did |
| working | `git diff {{BASE}}...{{BRANCH}}` | what actually changed |
| working | `{{STAGE_DIR}}/feedback.md` (only if it exists) | why the last review was not accepted |
| reference | `.yaat/_shared/project.md` | the rules for this repo |

## Process

1. Read the plan, the summary and the diff.
2. Run `{{TEST_COMMAND}}`.
3. Check every plan step against the diff, and the diff against the rules in `project.md`.
4. Write the review. Its **first line** is the verdict, exactly `pass` or `fail: <the one most important reason>`. Below it, list each finding with the file and line.

## Outputs

- `{{STAGE_DIR}}/output/review.md`

## Check

A person reads the verdict and confirms it (`ok`), overrides it (`fail: <reason>`) or stops (`stop`). If the final verdict is `fail`, the task stops; only a person can send it back to an earlier stage. yaat writes `check.md`; you never do.
