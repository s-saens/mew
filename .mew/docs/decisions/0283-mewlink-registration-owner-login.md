---
title: "Mewlink sign-in for the registering account"
description: "Lets the central account that registered a device sign in as its local owner, both at the public device address and from direct browser access through a confirmed central page. Keeps existing bindings, password login and revocation, and records the trust and deployment boundaries."
created: 2026-12-20
status: accepted
applicationStatus: "Central Mewlink deployed on 2026-12-21 (Worker version 54d9fed0). Mew built locally the same day; the running Mew server must be restarted to load the host changes."
extends:
  - 0007-mewlink-self-service-linking.md
related:
  - 0228-single-owner-workspace.md
---

# Mewlink sign-in for the registering account

## Context

Device registration and workspace login were separate. An owner who registered a device with Mewlink account A and then opened `link.mew.run/A/<device>` still saw the local password screen. The owner had to link A to the local account by signing in with the password once. Direct access through a loopback, LAN or tunnel address offered only email and password. The user asked that the account used for registration open the device directly, and that the direct login screen offer Mewlink sign-in.

## Decision

- **Registration counts as a binding.** Only the local owner can register, within five minutes, and approval requires central account A, so the action proves both accounts. When a verified identity matches the registration issuer and owner, and the owner who registered is still the active owner with no binding, the host records it as that owner's binding. This happens on the first P2P ticket or direct login. An existing binding is never replaced. The owner can still revoke the binding, but A's next verified sign-in recreates it while the device stays registered to A.
- **Device address.** The launcher already sends the central identity when the browser has a central session and no saved local session. With the binding in place, the host opens the workspace without a login screen.
- **Direct access.** The login screen shows **Sign in with Mewlink** when the host is registered. The host stores a random state in a 10-minute HttpOnly cookie and opens `{central}/login/{instance}`. After central sign-in, the page shows the destination host. On **Continue**, central signs a 60-second assertion with audience `mew-direct-login`. The assertion contains the identity, instance, state and destination origin. The browser receives it in the URL fragment of that origin. The host accepts it once, only with the matching state cookie, from the same origin, and signed by the pinned central key. It then creates a session bound to that binding.

## Alternatives

- **Trust the registration account without storing a binding.** This would have needed separate checks for trusted browsers and revocation. Storing a binding reuses the existing single-binding checks.
- **Deliver the assertion over the host's central WebSocket and let the browser poll.** This avoids redirects but has the same consent problem as a device-code flow and needs new Durable Object messages.
- **Skip the confirmation for loopback destinations.** This saves one click, but always confirming keeps the central page simple and shows every non-local destination.

## Rationale and consequences

Anyone who controls central account A can now open the workspace of a device registered to A. Central two-factor authentication protects that account and is recommended after each sign-in (private `mew-link/docs/decisions/0285-recommended-mewlink-two-factor.md`). Password login, trusted-browser checks, revocation on unlink, password change and owner change remain. Direct sessions created through Mewlink expire when their binding is removed.

A person who can reach a host directly could start a login and send the owner a central link that returns to an attacker origin. The state cookie stays in the attacker's browser, so the assertion is useless unless the owner continues on a page that shows the attacker's host. The confirmation page is the safeguard against this phishing case.

[Remote access](../development/remote-access.md#approved-mewlink-account-login) owns the routes and checks. [Account settings](../../../docs/configuration/accounts.md#linking-mewlink-to-an-existing-email-account) owns the usage steps.
