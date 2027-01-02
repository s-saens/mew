---
title: "0219: Offer a native Windows x64 CLI preview"
description: "Adds an opt-in Windows x64 foreground runtime to CLI releases, with Windows CI as a publication gate. Keeps WSL as the default Windows installation and retains manual ARM64 verification."
status: accepted
created: "2026-11-26"
updated: "2027-01-02"
extendedBy:
  - 0231-unified-release-and-self-update-architecture.md
  - 0317-publish-the-verified-build.md
---

# Offer a native Windows x64 CLI preview

## Context

Mew has a Windows execution layer, and [ADR 0190](0190-cli-release-platforms.md) kept its builds in manual CI. Windows users who want to use Mew directly from CMD or PowerShell need a release archive and a CLI option that selects it.

## Decision

Add `--native-windows` to the npm CLI. It selects the Windows x64 archive and runs Mew in the current terminal. Releases require the Windows x64 packaging and verification job alongside the four POSIX builds. Manual Windows CI retains both x64 and ARM64.

Keep managed WSL as the default Windows npm and wizard route. The preview can use an external PostgreSQL connection for document databases. The [Windows native contract](../development/windows-native.md) owns platform limits, and the [CLI release procedure](../operations/cli-release.md) owns publication and acceptance.

## Alternatives and consequences

Keeping Windows artifacts in manual CI would preserve the existing release matrix, but users would still need a maintainer build. Switching the default to native Windows would change existing installs and expose gaps in browser desktop, background control, and managed database support. The opt-in preview lets users run the existing Windows execution layer directly and keeps those features on the WSL route.

An x64 build or verification failure now blocks a new CLI release. ARM64 remains outside that gate while the native acceptance work continues. The first Windows archive ships with a new version so that existing release assets remain immutable.

## Decision notes

- Extended by: [ADR 0231](0231-unified-release-and-self-update-architecture.md) (unifies `vX.Y.Z` release tags and plans native Windows background daemon, login autostart, and GUI self-update parity)
- Extended by: [ADR 0317](0317-publish-the-verified-build.md) (also checks ARM64 on relevant pushes to `main`, still outside the release gate)
