---
check: human
allow: [Read, Glob, Grep, "Edit({{STAGE_DIR}}/output/**)"]
---
# 01_plan — turn the request into a short plan

One job: write a plan for the request. Do not change any code.

## Inputs

| Kind | Path | Why |
| --- | --- | --- |
| working | `{{TASK_DIR}}/request.md` | what was asked |
| working | `{{STAGE_DIR}}/feedback.md` (only if it exists) | why the last plan was not accepted |
| reference | `.yaat/_shared/project.md` | the rules for this repo |
| reference | the repo files the request touches | read only what you need, nothing else |

## Process

1. If the request is empty or too unclear to plan, write only that in the plan, with the questions that would unblock it, and stop.
2. Read only the parts of the repo the request touches.
3. Write the plan in at most 5 steps. Each step names the files it changes and the test that proves it.
4. End the plan with what is explicitly out of scope.

## Outputs

- `{{STAGE_DIR}}/output/plan.md`

## Check

A person reads `plan.md` and answers `ok`, `fail: <reason>` or `stop`. yaat writes `check.md`; you never do.
