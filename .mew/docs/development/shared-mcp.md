---
title: "Mew common MCP connections"
description: "Defines shared MCP installation, account and project access, connection jobs, provider approval with user-browser callbacks, and the bundled Linux x64 Rust default with Node fallback and failure reporting."
created: "2026-11-02"
updated: "2026-12-17"
---

Mew common MCP lets an owner register and authorize a server once for all accounts with agent access on the same Mew installation. [The user guide](../../../docs/configuration/agent-harness.md#mew-common-mcp) owns everyday controls. [ADR 0127](../decisions/0127-installation-wide-mcp.md) records installation-wide sharing and supersedes the account-private ownership in [ADR 0120](../decisions/0120-shared-mcp.md).

[Grouped management](mcp-management.md) owns service membership and common/project usage under [ADR 0141](../decisions/0141-grouped-mcp-management.md). These preferences govern session selection without rewriting connection settings or clearing authentication.

## Definitions and ownership

`DATA_DIR/mcp/servers.json` contains `{ "mcpServers": { "name": configuration } }`. The directory uses mode 0700 and new/replaced files use 0600 on POSIX. All account contexts and standalone runners select this same registry. API requests cannot supply another registry or a file path. Definitions and authentication are private server data shared by the installation; they are not written into project files or native CLI configuration.

Existing account-private registries and credentials remain at their original paths and are not automatically merged, exposed, or used as a fallback. An owner must explicitly register or import a definition into the installation registry. This preserves the previous private data without silently broadening its audience.

Definitions support a local `command`, string-array `args`, optional absolute `cwd`, and string-map `env`, or a remote HTTPS URL with `type: "http"` or `"sse"`, optional string-map `headers` and `env`, and optional OAuth `scope`, `client_id`, and `client_secret`. HTTP is allowed only on loopback. The source `enabled` field supplies the common usage default; explicit management preferences can override it. Authentication can be prepared while usage is off. URL credentials, fragments, malformed headers, and unsupported provider-specific execution or tool-filter settings are rejected. Environment references use `${NAME}` and fail explicitly when the required variable is missing. Raw definitions and credentials remain out of inventory summaries and browser persistence.

The source manager converts supported Claude, Codex, OpenCode, and other discovered definitions to this format when **Import to Mew** is selected. For local imports it captures the source project working folder. It copies only referenced source-runtime environment values into the installation common definition, so a token configured only for Claude or Codex remains available in the other runtimes. Unrelated runtime environment values are excluded, and unresolved references fail before writing. It preserves the original configuration and never imports another CLI's private OAuth tokens. Native source editing and import conflict rules follow [the harness contract](agent-harness.md). Unsupported fields require the user to create an explicit common definition rather than silently losing behavior.

## Runtime application

`AgentSession` resolves common/project server usage and group gates for each `session/new` and `session/load` request, then includes only selected definitions whose saved connection status is `connected`. Definitions awaiting login, disconnected definitions, and definitions with a saved connection error remain registered in management but are excluded from ACP startup. Owners must first complete **Connect**, including for local and unauthenticated remote servers. This prevents an unapproved common MCP from blocking a runtime that requires every injected server to initialize. [ADR 0128](../decisions/0128-shared-mcp-readiness.md) records the readiness policy.

`AgentSession` records the shared MCP server names bound during `session/new` and `session/load` and publishes them in `SessionMeta.mcpServers` (`meta` events). The UI reads `SessionMeta.mcpServers` to display active session bindings and offer one-click session reload or new-conversation apply when ready selections diverge from the current conversation.

The selected common definitions are combined with existing debugger or Mewpet MCP bindings, which retain their own selection rules. The Node bridge runs `shared-mcp-stdio.bundle.mjs` while that bundle is current, or `shared-mcp-stdio.ts` otherwise ([ADR 0249](../decisions/0249-bundled-server-and-young-generation.md)). Its arguments identify the private registry directory and definition name. A stable `mew_<name>_<hash>` namespace avoids collisions with native server names and sanitized names. Existing native definitions can still load independently; importing does not disable them.

The bridge forwards the complete JSON-RPC stream, including notifications, server requests, tools, resources, and prompts. The default bridge uses SDK stdio transport for local servers. HTTP and SSE use SDK remote transports. Runtime differences in native remote transport and token stores are hidden behind this stdio connection. The bridge does not print authorization URLs or tokens. When an upstream request or transport fails at runtime, the bridge classifies the failure through `classifySharedMcpError()` and calls `recordSharedMcpFailure()` to degrade the saved status to `needs_auth` or `error` without exposing secrets, preventing later sessions from stalling on stale readiness.

Before each prompt, `AgentSession` compares the selected, connected names with the ones it loaded. When they differ, it stops the adapter and reloads the conversation through the [hibernation wake path](agent-sessions.md#idle-adapter-hibernation), then tells the agent which Mew connections are loaded. Without that note, an agent that already tried a same-service connector of its runtime, such as a claude.ai connector with no sign-in, tends to keep reporting it as disconnected. The check is skipped while background tasks run, because a restart would end them, and for runtimes without `session/load`. An unreadable registry keeps the loaded tools. Changing a connection's settings under the same name does not trigger a reload. See [ADR 0313](../decisions/0313-apply-mcp-changes-on-next-prompt.md).

Starting, clearing, or loading a conversation also reads the current list. Reconnecting a browser window does not. ACP support and the server's existing agent access boundary remain prerequisites; external CLIs launched outside Mew do not automatically receive these definitions.

### Local Rust relay trial

On Linux, `npm run build` builds `native/shared-mcp-relay/mew-shared-mcp-relay` when Cargo is available. With [`MEW_SHARED_MCP_RUST`](../../../docs/configuration/environment.md#server-settings) unset, new local bindings prefer Rust on Linux x64 when the shared MCP bundle is current and the binary passes the protocol probe. Other configurations use Node. Set `0` in the supervisor environment to force Node or `1` to request Rust on Linux even in source mode. Unrecognized values select Node. Let existing sessions drain before comparing paths. Remote HTTP, SSE, OAuth and management connection checks always use Node. See [ADR 0263](../decisions/0263-bundled-linux-shared-relay.md).

Selection runs after usage and readiness checks. A missing, incompatible or unresponsive executable (500 ms probe) selects Node. The Rust binding adds the Node executable path to the usual script, registry directory and name arguments. A one-shot Node child expands the local command, arguments, environment and working directory using the existing registry code. The launch reader defers the MCP SDK and OAuth code until the Node bridge or failure handler needs them. Only private pipes carry the `mew-shared-mcp-v1` launch response, limited to 4 MiB and five seconds. Node exits before Rust spawns the configured command. If preparation or spawn fails, Rust replaces itself with the original bridge before reading client input. The bridge reports configuration and launch errors through the existing classifier.

After launch, Rust forwards newline-delimited JSON-RPC in both directions with independent backpressure and request IDs. Each line is limited to 10 MiB, with up to 4,096 outstanding requests per direction and 4,096 bytes per string ID. Cancellation releases the pending ID and permits one racing response for each of the last 128 cancellations per direction. Unanswered initialization times out after 60 seconds. Invalid input closes the connection. An upstream failure or timeout invokes a short-lived Node process to update readiness only for the matching definition. Rust never replays a started command. Client EOF closes child stdin, allows up to two seconds, then escalates from SIGTERM to SIGKILL after up to two more seconds. Termination signals trigger process-group cleanup. Linux also signals the direct child if its relay dies.

## Shared authentication

Mew uses the pinned MCP SDK's OAuth discovery, dynamic client registration, PKCE, and token exchange. Credentials live under the installation's private MCP directory, separated by configuration identity and effective expanded header/OAuth values. Changing the endpoint, credentials, or other connection settings selects a different credential identity. PKCE verifiers remain in the interactive job's memory; background bridges cannot replace them. Each approval retains its own registered client and saves the matching client/token pair together. Native Claude/Codex OAuth credentials remain owned by those clients; the first common connection may require a new approval. Removing a Mew account cancels its pending authorization jobs and removes its legacy private MCP directory, but preserves the installation registry and credentials for other accounts.

Each bridge reads the same installation credential cache. A bounded process-shared refresh lock checks the latest saved token before exchanging a refresh token. If another process already rotated it, the waiting process uses the new tokens. Token/client-pair saves and invalidation use the same lock; status and discovery live in separate files so metadata publication cannot restore an older token pair. An epoch invalidates late saves after **Disconnect**, so an older connection cannot restore cleared credentials. Background bridges report that login is needed instead of opening an unattended authorization browser.

Codex ACP MCP startup diagnostics do not create assistant reply bubbles. The [conversation display contract](conversation-storage.md#display-tool-events) preserves their original records while excluding them from rendered turns. This does not suppress real MCP tool activity or change connection management.

Connection status records the latest successful check or authentication requirement; it is not continuous server health monitoring. **Connect** runs the MCP initialization handshake and calls `listTools()` when the server advertises tools, persisting `toolCount`, a bounded `toolNames` sample, and `checkedAt` alongside `status: "connected"`. **Log out** in grouped management, or **Disconnect** in the external source editor, cancels a pending job and clears saved credentials. Turning usage off preserves credentials and pending approval. Logout does not disable the definition, remove native CLI registrations, or revoke a provider grant remotely. An existing request may finish before credential invalidation is observed.

Readiness selection uses this saved status without opening a network connection during session creation. A previously connected server can still fail if its upstream becomes unavailable; `shared-mcp-stdio.ts` degrades the saved readiness on upstream failures so subsequent sessions skip the broken server until reconnected. Connection changes apply on a new conversation, clear, saved conversation load, or the next prompt. Local regression evidence is recorded in the [readiness work record](../work/shared-mcp-readiness.md).

## Connection jobs and API

All endpoints require an authenticated account with the `agent` feature and return `Cache-Control: no-store`. Inventory, status, and runtime use are available to every such account. Reading raw common definitions, changing definitions, importing, and starting/cancelling/disconnecting authentication or completing direct-browser OAuth additionally require the owner role. Endpoints accept the common server's name, rediscover the installation configuration, and never accept credential paths or another account ID.

| Endpoint | Result |
| --- | --- |
| `GET /api/agent/mcp/status?name=...` | `{name, status, error?, authMode?, ownsJob?, toolCount?, toolNames?, checkedAt?}`; status is `disconnected`, `connecting`, `needs_auth`, `connected`, or `error` (`authMode` is stripped for non-owners; OAuth authorize URLs and raw upstream errors are never returned) |
| `POST /api/agent/mcp/connect` | `{name}` starts or returns the installation's bounded connection job for that server |
| `POST /api/agent/mcp/authorize-url` | Owner-only (`Cache-Control: no-store`); returns `{url}` for the initiating owner's active `browser`-mode OAuth job |
| `POST /api/agent/mcp/callback` | Owner-only; accepts `{name, callbackUrl}` to complete the initiating owner's active OAuth job with state validation when loopback auto-redirect cannot reach the host |
| `POST /api/agent/mcp/cancel` | Cancels a pending job while preserving credentials |
| `POST /api/agent/mcp/disconnect` | Cancels work and clears the common connection's saved credentials |

A saved `needs_auth` status without `ownsJob` means that approval is required. The owner can start the connection and open its authorization page. The UI polls an active job and offers cancellation.

Only one job may run for a registry/server name. Only the initiating owner can fetch its authorization URL or submit its callback. The status field `ownsJob` identifies that owner.

An OAuth job binds a temporary listener to `127.0.0.1` with an unpredictable callback path. The owner opens the URL from `POST /api/agent/mcp/authorize-url`. If a redirected callback cannot reach the host, the owner submits the returned URL to `POST /api/agent/mcp/callback`. The job validates the owner and state, consumes one callback, and closes the listener and transport on completion, cancellation, or timeout.

## Verification

Isolated tests cover native import preservation, read-only imports, stale revisions, installation sharing, owner-only management, preserved private registries, injection and `SessionMeta.mcpServers` tracking across Claude/Codex/Antigravity new/load/clear requests, transport forwarding, runtime failure degradation, tool discovery probing, classified safe errors, credential epochs, simultaneous refresh from independent Node processes, desktop and browser OAuth callbacks, cancellation, account/access/configuration changes, and desktop/mobile UI controls. Tests use fixture MCP servers and authentication responses. They do not prove approval by a real provider, actual Cloudflare permissions, or production rollout. The dated [work record](../work/shared-mcp.md) lists checks actually performed.
