---
title: "Provider sign-in jobs"
description: "Describes provider sign-in in the user’s browser, bounded CLI jobs, Kimi region selection, GitHub device approval, and the owned MCP callback."
created: "2026-10-20"
updated: "2026-12-01"
---

## Agent sign-in

The runtime registry selects user-browser approval, ACP, or an interactive terminal for each method. The CLI stores the resulting credentials on the Mew host. [Runtime matrix](../../../docs/configuration/agent-runtimes.md#model-and-permission-defaults-and-runtime-selection).

`server/agent-auth-routes.ts` scopes each CLI job to its Mew account, workspace, project, agent tab, runtime, and method. It validates method and tab identifiers and serializes requests for the same job. Browser sign-in starts a fixed command in a hidden pane. The status endpoint returns only allowlisted HTTPS URLs and recognized one-time codes while the job runs. Status responses use `private, no-store`. For manual code entry, the matching registered method must still be running and show its authorization-code prompt. The code is sent directly to that pane. Mew stores the exit status, and the provider CLI stores its own credentials. Ending the job clears its status.

For Kimi Code, each login method passes its region explicitly to the CLI. The selected region determines both the requested device code and the set of approval hosts Mew accepts.

## Job entry points

The agent auth routes expose status, authorization-code submission for supported methods, and cancellation for the owning job. GitHub device login opens the official verification page in a new browser tab. Shared MCP authorization opens the provider page for the initiating owner. If the provider redirects to a host-loopback callback from another device, the owner can submit the returned callback URL to that job. The job validates the state and consumes a single callback. [GitHub connections](git-connections.md) and [MCP connection jobs](shared-mcp.md#connection-jobs-and-api).

## Session and workflow ownership

Opening a provider website uses the viewing browser's own profile. Each job retains its existing account, project, and feature access checks. Mew does not launch Chrome on the host for a login or forward terminal requests to a remote viewer. Methods requiring a host-only loopback callback need a compatible provider-supported sign-in route. [ADR 0230](../decisions/0230-project-app-tabs.md).
