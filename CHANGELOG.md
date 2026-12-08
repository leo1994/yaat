# Changelog

All notable changes to yaat are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/) (0.x while pre-alpha: anything may change between minor versions).

## [Unreleased]

### Added

- The review reads the build's `feedback.md` too: a person's note from `yaat run --from` (like "three full runs are enough, skip the other seven") is part of the request, and the review judges by it. Found on Hasteia, where the review couldn't confirm a criterion the person had waived.
- The review no longer reruns the tests: it reads the build's `check.md`, already recorded by yaat, and the evidence (screenshots, reports) that `_shared/project.md` lists in its new "Evidence" section. On Hasteia the full browser suite ran three times in one task; now it runs once.
- When a script check fails: `recheck` runs only the check again and keeps the work (for flaky tests); `retry` runs the stage again with the failure; after a `stop`, `yaat run` asks again instead of redoing the stage. Stages run with `--strict-mcp-config`.
- Faster runs, still ICM: `--express` (a template with build and review only), `model:` per stage in the contract (the default review runs on `sonnet`), `yaat run --from <stage> "<note>"` (the note goes to the stage in `feedback.md`), and a `log.md` per stage with where the time went, added up by `yaat status`.
- Stages stream what Claude Code is doing (one line per tool call) and the build check streams the test output; Ctrl+C stops yaat and the session at once.
- The skate: `yaat run`, `yaat run --from <stage>`, `yaat status` and `yaat init`. Each task runs `01_plan → 02_build → 03_review`, one Claude Code session (`claude -p`, `dontAsk` mode) per stage, with human, script and agent checks, and all state in `.yaat/`.
- The idea, the ICM rules yaat follows, how it scales, and the plan for the first release (the skate) in the README, in English and Portuguese.
- Open-source kit: MIT license, NOTICE with credits to ICM, contributing guide, security policy, code of conduct, issue and pull request templates, CI.
