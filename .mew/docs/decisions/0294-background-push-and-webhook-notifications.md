---
title: "Server-driven background agent notifications, Web Push (VAPID), and webhook delivery"
description: "Extends Mew notifications with detached agent-host event capture over private IPC, a persistent per-account inbox, native RFC 8291/8292 Web Push delivery through the notification service worker, owner-managed webhooks with a separate setup guide, and direct notification-settings shortcuts."
created: "2026-12-26"
decided: "2026-12-26"
status: "accepted"
applicationStatus: "implemented and verified locally; production build, server restart, and physical-device push checks remain separate"
extends: "0126-mobile-browser-notifications.md"
---

## Context

Under [ADR 0126](0126-mobile-browser-notifications.md), Mew delivered OS notifications only for events received by a running, connected browser tab viewing the current project. When users switched projects, closed a desktop browser, or put a mobile browser in the background, the detached agent supervisor (`server/agentHost.ts`) continued executing turns to completion, but no client remained awake to detect the completion, approval request, or error and notify the user. Users also requested outbound webhook delivery (such as Discord, Slack, Telegram, ntfy, and custom JSON endpoints) and direct access to notification settings from the workspace menu's Notifications heading.

## Decision

1. **Passive server-side event capture**: Add a passive `observe()` hook to `AgentSession` (`server/agentAcp.ts`) that receives live (non-replayed) events without counting toward `#listeners` or preventing the 30-minute idle shutdown. `server/agentHost.ts` feeds these events into the shared `createAgentNoticeTracker` (`shared/agent-notification-rules.ts`) and forwards resulting notices and permission resolutions over a private local IPC socket (`DATA_DIR/notifications/events.sock`, `server/notification-ipc.ts`) to the running Mew server.
2. **Persistent per-account inbox and presence awareness**: `server/notifications.ts` stores up to 50 recent server notices per account in `DATA_DIR/notifications/state.json` (mode `0o600`), broadcasts live arrivals and cross-device dismissals over `/api/presence`, and tracks active focused sessions via `hasActiveAccountSession()` in `server/presence.ts` to support away-only push and webhook suppression.
3. **Standard Web Push (RFC 8291 `aes128gcm` + RFC 8292 VAPID) without external packages**: `server/web-push.ts` generates and persists an installation-local P-256 VAPID keypair (`DATA_DIR/notifications/vapid.json`, mode `0o600`) using Node's built-in `node:crypto`, validates HTTPS non-private push endpoints, encrypts payloads end-to-end, signs ES256 VAPID headers, and automatically prunes expired `404`/`410` subscriptions. `public/notification-worker.js` adds `push` (with optional App Badging updates), `pushsubscriptionchange`, and `mew-push-v1` click routing (`clients.matchAll` or safe same-origin `/?notice=<id>` `openWindow`) while preserving its narrow `/__mew_notifications__/` scope, absence of a `fetch` handler or offline cache, and existing `mew-notification-v1` client isolation. `src/utils/web-push-client.ts` pre-warms the worker for iOS Safari user-gesture subscription reliability, matches the current device via endpoint SHA-256 hash, suppresses duplicate in-tab desktop alerts when Web Push already handles the event on that browser, and auto-enrolls Web Push when browser notifications are granted (unless explicitly opted out).
4. **Owner-managed webhook delivery**: `server/webhook-delivery.ts` supports auto-detected and explicit `discord`, `slack`, `telegram`, `ntfy`, `google-chat`, and signed `generic` JSON (`X-Mew-Signature-256` HMAC-SHA256) formats, custom HTTP headers (masked on read, rejecting CRLF and reserved headers), per-webhook `onlyWhenAway` filtering, automatic exponential-backoff retries (up to 3 attempts on `429`/`5xx`/network errors, honoring `Retry-After`), and a per-webhook recent delivery history (up to 10 records with status, latency, and attempt count). Webhook URLs, secrets, and header values stay server-side (`0o600`) and return only masked previews to the UI. Raw error messages, prompts, tool commands, and absolute filesystem paths are never included in notification payloads.
5. **Optional host desktop OS alerts and project action hooks**: `server/desktop-notify.ts` provides an opt-in owner setting for direct host OS notifications (macOS `osascript`, GUI Linux `notify-send`, Windows WinRT Toast, argument/env-safe without shell interpolation) when running Mew locally on a desktop machine so alerts still appear after quitting non-Safari browsers (`Cmd+Q`). Background project build/deploy completions in `server/project-actions-routes.ts` dispatch through the same `NotificationService`.
6. **Menu settings shortcut and contextual guides**: Place a compact settings icon button (`menu.notificationSettings`) immediately to the right of **View all** in the workspace menu's Notifications heading (and in the full notification history dialog) that opens Settings directly to the **Notifications** section, with collapsible mobile and desktop guidance. The Webhooks section links to the [setup guide](../../../docs/configuration/webhooks.md) so owners can read provider instructions without losing their draft.

## Alternatives and rationale

- **Native-only push (APNs / FCM) first**: Requires a centralized push relay holding Apple/Google signing keys, paid developer accounts, and app distribution, which breaks self-hosted direct-access setups. Standard Web Push (VAPID) works directly from self-hosted HTTPS instances (including Tailscale Serve and Cloudflare Tunnel) on Android browsers, iOS 16.4+ Home Screen web apps, and macOS Safari (`webpushd`) even after closing the browser, while leaving room for future native APNs/FCM relays over the same `NotificationService`.
- **Adding a third-party `web-push` npm dependency**: Node 24's built-in `node:crypto` provides P-256 ECDH, HKDF-SHA256, AES-128-GCM, and IEEE P1363 ES256 signing natively, avoiding extra supply-chain surface and giving direct control over endpoint SSRF checks and timeouts.
- **Polling `agentHost` sockets from the main server**: Scales poorly with many tabs and adds delay. A fire-and-forget private IPC emission from `agentHost.ts` keeps agent hosts lightweight and delivers notifications immediately.

## Consequences

- Direct HTTPS and localhost deployments gain closed-browser background Web Push on supported browsers (Android Chrome/Edge/Brave, iOS/iPadOS 16.4+ installed Home Screen PWA, macOS Safari/Web App, desktop browsers). Non-Safari macOS desktop browsers still require the browser process to stay running (closed windows, not `Cmd+Q`).
- Mewlink cross-origin iframe sessions cannot subscribe to browser `PushManager` directly without a separate central-origin update; they still receive cross-project persistent inbox sync, live presence updates, and server-side webhook delivery.
- Raw secrets and webhook URLs never leave the server; only owners can create, edit, delete, or test webhooks.
- Applying changes to a running server still requires an explicit production build and user-managed server restart.

## Decision notes

Implemented in `shared/notifications.ts`, `shared/agent-notification-rules.ts`, `server/web-push.ts`, `server/webhook-delivery.ts`, `server/desktop-notify.ts`, `server/notifications.ts`, `server/notification-routes.ts`, `server/notification-ipc.ts`, `server/project-actions-routes.ts`, `public/notification-worker.js`, `src/utils/web-push-client.ts`, and `src/components/notification-channels-settings.tsx`.
