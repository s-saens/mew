---
title: "Deployment"
created: "2026-09-11"
updated: "2026-10-29"
description: "Links to source installation, HTTPS, update, backup, and recovery guidance for self-hosted server operators. Project publication and central service operations procedures are kept in separate maintenance documentation."
상위파일: "../README.md"
---
# Deployment

For a first installation on a personal computer, follow the [user installation guide](../guides/getting-started-ko.md). This document links to installation, HTTPS, update, and recovery guidance for self-hosted server operators.

- [Container deployment (Docker and Podman)](container.md): multi-arch `ghcr.io/s-saens/mew` image, Compose with separated Postgres, and rootless Podman
- [Native server installation](native.md): dedicated OS user, HTTPS, systemd, and backups
- [Pre- and post-deployment checks](../operations/deployment.md)
- [Access, security, and recovery](../operations/MOC.md)

## Project maintenance procedures

[CLI releases](../../.mew/docs/operations/cli-release.md) for Mew project publishers and Mewlink deployment (private `mew-link/docs/operations/remote-central.md`) and email login deployment (private `mew-link/docs/operations/email-login.md`) for central service operators are managed in project documentation. General host installations and the central service are separate deployment targets; check each document's actual publication, application, and verification status.
