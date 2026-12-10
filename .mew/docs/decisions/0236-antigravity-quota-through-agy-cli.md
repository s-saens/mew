---
title: "0236 — Read Antigravity quota through the official agy CLI after opt-in"
description: "Adds Antigravity to the session-toolbar quota battery by running the unmodified `agy usage --json` only after a per-browser, per-account opt-in. Records the provider-terms context, model-group selection, and the separate CLI login limit."
created: "2026-12-10"
updated: "2026-12-10"
status: "accepted"
---

## Context

The quota battery covered Codex, Claude, and Kimi Code. Antigravity quota was outside the account card's scope, and Mew's managed Antigravity ACP server exposes no quota method.

On 2026-11-23, Google forum staff said consumer plans did not support third-party apps wrapping `agy -p`, even for read-only `/usage` and `/credits`. Staff also said third-party software may not read the Antigravity OAuth token. Section 6 of the [Antigravity terms](https://antigravity.google/terms/), revised on 2026-12-01, permits running the unmodified harness through supported interfaces. Those interfaces include headless CLI use, calls from another harness, and third-party UIs over ACP. Section 6 still prohibits using Antigravity credentials directly in third-party software. The [`/usage` documentation](https://antigravity.google/docs/cli/commands/usage/) offers `agy usage --json` for scripts in CLI 1.5.22 and later.

Neither page addresses quota display by third-party clients. A [2026-12-02 forum question](https://discuss.ai.google.dev/t/third-party-acp-chat-integration-and-quota-reporting-under-revised-section-6/208377) asked whether the earlier staff answer still applies; it had no staff reply on 2026-12-10.

## Decision

- Run only the unmodified official `agy usage --json` found on the server `PATH`, with the Antigravity runtime's environment settings. Do not read Antigravity token or settings files, and do not call private quota endpoints.
- Run nothing until the user selects the Antigravity battery. Store the choice in the browser for each Mew account, and let the user turn it off from the limits popup. After opt-in, follow the existing battery refresh rules.
- Normalize each enabled group bucket (`5h`, `daily`, `weekly`) to a remaining percentage, keeping the model names the group lists. The summary battery uses only the group that lists the selected model and shows `—` for an unlisted model. The popup lists every group.
- Report quota only. Do not claim the ACP account or plan, because the `agy` CLI has its own login.

## Alternatives and rationale

| Alternative | Reason not chosen |
| --- | --- |
| Keep Antigravity out of scope | Leaves users without a limit signal although the revised terms permit headless CLI use |
| Read the OAuth token and call the quota API | Explicitly prohibited |
| Check automatically by default | Applies an unconfirmed reading of the terms to every Antigravity user. Opt-in leaves that choice to the user, and the existing visible-tab, five-minute refresh limits request volume |
| Summarize the lowest value across groups | Shows exhaustion while the selected model's group still has quota, such as Gemini weekly at 0% while Claude models are at 100% |

## Consequences

- The battery needs a separately installed `agy` CLI; Mew's managed ACP server does not include it. Without the CLI, or with a Gemini API key sign-in, the battery shows `—`.
- The `agy` CLI and the ACP server can sign in to different Google accounts. The popup states that values come from the `agy` CLI account. Mew cannot check that the accounts match without reading credentials.
- If the group descriptions stop listing models, the summary falls back to the shortest window across all groups.
- If Google states that third-party quota display is not allowed, remove `antigravity` from the battery's supported runtimes and from `runtimeAccountSpec`.

The [account and limit display specification](../features/terminals-agents-automation/agent-conversations-queue-and-restoration.md) and the [usage feature contract](../features/terminals-agents-automation/linked-accounts-subscriptions-and-usage.md) define the user-facing behavior.
