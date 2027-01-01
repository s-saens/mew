---
title: "Worktree upkeep without user action"
description: "How the server keeps isolated slots usable unattended: a free-space check before new slots, earlier cleanup on a full disk, an update to current main before each prompt, conflict badges based on a trial merge, slot failures that stop retrying, and a size log for conversations sent again."
created: "2027-01-02"
updated: "2027-01-02"
status: accepted
applicationStatus: "Implemented and tested locally on 2027-01-02. A running server needs a restart, and the screen needs a build."
extends:
  - 0293-adaptive-warm-worktree-pool.md
  - 0296-automatic-worktree-landing.md
  - 0315-isolate-agent-prompts-by-default.md
---

## Context

[ADR 0315](0315-isolate-agent-prompts-by-default.md) gives every conversation a slot, so weaknesses that were rare became common. Nothing checked the disk before creating a slot. A session could start its next turn on old code, because idle slots followed `main` only after a landing or in the 60-second sweep. Any two edits to one file counted as an overlap. A full disk was retried forever without an explanation.

## Decision

1. **Keep the slot for the life of the conversation.** Moving a conversation starts a new agent session, which reads up to 40,000 characters of earlier conversation again. Mew therefore neither reclaims slots from open conversations nor delays the slot until the first edit.
2. **Check space before creating a slot.** A new slot must leave 1 GiB free after its tracked files. Reusing an idle slot needs no check. Below 5 GiB, the sweep removes every slot that has been unused for ten minutes; otherwise it keeps two and waits an hour. Cleanup never touches slots in use.
3. **Update before the prompt.** When an idle session receives a message, the server first moves its slot to current `main`, provided that the slot holds no work. The agent receives one line naming up to 20 files that others changed since it was last told. Messages keep their order. The prompt waits up to three seconds for the repository lock, then goes out without the update.
4. **Warn only about real conflicts.** The server merges overlapping edits in Git's object database. The session shows **Conflict likely** only if that merge fails. Independent edits of one file stay quiet, and agents are not interrupted.
5. **Stop when waiting cannot help.** A full disk, missing write permission, and a missing `.gitignore` rule end the retries. The message stays queued, and the user can retry or send it from the main folder. A released slot triggers an early retry.
6. **Measure resent conversations.** Each one adds its runtime, reason, and character count to `DATA_DIR/agent-carry.jsonl`. The log contains no text.

[Verified landing](0303-verified-worktree-landing.md) remains opt-in. It already checks the combined commit, limits documentation changes to documentation checks, and repairs failures. Enabling it authorizes commands on the host, so Mew does not enroll a project by itself.

## Alternatives

- **Reclaim idle slots from open conversations:** saves disk space but makes the next message resend the conversation.
- **Resume the runtime's own session in the new folder:** runtimes tie sessions to a folder in different ways, and a resumed session reloads its full history. This was not tested.
- **Tell agents about every overlap:** costs tokens on each prompt and makes agents avoid files that would merge cleanly.
- **Adapt the number of spare slots to use:** a first use takes about half a second, which does not justify keeping more checkouts.

## Consequences

- The space check counts tracked files only. Large directories copied through `.worktreeinclude` can still fill the disk; the failure is then reported instead of retried.
- The trial merge writes small unreachable objects, which Git's garbage collection removes. Results are cached until a shared file changes. Git before 2.40 reports no conflicts here.
- Queued messages that start directly after a turn use the slot as it is.
