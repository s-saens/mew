---
title: "List Mew's Claude sessions in the CLI resume picker"
description: "Defines the Claude Code entrypoint value Mew spawns with so its sessions appear in `claude --resume`, the same-length rewrite for sessions created earlier, the verification on Claude Code 2.1.341, and limits."
status: "accepted"
---

Claude Code stores Mew's ACP sessions in its normal project folder, but its `--resume` picker hid them: the Agent SDK records `entrypoint: sdk-ts` when the environment names none.

Spawn the `claude` runtime with `CLAUDE_CODE_ENTRYPOINT=mew`. Claude Code stores the value unchanged and lists those sessions.

Alternatives:

- `cli`: non-interactive mode stores it as `sdk-cli`, which is also hidden.
- Another product's value such as `claude-vscode`: listed, but misidentifies Mew.
- Keep the default and resume by ID: works, but requires finding the ID.

Sessions created earlier are converted once with `node server/claude-session-visibility.ts` (add `--apply`; without it, only the count is printed). It touches only Claude sessions recorded in Mew's transcript database, replaces `"entrypoint":"sdk-ts"` with `"entrypoint":"mew"` padded to the same length, so an open session is not rewritten, and first copies each file to `<DATA_DIR>/claude-session-backup/`. Restore a session by copying its backup over it; this discards turns added afterward.

Limits: the value is undocumented, so a Claude Code update may change how the picker treats it. A running Mew server applies it only after a restart. Codex listing is unchanged. A session open in Mew should not be written from the CLI at the same time; use `--fork-session`.

Verification on Claude Code 2.1.341 (2026-12-10): isolated configuration showed `mew` stored and listed, `sdk-ts` and `cli` hidden; one request with the real account succeeded with `mew`; a copy of a real session appeared only after conversion; 21 of this repository host's 49 recorded sessions were converted and the real picker listed this project's sessions. `node --test server/claude-session-visibility.test.ts` and `npx tsc -b` passed. The running Mew server was not restarted, so sessions created through it were not checked.
