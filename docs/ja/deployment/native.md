---
updated: "2026-12-01"
title: "ネイティブサーバーデプロイ"
description: "s-saens/mew のソースからのサーバーインストール、旧クローンのリモート URL 変更、公開前の CLI 実行経路、専用 OS ユーザー・HTTPS・systemd 運用、ハンバーガーメニューからの Mewlink 登録とローカル認証 P2P アクセスを解説します。保持される更新ターミナル、管理対象エージェントの更新経路、バックアップ、node-pty ネイティブモジュール欠落時の復旧、サブパスおよびアプリコンテナー運用の制約に加え、管理対象ブラウザー依存関係の準備、エージェント必須のビルド検証、ユーザー主体のサーバーライフサイクル操作も扱います。"
상위파일:
  - "../../../.mew/docs/_docs.md"
  - "_deployment.md"
---
[インストールと実行](../guides/getting-started.md)

ビルド済み CLI の実行経路と初回公開については、[CLI 配布契約](../../../.mew/docs/development/cli-distribution.md)および[リリース手順](../../../.mew/docs/operations/cli-release.md)に従ってください。以下の手順は、既存のクローンベースでのインストールとサーバー運用を対象としています。ビルド済み CLI はアプリキャッシュから動作するため、このドキュメントの `./mew update` や systemd ユニットをそのまま使わないでください。

<a id="deployment-paths-and-prerequisites"></a>

## デプロイ経路と前提条件

Mew は **ネイティブインストール**（Linux、macOS、WSL 2、Windows）と **コンテナーデプロイ**（`ghcr.io/s-saens/mew` と [`compose.yaml`](../../../compose.yaml) を使う Docker・Podman）の両方に対応しています。コンテナーデプロイは[コンテナーデプロイ](container.md)を参照してください。個人のパソコンではビルド済みインストーラー（`install.sh` / `install.ps1`）または `./mew setup` で十分です。ネイティブ Linux サーバーでは、以下に示す専用 OS ユーザー、ローカルバインド、HTTPS プロキシ（またはトンネル）、プロセスマネージャーの構成を使用してください。

| 利用シーン | 推奨構成 |
| --- | --- |
| 自分のパソコンでの個人利用 | ビルド済みインストーラー（`install.sh` / `install.ps1`）またはネイティブの `./mew setup` |
| スマートフォンを含む自分の複数デバイスからの接続 | ネイティブまたはコンテナーインストール + Mewlink、Tailscale、または HTTPS トンネル |
| 信頼できる少人数チーム向けサーバー | [コンテナーデプロイ](container.md)（`compose.yaml`）またはネイティブの `127.0.0.1` + HTTPS リバースプロキシ + systemd |
| 不特定多数向けまたはマルチテナントサービス | 非対応（権限モデルとターミナル機能が適していません） |

このアプリは、**独立したホスト名のルートパス**（`/`）でのデプロイを前提としています。クライアントが `/api` と WebSocket のパスを絶対パスで参照するため、`/mew` のようなサブパス配下へのデプロイには対応していません。

> **コンテナーデプロイ**: 分離された PostgreSQL 16 を含む公式のマルチアーキテクチャ OCI デプロイ（`linux/amd64`、`linux/arm64`）は、[`Dockerfile`](../../../Dockerfile) と [`compose.yaml`](../../../compose.yaml) を用いて[コンテナーデプロイ](container.md)に記載しています。ネイティブ開発では、引き続き `npm run db:up` で `compose.yaml` の `postgres` サービスのみを起動できます。

<a id="server-deployment-native"></a>

## サーバーデプロイ（ネイティブ）

以下の例では、`mew` という非管理者の専用アカウントで Linux サーバーを運用します。アカウント名、パス、ドメインは環境に合わせて読み替えてください。`config.env` では `~` や `$HOME` ではなく、**絶対パス**を使用してください。設定ファイルはシェルスクリプトではないため、パスは展開されません。

<a id="1-prepare-the-server-and-file-paths"></a>

## 1. サーバーとファイルパスの準備

Node 24 を推奨します（最低要件は Node 22.18）。ローカルで `node-pty` をビルドし、tmux でターミナル機能を提供するため、`git`、C/C++ ビルドツール、`python3`、`tmux` が必要です。

```bash
# Debian/Ubuntu 예시 — root가 아닌 mew 사용자로 서비스를 운영한다.
sudo apt install git build-essential python3 tmux
sudo adduser --disabled-password --gecos "" mew   # 아직 없다면 한 번만

sudo -iu mew
git clone https://github.com/s-saens/mew.git ~/apps/mew
install -d -m 700 ~/workspace ~/.config/mew ~/.local/share/mew

cat > ~/.config/mew/config.env <<'EOF'
MEW_WORKSPACE=/home/mew/workspace
MEW_DATA_DIR=/home/mew/.local/share/mew
MEW_TEAM_PORT=5000
MEW_BIND=127.0.0.1
EOF
chmod 600 ~/.config/mew/config.env

cd ~/apps/mew
./mew setup
```

通常利用で Mew をインストールして起動する際、ホスト側の Chrome や仮想ディスプレイは不要です。UI テストを実行するコントリビューターは、[Chromium を別途準備](../../../.mew/docs/development/browser-dependencies.md)できます。

設定ファイルがすでにある場合、`setup` はワークスペースフォルダーとポートを再度尋ねません。`setup` は依存関係のインストールとアプリのビルドを行い、サーバーを起動します。

`MEW_WORKSPACE` には、mew が読み書きしてよいプロジェクトだけを置いてください。ホームディレクトリ全体、サーバー設定、他サービスのデータなど、mew ユーザーであってもアクセスさせてはならないパスは含めないでください。設定ファイルとデータフォルダーの所有者は、mew を実行する OS ユーザーにする必要があります。

Mewlink リモートアクセスを使う場合、ローカルオーナーが仮パスワードを変更したあと、**Mewlink → リモートアクセス** で A を一度登録します。`./mew setup` のリモートアクセス項目または `./mew remote-access account` がこの手順を案内します。中央サービスの HTTPS と OAuth 設定については、中央サービス運用（非公開 `mew-link/docs/operations/remote-central.md`）に従ってください。A の HTTP ポートはループバックに保ち、アウトバウンド WSS で中央サービスへ接続し、作業データは A とブラウザーの間で WebRTC により直接やり取りします。詳細は[実装契約](../../../.mew/docs/development/remote-access.md)を参照してください。訪問者は中央サービスへログインせずにデバイスアドレスを開き、ローカル mew のメールアドレスとパスワードでログインします。中央アカウントは登録と管理のみを担います。新しい認証フローを適用するには中央サービスの再デプロイとローカルインストールの更新が必要であり、実際の外部ネットワーク検証は別途実施します。

<a id="2-connect-an-https-proxy-or-tunnel"></a>

## 2. HTTPS プロキシまたはトンネルの接続

`MEW_BIND=127.0.0.1` を維持し、サービスポートを外部へ直接公開しないでください。手前に HTTPS を終端するリバースプロキシまたはトンネルを配置します。プロキシ設定では次のすべてを満たす必要があります。

- 公開ドメイン宛てのリクエストを `http://127.0.0.1:5000` に転送し、パスの追加や削除を行わないこと。
- 元の `Host` ヘッダーを保持し、HTTPS リクエストでは `X-Forwarded-Proto: https` を送信すること。ログイン Cookie に `Secure` 属性を付与し、CSRF の Origin 検証を正しく動作させるために必要です。
- すべてのパスで WebSocket アップグレードを通過させること。共同編集、プレゼンス、ターミナル、エージェント、データベース、プロジェクトアプリプレビューはいずれも WebSocket を使用します。
- プロキシ側で `index.html` や `/api` レスポンスを長期キャッシュしないこと。静的な `/assets` のキャッシュはアプリ側で管理します。

プロキシまたはトンネルを接続したら、実際のドメイン上で次の順序で確認します。

1. `https://<도메인>/api/auth/me` が JSON レスポンスを返すこと。
2. ブラウザーからログインすると、最初に仮パスワード変更画面が表示されること。
3. 別のブラウザーウィンドウで同じドキュメントを開き、共同編集の接続と自動保存が動作すること。
4. マネージャーまたはオーナーアカウントでターミナルを開けること。実際のシェルアクセスを付与するため、この確認はテスト用アカウントのみで行ってください。

開発サーバー `npm run dev`（4999）は HMR とソースマップを公開するため、トンネル、プロキシ、ファイアウォール経由で外部に公開しないでください。

<a id="3-keep-running-after-reboot-systemd"></a>

## 3. 再起動後も稼働を維持する（systemd）

`./mew start` はサーバーを独立した OS セッションで起動します。呼び出し元のターミナルを閉じてもサーバーは動き続け、コマンドボタンから `./mew restart` を実行したあとも同様です。ただし、この個人向け構成ではマシン再起動後に自動起動しません。サーバーではプロセスマネージャーを 1 つだけ使用してください。以下のように systemd を使う場合は、`./mew start|stop|restart|update` と混在させず、起動・停止・再起動は `systemctl` のみで行ってください。

まず `./mew setup` で起動したプロセスを停止し、実際のユーザー、パス、Node パスに合わせてユニットを作成します。Node の絶対パスは `command -v node` で確認してください。

```ini
# /etc/systemd/system/mew.service
[Unit]
Description=mew workspace editor
After=network.target

[Service]
Type=simple
User=mew
Group=mew
WorkingDirectory=/home/mew/apps/mew
Environment=HOME=/home/mew
Environment=PATH=/usr/local/bin:/usr/bin:/bin
UMask=0077
ExecStart=/usr/bin/node --max-semi-space-size=4 server/start.mjs
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
# As the mew user, stop the background process started by setup.
cd ~/apps/mew && ./mew stop
exit

# 관리자로 돌아와 unit 반영과 시작
sudo systemctl daemon-reload
sudo systemctl enable --now mew
sudo systemctl status mew
journalctl -u mew -f
```

`nvm` や `mise` などで Node やエージェント CLI をユーザー固有の場所にインストールしている場合は、その絶対パスも systemd の `PATH` に含めてください。systemd はログインシェルの初期化ファイルを読み込みません。

<br/>

<a id="4-updates-backups-and-failure-checks"></a>

## 4. 更新・バックアップ・障害確認

以前の `liiiiv-life/mew` リポジトリからインストールしていた場合は、GitHub Transfer 完了後にまず[リモート URL の変更](../../../.mew/docs/operations/repository-maintenance.md#transferring-github-ownership)を適用してください。Git インストールではクローンに設定された `origin/main` を確認します。インストーラー経由で導入した場合の更新は、[実行と更新](../guides/getting-started.md#running-and-updating)を参照してください。

`./mew start` で起動している個人インストールでは、ヘッダーメニューの **更新** から `origin/main` の新規コミットを確認して更新できます。新しいコミットがある場合、専用の tmux セッション内で `./mew update` を実行します。項目のターミナルアイコンから実行出力を確認でき、pull、依存関係インストール、ビルド、再起動がすべて成功したら **再読み込み** アイコンをクリックして新しい画面を読み込みます。`git pull --ff-only` を使うため、ローカルブランチが分岐している場合や作業ファイルと競合する場合は自動マージせずに失敗し、作業ツリーを保護します。依存関係のインストールやビルドに失敗した場合はサーバーを再起動せず、更新画面に失敗状態と開閉式の実行ログを残します。pull が成功して Git コミットが最新になっていても、失敗したジョブは **再試行** で手順全体をやり直せます。中断された tmux ジョブは失敗扱いとなり、起動待機では最大 30 秒の実行猶予を設けています。更新中にページを開き直しても進捗の監視を続けられます。tmux はログインシェルの初期化を行わずジョブコマンドを直接起動し、完了後も出力を確認できるようセッションを保持します。再起動中にブラウザーが切断された場合は、Mew へ再接続して同じセッションを開いてください。systemd などの外部スーパーバイザーで起動されたサーバーはこのボタンでは再起動されず、手動更新が必要である旨が画面に表示されます。セッション動作の詳細仕様は[アプリ更新と運用エントリー](../../../.mew/docs/features/appearance-accounts-operations/application-updates-and-operations.md)に従います。

デプロイ前には、必ず現在のコミットとデータのバックアップ先を記録してください。以下の状態はアプリのクローンを削除しても残りますが、これらを失うとアカウント、セッション、ゲストルール、UI 台帳が消えてしまいます。

| 対象 | 既定の場所 | バックアップする理由 |
| --- | --- | --- |
| 設定と外部サービス認証情報 | `~/.config/mew/config.env` | ワークスペース、ポート、DB 接続などの設定を復元するため |
| mew アプリデータ | `~/.local/share/mew/` または `MEW_DATA_DIR` | アカウント、セッション、ゲストルールなどのサーバーデータ |
| 作業ファイル | `MEW_WORKSPACE` | mew で編集する実ファイル（Git だけで十分かは別途判断してください） |
| `/db` データ | `DATABASE_URL` が指す Postgres | アプリデータフォルダーには含まれません |

設定ファイルとアプリデータにはシークレットやパスワードハッシュが含まれるため、暗号化バックアップのみに含め、Git や共有フォルダーにはコピーしないでください。アカウント、セッション、ゲストルールは削除して再生成できるキャッシュではないため、確実に保護してください。

systemd 運用では以下の手順で更新します。ビルドは `dist/` を直接書き換えるため、接続中ユーザーがいるサーバーでは短時間の更新メンテナンスを案内し、手順を一気に完了させてください。

```bash
# mew 사용자에서 빌드한다.
sudo -iu mew
cd ~/apps/mew
git status                 # 작업 트리가 깨끗한지 먼저 확인
git pull --ff-only
npm ci --no-audit --no-fund
npm test                   # 권장: 새 버전 검증
npm run build
exit

# 관리자로 돌아와 새 빌드를 재시작한다.
sudo systemctl restart mew
sudo systemctl status mew
```

問題が起きたら、まず `journalctl -u mew -n 100 --no-pager` でサーバーログを確認してください。`./mew` で起動した個人インストールでは `./mew status` と `./mew logs` を使います。ロールバックする場合は、アプリクローンを直近の正常なコミットへ戻し、同じ手順で依存関係インストール・ビルド・再起動を行ってください。ワークスペースや `MEW_DATA_DIR` の削除・上書きでロールバックしないでください。

<a id="missing-node-pty-native-module"></a>

### node-pty ネイティブモジュールの欠落

サーバーログに `✓ built` のあとで `Failed to load native module: pty.node` が記録された場合、ブラウザー向けビルドは完了していますが、サーバー側のネイティブ依存モジュールが不足しています。サーバーを動かしているのと同じ Node バージョンと OS ユーザーで、アプリクローン内で以下の復旧と確認を実行してください。Linux では C/C++ ビルドツールと `python3` が必要であり、インストールスクリプトをスキップする設定で依存関係を入れないようにしてください。

```bash
npm rebuild node-pty --foreground-scripts
node -e 'require("node-pty"); console.log("node-pty loaded")'
```

このコマンドは依存関係のみを修復し、`dist/` やサーバーの稼働状態は変更しません。モジュールの読み込みを確認したら、個人インストールなら `./mew start`、systemd 運用ならサービスの起動コマンドをユーザーが実行してください。ブラウザー向けビルドがすでに成功している場合、この修復のために再ビルドする必要はありません。

<a id="app-update-api"></a>

## アプリ更新 API

| ルート | ロール | 機能 |
| --- | --- | --- |
| `GET /api/mew-update/status` | manager·owner | 稼働中アプリの更新状態を取得します。Git インストールではコミットハッシュ、先行/遅延コミット数、ソースジョブ状態を返します。バージョン管理されたインストールではインストールチャネル、バージョン、利用可能な場合はインストーラー案内を返します。`?refresh=1` でリモートメタデータを再取得します。 |
| `POST /api/mew-actions/update/run` | manager·owner | 組み込みの `./mew start` ランチャーを使うサーバーに限り、保持される tmux セッション内で固定の更新コマンドを実行します。 |

<a id="unified-updates-for-installed-dependencies-and-agents"></a>

### インストール済み依存関係とエージェントの統合更新

- マネージャーまたはオーナーがアプリを開くと、インストール済み項目の現在バージョンと最新バージョンを照会します。更新がある場合は Mewcat が件数と代表的な項目を知らせ、**更新を表示** で統合画面を開けます。画面上の **再確認** でリモートバージョンの再照会を行えます。同一サーバー上での同時照会は 1 つにまとめられます。
- 一覧には、インストール済みの Mew コミットまたはリリースバージョン、インストール済みのスタンドアロンエージェント CLI、Mew 関連のシステムツールが含まれます。アプリの npm 依存関係（開発用・任意・推移的依存を含む）、同梱の ACP アダプター、内部 `@mew/*` パッケージ、未インストールの項目は、個別の最新バージョン確認・通知・更新の対象外です。
- 最新バージョンは次のように取得します。npm は公式レジストリの `latest` タグ、Hermes は PyPI、Cursor は公式インストールスクリプト内のバージョン、Antigravity は公式 ACP Registry、Prime は公式インストールスクリプトが使う配布リポジトリの安定チャネル、Rust は安定チャネル、uv は公式 GitHub リリースから取得します。Prime は公式アップデーターと同様に `PRIME_AGENT_DOWNLOAD_BASE_URL`、`PRIME_AGENT_RELEASE_CHANNEL`、`PRIME_AGENT_VERSION` の設定に従います。Node は最新の LTS バージョンを表示します。apt ツールはホスト上の現在のパッケージ一覧を使ってインストール済みバージョンと候補を比較し、パッケージ一覧自体の更新は行いません。
- 各項目には現在バージョン、最新バージョン、**更新** ボタンが表示されます。`terminal` 権限がありセッションが作成されている場合、横のターミナルアイコンからコマンドボタンと同じポップアップで出力を確認できます。ポップアップを閉じてもジョブとセッションは保持されます。実行できるのは、インストール方法と自動更新コマンドが確認済みの項目のみです。外部マネージャー管理の Node、管理者権限が必要な apt、npm 以外で入れた Codex CLI、バージョン固定の Antigravity ACP など、自動更新できない項目は理由を表示します。照会失敗やバージョン不明の項目は最新扱いになりません。
- ランタイムピッカーも個別更新に同じセッションを使用します。Mew 管理の npm ランタイムはインストール時のプレフィックス内で更新します。OpenClaw はインストールプレフィックスを保ったまま npm と互換性のある Node を選択します。標準的な Unix 環境の Cursor インストールは公式 Cursor インストーラー経由で更新し、既存の外部 Cursor インストールは CLI アップデーターを使用します。Hermes は実行ファイルを uv が管理している場合のみ uv を使用します。
- Mew の更新では、そのコミットの `package-lock.json` に記載されたアプリ依存セットを `npm ci --no-audit --no-fund` でインストールします。画面と API はアプリ依存関係を個別または一括で最新版へ更新せず、旧 `npm:*` ID を使ったリクエストも拒否します。スタンドアロン CLI の更新はアプリのマニフェストやロックファイルを変更しませんが、Mew 連携との互換性は保証されません。アプリ依存関係を更新する場合は、開発者が別のワークスペースで関連パッケージをまとめて変更し、型チェック・テスト・ビルドで検証したうえでコードとロックファイルを一緒に取り込んでください。[実行ルール](../../../.mew/docs/development/getting-started.md)により、エージェントは実装変更後のビルドが必須であり、デプロイおよびサーバーのライフサイクル操作は禁止されています。
- スタンドアロンエージェントは **個別更新** のみ許可されます。一括選択の対象外であり、エージェントを含む複数項目リクエストは API でも拒否されます。選択したインストールを使用中のプロセスがある場合は、ラベルと PID を確認してください。そのまま稼働を続けるならキャンセルし、停止して更新を続行するなら赤いチェックマークを選びます。新たなプロセスが現れた場合は更新された一覧を確認してください。Mew は実行直前にも再確認しますが、その確認後に外部 CLI が起動する可能性は残ります。詳細は[エージェントプロセス確認契約](../../../.mew/docs/features/appearance-accounts-operations/application-updates-and-operations.md#agent-process-review)を参照してください。
- **すべて更新** は、実行可能なシステムツールの更新のみを 1 つの tmux セッションで順次処理し、各行から同じセッションを開けます。途中で 1 つ失敗しても残りの項目を続行し、各項目の待機中・実行中・完了・失敗の状態とエラーを記録します。ウィンドウを閉じても処理は続きます。キュー、項目別の結果、セッションリンクは `dependency-update-job.json` に保存され、別ワーカーが実行するため、Mew サーバーが停止・再起動しても状態を復元できます。ワーカーが消失した場合、残っていた待機中および実行中の項目は失敗として記録されます。個別更新では項目ごとにセッションを作成し、同じ対象への次回実行時に前回の完了済みセッションを置き換えます。
- 一括選択に Mew が含まれる場合、すべての依存関係更新が成功したあとに既存の Mew 更新フローが最後に実行されます。いずれかの項目が失敗すると、Mew の再起動は延期されます。Mew は従来の main ブランチ制約およびプロセスマネージャー制約を維持し、Git 競合を自動マージしません。アプリページ全体を閉じてもサーバー側の依存関係ジョブは続行しますが、クライアントが予約していた後続の Mew 実行はキャンセルされます。
- API は登録済みの項目 ID で更新対象を選び、インストール済み項目とバージョンを再確認します。エージェントプロセス確認では、その更新に対するサーバー側の検出結果に承認を紐づけます。同一サーバー上で実行できる統合更新ジョブは 1 つだけであり、Mew のビルド・再起動・更新ジョブとは同時に開始できません。

| ルート | ロール | 機能 |
| --- | --- | --- |
| `GET /api/updates/status` | manager·owner | インストール済み項目、バージョン、実行可否、最新ジョブ状態を返します。`?refresh=1` でリモートソースを再照会します。 |
| `POST /api/updates/run` | manager·owner | `{ ids: string[] }` を送信します。個別のエージェント更新では `code: "runtime_processes_running"`、プロセス一覧、確認トークンを含む HTTP 409 を返す場合があります。ユーザーが承認したあと、同じ ID とトークンを `processConfirmation` に含めて再送信します。開始されたジョブはその状態を返します。 |

<a id="runtime-for-updates-launched-from-the-ui"></a>

### UI から起動する更新のランタイム

UI から起動した更新は、稼働中サーバーの Node 絶対パスを使用します。ジョブスクリプトは Bash で実行され、依存関係インストール・ビルド用の PATH とサーバー再起動（`MEW_NODE`）は同じ Node に固定されます。これにより、tmux 環境で異なる Node バージョンが使われたり、`mew` に実行ビットがなかったりすることによる起動失敗を防ぎます。失敗理由、ステージ、再試行状態は更新画面に残り、従来の main ブランチおよびプロセスマネージャーの境界も維持されます。
