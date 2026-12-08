---
check: agent
model: sonnet
allow: [Read, Glob, Grep, "Edit({{STAGE_DIR}}/output/**)", "Bash(git diff *)", "Bash(git log *)", "Bash(git show *)"]
---
# 03_review — review the change without touching it

One job: decide whether the change on `{{BRANCH}}` does what the plan says, and say exactly what is wrong if it doesn't. You can't change code and you don't run the tests: the build's check already ran them. You only read and write your review.

## Inputs

| Kind | Path | Why |
| --- | --- | --- |
| working | `{{TASK_DIR}}/01_plan/output/plan.md` | what was supposed to be built |
| working | `{{TASK_DIR}}/02_build/output/summary.md` | what the build says it did |
| working | `{{TASK_DIR}}/02_build/check.md` | the test result, already recorded by yaat |
| working | `{{TASK_DIR}}/02_build/feedback.md` (only if it exists) | a person's note from sending the build back: it can change what counts as done |
| working | `git diff {{BASE}}...{{BRANCH}}` | what actually changed |
| working | `{{STAGE_DIR}}/feedback.md` (only if it exists) | why the last review was not accepted |
| reference | `.yaat/_shared/project.md` | the rules for this repo, and the "Evidence" section: where the tests leave screenshots or reports |
| reference | the evidence that section lists, for the screens or modules the diff touches | to see the result, not only the code |

## Process

A person's note in the build's `feedback.md` is part of the request: where it changes what counts as done (a criterion dropped or added), judge by the note.

1. If `{{TASK_DIR}}/02_build/check.md` does not start with `pass`, the verdict is `fail: the build check did not pass`.
2. Read the plan, the summary and the diff.
3. Look at the evidence for what the diff touches (screenshots, reports), if `project.md` lists any.
4. Check every plan step against the diff and the evidence, and the diff against the rules in `project.md`.
5. Write the review. Its **first line** is the verdict, exactly `pass` or `fail: <the one most important reason>`. Below it, list each finding with the file and line, and what nobody tested.

## Outputs

- `{{STAGE_DIR}}/output/review.md`

## Check

A person reads the verdict and confirms it (`ok`), overrides it (`fail: <reason>`) or stops (`stop`). If the final verdict is `fail`, the task stops; only a person can send it back to an earlier stage. yaat writes `check.md`; you never do.
