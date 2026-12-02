# syntax=docker/dockerfile:1.7

ARG NODE_IMAGE=node:24-bookworm-slim

FROM ${NODE_IMAGE} AS base

ARG MEW_VERSION=0.0.0-dev
ARG OCI_REVISION=unknown

LABEL org.opencontainers.image.title="Mew" \
      org.opencontainers.image.description="Browser workspace for documents, code, terminals, and AI agents" \
      org.opencontainers.image.source="https://github.com/s-saens/mew" \
      org.opencontainers.image.url="https://mew.run" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${MEW_VERSION}" \
      org.opencontainers.image.revision="${OCI_REVISION}"

RUN apt-get update && apt-get install -y --no-install-recommends \
      bash \
      ca-certificates \
      curl \
      git \
      openssh-client \
      tini \
      tmux \
    && rm -rf /var/lib/apt/lists/*

# Rename the stock UID/GID 1000 `node` user to `mew` for a predictable non-root identity.
RUN groupmod -n mew node \
    && usermod -l mew -d /home/mew -m node \
    && mkdir -p /app /data /workspace \
    && chown -R mew:mew /app /data /workspace

COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

ENV NODE_ENV=production \
    MEW_DISTRIBUTION=release \
    MEW_INSTALL_CHANNEL=container \
    MEW_INSTALL_VERSION=${MEW_VERSION} \
    MEW_WORKSPACE=/workspace \
    MEW_DATA_DIR=/data \
    MEW_BIND=0.0.0.0 \
    MEW_TEAM_PORT=5000 \
    HOME=/data/home \
    XDG_CONFIG_HOME=/data/config \
    XDG_DATA_HOME=/data/share \
    XDG_STATE_HOME=/data/state \
    XDG_CACHE_HOME=/data/cache \
    PATH=/app/bin:/data/home/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    TERM=xterm-256color \
    LANG=C.UTF-8

WORKDIR /workspace
EXPOSE 5000
VOLUME ["/data", "/workspace"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS --head "http://127.0.0.1:${MEW_TEAM_PORT:-5000}/" >/dev/null || exit 1

USER mew
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "/app/server/serve.js"]

# ---------------------------------------------------------------------------
# Release target: packages a pre-verified mew-runtime-linux-{x64,arm64}.tar.gz
# produced by CI without recompiling native addons under QEMU.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS release-extract
ARG TARGETARCH
ARG RUNTIME_DIR=release-runtime
COPY ${RUNTIME_DIR}/ /tmp/runtime-dist/
RUN set -eu; \
    case "${TARGETARCH}" in \
      amd64) node_arch="x64" ;; \
      arm64) node_arch="arm64" ;; \
      *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    archive="/tmp/runtime-dist/mew-runtime-linux-${node_arch}.tar.gz"; \
    test -f "${archive}"; \
    mkdir -p /app; \
    tar -xzf "${archive}" -C /app; \
    rm -rf /app/node_modules/@embedded-postgres /tmp/runtime-dist

FROM base AS release
COPY --from=release-extract --chown=mew:mew /app /app

# ---------------------------------------------------------------------------
# Default source target: builds the runtime directly from a repository checkout.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS source-builder
RUN apt-get update && apt-get install -y --no-install-recommends \
      build-essential \
      ca-certificates \
      curl \
      python3 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
COPY package.json package-lock.json ./
COPY packages/ ./packages/
COPY apps/cli/package.json ./apps/cli/package.json
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build \
    && node server/release-runtime.ts --output /tmp/out \
    && mkdir -p /app \
    && tar -xzf /tmp/out/mew-runtime-linux-*.tar.gz -C /app \
    && rm -rf /app/node_modules/@embedded-postgres /tmp/out

FROM base AS source
COPY --from=source-builder --chown=mew:mew /app /app
