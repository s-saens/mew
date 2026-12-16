---
title: "0220: Offer a standalone PowerShell installer for native Windows"
description: "Adds install.ps1 to CLI releases for Windows x64 users without Node or npm. Reuses the standalone launcher, native runtime, and separate PowerShell update channel."
status: accepted
created: "2026-11-26"
extendedBy:
  - 0231-unified-release-and-self-update-architecture.md
---

# Offer a standalone PowerShell installer for native Windows

## Context

[ADR 0219](0219-windows-native-cli-preview.md) added a native Windows x64 preview through npm. A Windows user opening PowerShell for the first time may have neither Node.js nor npm.

## Decision

Ship `install.ps1` with the CLI release. It verifies and stages a private Node executable and the existing standalone CLI, then starts the same native Windows preview. A per-user launcher provides repeat access, and the running app checks GitHub releases for PowerShell-specific updates. The [shell bootstrap contract](../development/shell-installation.md#windows-powershell-bootstrap) owns paths and verification.

## Alternatives and consequences

Installing Node system-wide through a package manager could require a package manager, elevation, or a visible system change. Extending the setup wizard would couple this route to its managed WSL environment. The PowerShell bootstrap needs only Windows components and public release assets. It shares the preview's foreground lifecycle and platform limits. Future releases include an additional immutable installer asset and require Windows bootstrap checks.

## Decision notes

- Extended by: [ADR 0231](0231-unified-release-and-self-update-architecture.md) (unifies `vX.Y.Z` release tags and plans background daemon and GUI self-update parity)
