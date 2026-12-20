---
title: "コンテナーデプロイ（Docker・Podman）"
created: "2026-12-02"
updated: "2026-12-02"
description: "公式マルチアーキテクチャ OCI イメージ（ghcr.io/s-saens/mew）を使い、Docker Compose、単体 Docker、またはルートレス Podman で Mew をデプロイする手順を解説します。分離された PostgreSQL、非 root ボリューム権限、初回オーナー設定、更新、リモートアクセスを含みます。"
상위파일:
  - "_deployment.md"
---

# コンテナーデプロイ（Docker・Podman）

Mew は、共通の `v<version>` GitHub リリースごとに、公式のマルチアーキテクチャ OCI イメージ（`linux/amd64` および `linux/arm64`）を `ghcr.io/s-saens/mew` で公開しています。

このイメージは非 root ユーザー（`mew`、UID/GID `1000`）で動作し、PID 1 に `tini` を使用します。Node.js 24、`git`、`openssh-client`、同梱の `tmux` を含み、永続状態はコンテナー層の外にある `/data` と `/workspace` に保存します。

> **公開に関する注記**: 公式イメージは、共通の `v<version>` リリースタグが打たれたタイミングで GitHub Container Registry に公開されます。リリースタグの公開前でも、リポジトリのチェックアウトから [`Dockerfile`](../../../Dockerfile) を使って同じイメージをローカルでビルドできます。

<a id="1-docker-compose-recommended-for-servers"></a>

## 1. Docker Compose（サーバー向け推奨）

リポジトリの [`compose.yaml`](../../../compose.yaml) は、`/db` データベースビュー用の分離された `postgres:16-alpine` サービスとあわせて Mew を起動します。どちらのサービスも、既定でホストのループバック（`127.0.0.1`）にバインドされます。

`compose.yaml` をダウンロードするか、リポジトリのチェックアウトにあるファイルを使用します。

```bash
curl -fsSLO https://raw.githubusercontent.com/s-saens/mew/main/compose.yaml
mkdir -p ./workspace
docker compose up -d
```

コンテナーのログから初回管理者セットアップリンクを確認します。

```bash
docker compose logs mew
```

新規の `/data` ボリュームでは、60 分間有効なワンタイムの専用セットアップリンクが出力されます。

```text
[mew] First-time administrator setup required.
[mew] Open this private setup link in your browser (valid for 60 minutes):
[mew]   http://127.0.0.1:5000#setup=<token>
```

ブラウザーでその URL を開き、このインストールのオーナーアカウントを作成してください。オーナーアカウントを作成するとセットアップトークンは無効化され、以降の再起動では通常のログイン画面が開きます。

<a id="optional-compose-environment-variables"></a>

### オプションの Compose 環境変数

既定値を変更するには、`compose.yaml` と同じディレクトリに `.env` ファイルを作成します。

| 変数 | 既定値 | 用途 |
| --- | --- | --- |
| `MEW_IMAGE_TAG` | `latest` | OCI イメージタグ（`latest`、`0.2`、または `0.2.0`） |
| `MEW_WORKSPACE_PATH` | `./workspace` | `/workspace` にマウントするホストディレクトリ |
| `MEW_HOST_BIND` | `127.0.0.1` | 公開ポートのホスト側インターフェース |
| `MEW_PORT` | `5000` | コンテナーのポート `5000` に割り当てるホストポート |
| `MEW_UID` / `MEW_GID` | `1000` / `1000` | ホストのワークスペース所有者に合わせるコンテナープロセスの UID/GID |
| `MEW_PG_PASSWORD` | `mew_dev_password` | 共有ホストへデプロイする前に変更してください |
| `MEW_DB_PORT` | `55432` | Postgres 用のループバックホストポート（`127.0.0.1:55432`） |
| `MEW_PUBLIC_URL` | *（空）* | 初回オーナーセットアップリンクに表示するベース URL（例: `https://mew.example.com`） |
| `MEW_GIT_NAME` / `MEW_GIT_EMAIL` | `mew` / `mew@localhost` | コンテナー内での既定の Git コミット作成者 |

<a id="2-standalone-docker-run-without-postgresql"></a>

## 2. 単体の `docker run`（PostgreSQL なし）

PostgreSQL は任意です。単体の `docker run` ではデータベースコンテナーなしで Mew を起動します。ドキュメント編集、Git、ターミナル、AI エージェントは通常どおり動作し、`/db` 機能は `DATABASE_URL` を設定するまで段階的に制限された状態で動作します。

```bash
docker run -d \
  --name mew \
  --restart unless-stopped \
  -p 127.0.0.1:5000:5000 \
  -v mew_data:/data \
  -v "$PWD:/workspace" \
  ghcr.io/s-saens/mew:latest
```

新規の `/data` ボリュームでは、初回オーナーセットアップリンクをログから取得します。

```bash
docker logs mew
```

<a id="3-rootless-podman"></a>

## 3. ルートレス Podman

このイメージはルートレス Podman と `podman compose` でも動作します。ホストのフォルダーを `/workspace` にバインドマウントする場合は、Mew 内で作成したファイルがホストユーザーと一致するよう `--userns=keep-id` を指定してください。

```bash
podman run -d \
  --name mew \
  --userns=keep-id \
  -p 127.0.0.1:5000:5000 \
  -v mew_data:/data:Z \
  -v "$PWD:/workspace:Z" \
  ghcr.io/s-saens/mew:latest
```

SELinux が enforcing でないホストでは、`:Z` を省いてください。

<a id="4-storage-layout-and-permissions"></a>

## 4. ストレージ構成と権限

変更される状態はすべて、次の 2 つのコンテナーボリュームに保存されます。

- **`/data`**（`MEW_DATA_DIR`）: オーナーアカウント、ログインセッション、ゲストパスルール、Mewlink デバイス登録、コンテナーの `HOME`（`/data/home`）、XDG の設定・状態・キャッシュ、ユーザーがインストールしたスタンドアロンエージェント CLI。**メジャーアップグレードの前には `/data` をバックアップしてください**。
- **`/workspace`**（`MEW_WORKSPACE`）: プロジェクトのディレクトリとファイル。Mew とターミナルに公開してよいディレクトリだけをマウントしてください。

名前付きボリュームではなくホストディレクトリを `/data` にバインドマウントする場合は、コンテナーの UID（既定では `1000:1000`）から書き込める権限にしてください。

```bash
mkdir -p ./data ./workspace
chown -R 1000:1000 ./data
```

あるいは、`--user "$(id -u):$(id -g)"`（Compose の場合は `MEW_UID` / `MEW_GID`）を指定して、コンテナーをホストの UID/GID で実行します。

<a id="5-updating-mew-in-a-container"></a>

## 5. コンテナー内の Mew を更新する

コンテナーはイミュータブルな OCI イメージの更新方式に従います（`MEW_INSTALL_CHANNEL=container`）。アプリ内の **メニュー → 更新** は最新の共通 `v<version>` GitHub リリースを確認し、`!` ポップオーバーに更新の有無とイメージ取得手順を表示します。`/data` 配下にインストールされたエージェント CLI はイメージを作り直しても維持され、個別に更新できます。

Docker Compose で更新する場合は次を実行します。

```bash
docker compose pull
docker compose up -d
```

単体 Docker で更新する場合は次を実行します。

```bash
docker pull ghcr.io/s-saens/mew:latest
docker rm -f mew
# Re-run your `docker run` command with the same `mew_data` and `/workspace` volumes
```

<a id="6-account-management-and-recovery"></a>

## 6. アカウント管理と復旧

稼働中のコンテナー内で、ホスト用のアカウント CLI を実行します。

```bash
# List the current installation owner
docker exec mew node /app/server/usersCli.js list

# Reset the owner password (prints a temporary password)
docker exec mew node /app/server/usersCli.js reset owner@example.com

# Recover a missing owner account
docker exec mew node /app/server/usersCli.js recover-owner
```

<a id="7-security-and-remote-access"></a>

## 7. セキュリティとリモートアクセス

- コンテナー内部では、Docker/Podman のポート転送が届くように Mew が `0.0.0.0:5000`（`MEW_BIND=0.0.0.0`）で待ち受けます。一方で、`compose.yaml` と `docker run` の例ではホスト側のバインドを `127.0.0.1:5000` のみに制限しています。
- インターネットに面したインターフェースでポート `5000` を `0.0.0.0` に直接公開しないでください。公開には **Mewlink**（**メニュー → Mewlink**）、**Tailscale Serve**、**Cloudflare Tunnel**、またはルートパス `/` で `Host`、`X-Forwarded-Proto: https`、WebSocket アップグレードを転送する HTTPS リバースプロキシを使用してください。
- リバースプロキシやバックアップの要件は、[セキュリティ運用基準](../operations/security.md)と[デプロイ運用手順書](../operations/deployment.md)を参照してください。

<a id="8-building-the-image-locally-from-source"></a>

## 8. ソースからイメージをローカルビルドする

GHCR のリリースを待たずにローカルのリポジトリチェックアウトからイメージをビルドするには、次を実行します。

```bash
docker build -t ghcr.io/s-saens/mew:local .
MEW_IMAGE_TAG=local docker compose up -d
```
