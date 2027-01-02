import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'

const root = path.resolve(import.meta.dirname, '..')

test('Dockerfile defines non-root multi-arch release and source targets with explicit data/workspace volumes', async () => {
  const dockerfile = await fs.readFile(path.join(root, 'Dockerfile'), 'utf8')
  assert.match(dockerfile, /FROM \$\{NODE_IMAGE\} AS base/)
  assert.match(dockerfile, /FROM base AS release/)
  assert.match(dockerfile, /FROM base AS source/)
  assert.match(dockerfile, /USER mew/)
  assert.match(dockerfile, /MEW_DISTRIBUTION=release/)
  assert.match(dockerfile, /MEW_INSTALL_CHANNEL=container/)
  assert.match(dockerfile, /MEW_BIND=0\.0\.0\.0/)
  assert.match(dockerfile, /VOLUME \["\/data", "\/workspace"\]/)
  assert.match(dockerfile, /HEALTHCHECK\b/)
  assert.match(dockerfile, /ENTRYPOINT \["\/usr\/bin\/tini", "--", "\/usr\/local\/bin\/docker-entrypoint\.sh"\]/)
  assert.match(dockerfile, /rm -rf \/app\/node_modules\/@embedded-postgres/)
})

test('docker-entrypoint.sh checks /data and /workspace writability, arms setup before creating XDG dirs, and prints first-owner setup links', async () => {
  const entrypoint = await fs.readFile(path.join(root, 'docker-entrypoint.sh'), 'utf8')
  assert.match(entrypoint, /\[ ! -w "\$DATA_DIR" \] \|\| ! chmod 700 "\$DATA_DIR"/)
  assert.match(entrypoint, /\[ ! -w "\$WORKSPACE_DIR" \]/)
  assert.match(entrypoint, /XDG_CONFIG_HOME/)
  assert.match(entrypoint, /git config --global --add safe\.directory '\*'/)
  assert.match(entrypoint, /node \/app\/server\/usersCli\.js setup --json\)"/)
  assert.ok(
    entrypoint.indexOf('node /app/server/usersCli.js setup --json') < entrypoint.indexOf('XDG_CONFIG_HOME'),
    'first-owner setup must run before creating /data home and XDG subdirectories'
  )
  assert.doesNotMatch(entrypoint, /usersCli\.js setup --json 2>\/dev\/null \|\| true/)
  assert.match(entrypoint, /#setup=\$\{SETUP_TOKEN\}/)
  assert.match(entrypoint, /exec "\$@"/)
})

test('compose.yaml separates Postgres 16, defaults host bindings to loopback, and preserves db:up compatibility', async () => {
  const compose = await fs.readFile(path.join(root, 'compose.yaml'), 'utf8')
  assert.match(compose, /image:\s*postgres:16-alpine/)
  assert.match(compose, /127\.0\.0\.1:\$\{MEW_DB_PORT:-55432\}:5432/)
  assert.match(compose, /image:\s*ghcr\.io\/s-saens\/mew:\$\{MEW_IMAGE_TAG:-latest\}/)
  assert.match(compose, /"\$\{MEW_HOST_BIND:-127\.0\.0\.1\}:\$\{MEW_PORT:-5000\}:5000"/)
  assert.match(compose, /MEW_PG_PASSWORD:-mew_dev_password/)
  assert.match(compose, /condition:\s*service_healthy/)
  assert.match(compose, /mew_pgdata:/)
  assert.match(compose, /mew_data:/)
  assert.equal(await fs.stat(path.join(root, 'docker-compose.yml')).then(() => true, () => false), false)
})

test('cli-release.yml builds, smoke-tests, and publishes multi-arch GHCR container images on unified v* tags', async () => {
  const workflow = await fs.readFile(path.join(root, '.github/workflows/cli-release.yml'), 'utf8')
  assert.match(workflow, /^\s*container:/m)
  assert.match(workflow, /packages:\s*write/)
  assert.match(workflow, /platforms:\s*linux\/amd64,linux\/arm64/)
  assert.match(workflow, /target:\s*release/)
  assert.match(workflow, /registry:\s*ghcr\.io/)
  assert.match(workflow, /mew-runtime-linux-x64\.tar\.gz\.sha256/)
  assert.match(workflow, /mew-runtime-linux-arm64\.tar\.gz\.sha256/)
  assert.match(workflow, /Smoke-test container startup/)
  assert.doesNotMatch(workflow, /chmod 777/)
  assert.doesNotMatch(workflow, /cache-to:/, 'the revision argument invalidates every image layer per commit, so a stored cache is never reused')
  assert.match(workflow, /mew-smoke-data:\/data/)
  assert.match(workflow, /mew-smoke-workspace:\/workspace/)
  assert.match(workflow, /--user "\$\(id -u\):\$\(id -g\)"/)
  assert.match(workflow, /docker logs "\$name"/)
})
