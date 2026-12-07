# Changelog

All notable changes to yaat are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/) (0.x while pre-alpha: anything may change between minor versions).

## [Unreleased]

### Added

- The skate: `yaat run`, `yaat run --from <stage>`, `yaat status` and `yaat init`. Each task runs `01_plan → 02_build → 03_review`, one Claude Code session (`claude -p`, `dontAsk` mode) per stage, with human, script and agent checks, and all state in `.yaat/`.
- The idea, the ICM rules yaat follows, how it scales, and the plan for the first release (the skate) in the README, in English and Portuguese.
- Open-source kit: MIT license, NOTICE with credits to ICM, contributing guide, security policy, code of conduct, issue and pull request templates, CI.
