---
title: "Container deployment (Docker and Podman)"
created: "2026-12-02"
updated: "2026-12-02"
description: "Covers deploying Mew with the official multi-arch OCI image (ghcr.io/s-saens/mew) using Docker Compose, standalone Docker, or rootless Podman, including separated PostgreSQL, non-root volume permissions, first-owner setup, updates, and remote access."
상위파일:
  - "_deployment.md"
---

# Container deployment (Docker and Podman)

Mew publishes an official multi-architecture OCI image (`linux/amd64` and `linux/arm64`) at `ghcr.io/s-saens/mew` from each unified `v<version>` GitHub Release.

The image runs as a non-root user (`mew`, UID/GID `1000`), uses `tini` as PID 1, includes Node.js 24, `git`, `openssh-client`, and bundled `tmux`, and keeps persistent state outside the container layer under `/data` and `/workspace`.

> **Publication note:** Official images are published to GitHub Container Registry when a unified `v<version>` release is tagged. Before a release tag is published, you can build the same image locally from a repository checkout using [`Dockerfile`](../../Dockerfile).

## 1. Docker Compose (recommended for servers)

The repository's [`compose.yaml`](../../compose.yaml) runs Mew alongside a separated `postgres:16-alpine` service for the `/db` database view, with both services bound to host loopback (`127.0.0.1`) by default.

Download `compose.yaml` (or use the copy in your repository checkout):

```bash
curl -fsSLO https://raw.githubusercontent.com/s-saens/mew/main/compose.yaml
mkdir -p ./workspace
docker compose up -d
```

Check the first-time administrator setup link from the container logs:

```bash
docker compose logs mew
```

On a fresh `/data` volume, Mew prints a single-use private setup link valid for 60 minutes:

```text
[mew] First-time administrator setup required.
[mew] Open this private setup link in your browser (valid for 60 minutes):
[mew]   http://127.0.0.1:5000#setup=<token>
```

Open that URL in your browser to create the installation owner account. Once the owner account is created, the setup token is sealed and subsequent restarts open the normal sign-in screen.

### Optional Compose environment variables

Create a `.env` file beside `compose.yaml` to customize defaults:

| Variable | Default | Purpose |
| --- | --- | --- |
| `MEW_IMAGE_TAG` | `latest` | OCI image tag (`latest`, `0.2`, or `0.2.0`) |
| `MEW_WORKSPACE_PATH` | `./workspace` | Host directory mounted to `/workspace` |
| `MEW_HOST_BIND` | `127.0.0.1` | Host interface for the published port |
| `MEW_PORT` | `5000` | Host port mapped to container port `5000` |
| `MEW_UID` / `MEW_GID` | `1000` / `1000` | Container process UID/GID to match host workspace ownership |
| `MEW_PG_PASSWORD` | `mew_dev_password` | Change before deploying on a shared host |
| `MEW_DB_PORT` | `55432` | Loopback host port for Postgres (`127.0.0.1:55432`) |
| `MEW_PUBLIC_URL` | *(empty)* | Base URL printed in the first-owner setup link (for example `https://mew.example.com`) |
| `MEW_GIT_NAME` / `MEW_GIT_EMAIL` | `mew` / `mew@localhost` | Default Git commit author inside the container |

## 2. Standalone `docker run` (without PostgreSQL)

PostgreSQL is optional. Standalone `docker run` starts Mew without a database container; document editing, Git, terminals, and AI agents work normally while `/db` features degrade gracefully until `DATABASE_URL` is configured.

```bash
docker run -d \
  --name mew \
  --restart unless-stopped \
  -p 127.0.0.1:5000:5000 \
  -v mew_data:/data \
  -v "$PWD:/workspace" \
  ghcr.io/s-saens/mew:latest
```

Retrieve the first-owner setup link on a fresh `/data` volume:

```bash
docker logs mew
```

## 3. Rootless Podman

The image works with rootless Podman and `podman compose`. When bind-mounting a host folder into `/workspace`, use `--userns=keep-id` so files created inside Mew match your host user:

```bash
podman run -d \
  --name mew \
  --userns=keep-id \
  -p 127.0.0.1:5000:5000 \
  -v mew_data:/data:Z \
  -v "$PWD:/workspace:Z" \
  ghcr.io/s-saens/mew:latest
```

On hosts without SELinux enforcing, omit the `:Z` suffix.

## 4. Storage layout and permissions

All mutable state lives under two container volumes:

- **`/data`** (`MEW_DATA_DIR`): owner accounts, login sessions, guest path rules, Mewlink device registration, container `HOME` (`/data/home`), XDG config/state/cache, and any user-installed standalone agent CLIs. **Back up `/data` before major upgrades.**
- **`/workspace`** (`MEW_WORKSPACE`): your project directories and files. Mount only directories you intend to expose to Mew and its terminals.

If you bind-mount a host directory to `/data` instead of using a named volume, ensure it is writable by the container UID (default `1000:1000`):

```bash
mkdir -p ./data ./workspace
chown -R 1000:1000 ./data
```

Or pass `--user "$(id -u):$(id -g)"` (or `MEW_UID` / `MEW_GID` in Compose) so the container runs as your host UID/GID.

## 5. Updating Mew in a container

Containers follow immutable OCI image updates (`MEW_INSTALL_CHANNEL=container`). Inside the app, **Menu → Updates** checks the latest unified `v<version>` GitHub Release and displays update availability and image pull guidance in the `!` popover. Agent CLIs installed under `/data` remain persistent across image recreates and can be updated independently.

With Docker Compose:

```bash
docker compose pull
docker compose up -d
```

With standalone Docker:

```bash
docker pull ghcr.io/s-saens/mew:latest
docker rm -f mew
# Re-run your `docker run` command with the same `mew_data` and `/workspace` volumes
```

## 6. Account management and recovery

Run the host account CLI inside the running container:

```bash
# List the current installation owner
docker exec mew node /app/server/usersCli.js list

# Reset the owner password (prints a temporary password)
docker exec mew node /app/server/usersCli.js reset owner@example.com

# Recover a missing owner account
docker exec mew node /app/server/usersCli.js recover-owner
```

## 7. Security and remote access

- Inside the container, Mew listens on `0.0.0.0:5000` (`MEW_BIND=0.0.0.0`) so Docker/Podman port forwarding can reach it, while `compose.yaml` and the `docker run` examples bind only `127.0.0.1:5000` on the host.
- Do not publish port `5000` directly to `0.0.0.0` on a public internet interface. Expose Mew through **Mewlink** (**Menu → Mewlink**), **Tailscale Serve**, **Cloudflare Tunnel**, or an HTTPS reverse proxy that forwards `Host`, `X-Forwarded-Proto: https`, and WebSocket upgrades at the root path `/`.
- See [Security operations](../operations/security.md) and [Deployment runbook](../operations/deployment.md) for reverse-proxy and backup requirements.

## 8. Building the image locally from source

To build the image from a local repository checkout without waiting for a GHCR release:

```bash
docker build -t ghcr.io/s-saens/mew:local .
MEW_IMAGE_TAG=local docker compose up -d
```
