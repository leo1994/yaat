# .yaat — where everything is

This folder is run by yaat. Each task follows ICM: one folder per stage, a contract per stage, a check per stage. This file only points; it holds no content.

| You need | Go to |
| --- | --- |
| Rules that apply to every task | `_shared/project.md` |
| The template every new task is copied from | `templates/task/` |
| A task | `tasks/<id>-<slug>/` |
| What a stage reads, does and writes | `tasks/<id>-<slug>/<NN_stage>/CONTEXT.md` |
| Whether a stage passed | `tasks/<id>-<slug>/<NN_stage>/check.md` (first line: `pass` or `fail: <reason>`) |
| Why a stage is being run again | `tasks/<id>-<slug>/<NN_stage>/feedback.md` |

Stages run in number order. A stage reads only the inputs its contract lists. Agents never write `check.md`, `feedback.md`, `_shared/`, `templates/` or this file: yaat and the people running it do.
