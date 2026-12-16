---
title: "First administrator setup"
description: "Defines locally armed first-owner setup, fresh-install detection, durable closure, account locking, and installer IPC. Covers legacy multi-owner login lockout and selection without a restart, account recovery, and the agent setup and remote-access welcome popups."
updated: "2026-12-01"
---

# First administrator setup

A new installation creates its first `owner` in the browser. The user chooses an email and password and enters the workspace already signed in. On an existing installation, only its selected owner can sign in. The server preserves the owner’s account ID, password, and personal settings across the upgrade. See [owner sign-in and recovery](../../../docs/configuration/accounts.md).

## Fresh installation and local authority

Only a local CLI or installer can call `prepareFirstOwnerSetup` before loading the application server. HTTP requests cannot enable or reset setup. `server/account-storage.ts` owns `DATA_DIR/owner-setup.json` and the shared account lock; `server/first-owner-setup.ts` owns the capability and claim rules.

The account directory must contain no accounts. An existing `users.json`, including an empty one, or other persisted application state prevents an unmarked installation from becoming fresh. Only transient account, server, and CLI lock files are ignored. This conservative check treats damaged or partially restored installations as recovery cases.

The durable setup state is either `pending` or `closed`. Pending state contains a SHA-256 token hash, expiration, and optional initial workspace; the raw token is never persisted. The token has 32 random bytes encoded as 43 base64url characters and expires after one hour. A trusted local reopen rotates it and invalidates previous links. Expiration leaves setup pending so the UI can explain how to reopen it; expired links cannot create an account.

Any account creation seals setup, and reading an existing populated account store migrates it to closed state. Closure is written before account persistence and survives account deletion or loss of `users.json`. A crash between closure and account write requires local recovery. Restore the account store or use local recovery with the closure marker in place.

## Existing installations and local recovery

Both supported formats of `users.json` keep their original account keys. A sole existing owner can continue signing in. If several accounts have the owner role, authentication waits for a local operator to choose one. The CLI records that choice in the directory’s `ownerId` field under the same account lock as setup. Subsequent sign-ins and session checks use that ID. Previous account records, credentials, and personal data stay associated with their original IDs.

Before selection, the password endpoint returns its generic invalid-credentials response for every owner. Legacy owner fixtures count toward this ambiguity. `select-owner` preserves credentials and personal data, and the running server reloads the changed directory on its next account lookup. Selection requires no server restart or password reset. Existing login-throttle windows still apply. [Troubleshooting and commands](../../../docs/configuration/accounts.md#upgrading-an-existing-installation).

In the source checkout, pass the operation below to `npm run users --`. A packaged runtime includes the same command as `node server/usersCli.js`. Run it from that runtime directory with `MEW_DATA_DIR` set to the host’s actual data directory.

| Account state | Local operation |
| --- | --- |
| Several legacy owners | `list` shows the candidates. `select-owner <existing-owner-id>` chooses one. |
| Owner forgot the local password | `reset <owner-email>` issues a temporary password and invalidates existing password sessions. |
| Ownerless directory with archived accounts | `recover-owner <new-email>` creates a fresh account with a temporary password. Choose an email unused by archived accounts. |
| Sealed installation with a missing or empty directory | Restore the original directory to recover its identity. To start with a fresh owner, use `recover-owner` without an argument. It prints a randomly generated login email and a temporary password. |
| Several Mewlink identities on the chosen owner | `list` shows link IDs and their verified identities. Use `unlink-mewlink <owner-link-id>` to remove each extra identity. External sign-in resumes when one link remains. A passwordless owner must keep its last link. |
| Unreadable or corrupt account state | Restore the directory from a known backup. Account operations preserve the damaged file and fail before writing a replacement. |

## Account transaction and HTTP boundary

`accounts.lock` serializes account mutations across the application and local CLI. Every mutation reloads the authoritative store under the lock. Claiming setup rechecks the token, expiration, pending state, and absence of **all** accounts inside that transaction. Simultaneous claims can create only one owner. The ordinary password policy and hash are reused; the new credential has `mustChangePassword=false`.

| Request | Contract |
| --- | --- |
| `GET /api/auth/me` | Returns optional `setupRequired` along with the existing authentication status. Never returns a token or enables setup. |
| `POST /api/auth/setup` | Accepts `{ token, email, password, displayName? }`. A successful claim returns status 201, the existing authenticated status shape, and the normal session cookie. |
| Invalid fields | 400; no account is created. |
| Invalid or expired capability | 403; no account is created. |
| Closed setup, competing claim, or busy account transaction | 409; the client refreshes authentication state. |
| Repeated failed capability claims | 429 through the existing login throttling policy. |

Both responses use `Cache-Control: no-store`. Existing request-origin checks apply. Mewlink/P2P requests cannot bootstrap an owner, even with a token; their authentication status does not expose pending setup. Local setup does not grant guest access or change ordinary work authorization. See [access control](access-control.md).

## Browser entry

The trusted launcher opens `<local-base-url>#setup=<token>`. The fragment is consumed and removed with `history.replaceState` before account or workspace UI loads. It stays only in page memory, never browser storage, query strings, or API response bodies. Submission carries it in the JSON request body. Application and installer logs must not contain the private setup URL.

While setup is pending, the workspace is not imported. The compact setup form asks for email, password, and confirmation and uses the existing login theme and localized UI. A successful claim enters the workspace without a temporary-password step. Missing, rejected, or expired links show local reopen guidance. An already completed setup refreshes status and uses the ordinary login screen when a session is absent.

After a successful first-owner claim, `AppBootstrap` opens agent setup once the authenticated workspace is ready. Closing agent setup opens the shared remote-access popup, which offers **Mewlink**, **Tailscale**, and **Cloudflare Tunnel**. Owners can reopen agent setup from **Menu → Agent setup**. This page-memory welcome state is set only by successful account creation; existing installations, ordinary login, a competing claim, authentication refresh, and later reloads do not trigger it. Dismissing it preserves the new account and workspace. Owners can open the same popup again from **Menu → Mewlink**. Provider setup follows the [remote-access contract](remote-access.md#opening-device-connection-settings); no provider is registered merely by showing the welcome popup.

## CLI and installer transport

The prebuilt CLI defaults to browser setup. Its host prepares state before loading the server, sends the base listener URL plus an optional private `setupUrl` over parent-child IPC, and saves the selected initial workspace after creation. Normal output prints the base URL; automatic browser opening receives the private URL. `--owner-email` automates first-owner creation on a fresh host. It reuses an existing active owner and leaves ambiguous directories for local recovery. `--no-open` requires the operator to arrange a trusted local setup or use explicit account administration.

`--installer` disables automatic browser opening and reserves stdout for structured readiness and reopen-error records. `MEW_INSTALLER_READY {"url":"..."}` supplies the address; `MEW_INSTALLER_ERROR {"code":"reopen-failed"}` reports a failed reopen without disclosing raw errors or credentials and without stopping the running host. Preparation, child output, and ordinary messages go to stderr. The Windows controller consumes these lines in memory and opens the Windows browser. Its private stdin command `MEW_INSTALLER_OPEN` requests another address through host IPC, rotating a pending setup capability without restarting the host. Once initialized, reopening returns only the base URL. Closing the installer control input shuts down its owned CLI host through the normal shutdown path.

For source installations, `./mew setup` calls the local `usersCli setup --json` operation before server startup, then prints a private setup link to the operator's terminal. It never writes that link to the server log. An operator can explicitly request a replacement local link with the same user CLI operation while setup remains pending; its JSON output is a credential and must not be recorded in shared logs.

If `accounts.lock` or its recovery guard is left unreadable or stale, setup fails closed. A local operator must establish that no account mutation process is active before repairing a stale file. This is not an automatic enrollment reset. Preserve the account store and closure marker.

[Decision](../decisions/0142-browser-first-owner-setup.md) · [CLI distribution](cli-distribution.md) · [Windows installer](windows-installer.md)
