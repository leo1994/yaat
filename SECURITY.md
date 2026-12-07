# Security policy

yaat starts Claude Code sessions that read and change code on the machine of whoever runs it. Security problems here can mean real damage to someone's files, so we take reports seriously.

## Reporting a vulnerability

**Please don't open a public issue.** Report it privately through GitHub: go to the repository's **Security** tab and choose **Report a vulnerability**.

Include what you did, what happened, what you expected, and the yaat and Claude Code versions. We aim to answer within 7 days.

## What counts

Anything that lets yaat, or a task's files, make an agent do more than the person running it allowed. For example:

- a way to make yaat run Claude Code with permissions the user did not grant (yaat never uses `bypassPermissions`);
- a stage reading or writing outside the paths its contract allows;
- the review stage getting file-editing tools;
- credentials being read, stored, logged or sent anywhere by yaat (yaat never handles Claude credentials);
- task files from an untrusted repo being able to change yaat's own behavior.

Problems in Claude Code itself should go to Anthropic: see the [Claude Code documentation](https://code.claude.com/docs/en/legal-and-compliance).

## Supported versions

yaat is pre-alpha. Only the latest commit on `main` gets fixes.
