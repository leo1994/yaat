---
test_command: {{TEST_COMMAND}}
---
# Project rules

Rules every stage of every task follows in this repo. Agents read this file; they never change it. Edit it yourself to fit the project.

## Commands

- Run the tests with `{{TEST_COMMAND}}` (the `test_command` above). The build check runs exactly this command.

## Evidence

Where the tests leave screenshots or reports, so the review can look at the result and not only at the code. The review reads only what concerns the change.

- (none yet: list folders here, e.g. `tests/screenshots/`)

## Rules

- Change only what the plan asks for. No drive-by refactors.
- Every change that alters behavior comes with a test that proves it.
- Never push, never merge, never touch the main branch directly. Work only on the task's branch.
- Never stage or commit anything inside `.yaat/`.
