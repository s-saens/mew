---
title: "サーバー環境変数と CLI 設定"
description: "ホスト設定ファイルの優先順位、環境変数、任意のワークロードプロファイリング、検索の並列先読み試行、任意の History 解析やローカル共有 MCP リレー選択、データ保存先、正規・旧来の Mewlink オリジン、OAuth、事前ビルド CLI オプションを説明します。モジュール初期化の仕様は開発ドキュメントで管理します。"
updated: "2027-01-01"
상위파일: "MOC.md"
---

# サーバー環境変数と CLI 設定

ホスト管理者として設定ファイルや起動オプションを変更する際に参照してください。[インストールと起動](../guides/getting-started.md)、[表示・通知・ショートカット](appearance.md)、[アカウントと権限管理](accounts.md)については、それぞれのガイドを参照してください。

<a id="server-settings"></a>
## サーバー設定

サーバー設定ファイルの場所は、Linux と macOS では `~/.config/mew/config.env`（`XDG_CONFIG_HOME` を反映）、ネイティブ Windows では `%LOCALAPPDATA%\mew\config\config.env` です。ソースインストール環境では、続けてリポジトリ内の `.env` も読み込みます。`server/config.ts` が `process.loadEnvFile()` で読み込むため、設定値の優先順位は **明示的なプロセス環境変数 → config.env → リポジトリの .env** となります。`.env` は未設定の項目のみ補完し、すでに設定済みの値は上書きしません。

| 変数 | 既定値 | 用途 |
| --- | --- | --- |
| `MEW_DESKTOP_ICE_SERVERS` | 組み込み STUN サーバー | ブラウザーへの直接映像配信でアドレス探索に使う STUN の JSON 配列です。`[]` を指定すると外部照会を無効化します。 |
| `MEW_DESKTOP_AUTO_NAT` | `1` | ブラウザーへの直接映像接続で一時的な自動 NAT マッピングを有効にします。無効にする場合は `0` を指定します。 |
| `MEW_WORKSPACE` | アプリフォルダーの親ディレクトリ | プロジェクトを格納するフォルダーです。アプリのインストール先とは別に指定できます。 |
| `MEW_GITHUB_CLIENT_ID` | 組み込みの Mew OAuth アプリ | 独自の GitHub OAuth アプリの Client ID に差し替えるための任意設定です。未設定、空文字、または空白のみの場合は既定のアプリが使われます。 |
| `MEW_DATA_DIR` | Linux/macOS: `~/.local/share/mew`（`XDG_DATA_HOME` を反映）、Windows: `%LOCALAPPDATA%\mew\data`。旧インストールの `<アプリ>/.data` が存在する場合はそちらを優先 | アカウント、セッション、機能・ファイル権限、アイコンの保存先です。 |
| `MEW_SEARCH_PARALLEL_READS` | オフ | ストリーミング本文検索がスキャンへフォールバックした際に、[上限付き先読み](../../../.mew/docs/features/projects-files-search/filename-content-search-and-replacement.md#bounded-read-trials)を試行する場合は `1` を指定します。順次読み込みにする場合は `0` を指定します。 |
| `MEW_SEARCH_PARALLEL_INDEX` | オフ | 検索インデックス項目を最大 4 件まで並列準備する場合は `1`、順次準備する場合は `0` を指定します。SQLite への書き込みは順次処理のまま維持されます。 |
| `MEW_SHARED_MCP_RUST` | 自動 | 現行のブリッジバンドルと互換バイナリを備えた Linux x64 環境では、新しいローカル共有 MCP バインディングで [Rust リレー](../../../.mew/docs/development/shared-mcp.md#local-rust-relay-trial)を優先使用します。Node を使う場合は `0`、他の Linux 構成で Rust を指定する場合は `1` を設定します。既存のバインディングとリモート接続は現在のトランスポートを維持します。 |
| `MEW_HISTORY_INDEX` | `node` | Linux 環境で変更済みの Codex・Claude History ファイルに対して[任意の JSONL パーサー](../../../.mew/docs/development/agent-sessions.md#history-search)を試行する場合に `rust` を指定します。 |
| `MEW_WORKLOAD_PROFILE` | オフ | プロセス起動時に `1` を指定すると、[検索](../../../.mew/docs/features/projects-files-search/filename-content-search-and-replacement.md#performance-instrumentation)と [History](../../../.mew/docs/development/agent-sessions.md#history-search) の件数・処理時間を計測します。集計値に変化があった場合、1 分ごとおよび正常終了時に累積の `mew.workload` JSON を標準出力へ書き出します。パス、アカウント、クエリ、プロンプト、ファイル内容は記録されません。 |
| `MEW_AGENT_MEMORY_SCOPE` | `auto` | インストール済みの systemd スライスを通じて ACP および CLI タスクのメモリー上限を適用します。`required` は未インストール時に実行を拒否し、`off` は OS レベルの上限のみ無効にします。[インストールとメモリー保護](../operations/agent-memory.md) |
| `MEW_REMOTE_ORIGIN` | `https://link.mew.run` | 新規リモート登録に使う中央 HTTPS オリジンです。登録後は保存済みのオリジンが使われます。既存の `mew.run` や `mew.saens.kr` での登録は、中央サービスが許可済みの旧オリジンに対応しているため維持されます。別のサービスへ切り替えるには、登録解除してから再登録してください。中央サービスの運用（非公開の `mew-link/docs/operations/remote-central.md`） |
| `MEW_TEAM_PORT` | 5000 | サーバーポート |
| `MEW_PREVIEW_ORIGIN` | 未設定 | `https://p{port}.example.com` 形式の[アプリのポートごとのアドレス](../guides/browser.md#give-each-app-its-own-address)です。Mew に届くワイルドカード DNS が必要です。未設定の場合、アプリは分離されたフレームで開きます。 |
| `MEW_BIND` | `127.0.0.1` | サーバーが待ち受けるアドレスです。公開時の既定値はループバックです。LAN からの直接アクセスが不可欠な場合のみ公開アドレスを指定してください。サーバー運用時は HTTPS プロキシまたはトンネルの背後に `127.0.0.1` で配置してください。 |
| `MEW_COLLAB_RUST` | 未設定（= JS Yjs） | `1` を指定すると、共同編集ルームの状態管理に Rust（yrs）を使います。事前に `npm run build:native` を実行してください（[共同編集ルーム](../../../.mew/docs/development/collaboration.md)）。 |
| `DATABASE_URL` | 未設定 | `/db` 用の Postgres 接続先です。未設定または到達不能な場合、`/db` API のみが 503 を返します。 |

すべて任意設定であり、未設定のままでもアプリは起動します。現在の値がどこから読み込まれているかは、`./mew status` で確認できます。

中央の mewlink はローカル側とは別の Cloudflare Worker として動作し、独自の環境変数・シークレット・OAuth 認証情報を使用します。ローカルの GitHub Device Flow 設定は共有しません。中央サービス設定の詳細は、中央サービスの運用ドキュメント（非公開の `mew-link/docs/operations/remote-central.md`）を参照してください。

<a id="github-oauth-connection"></a>
## GitHub OAuth 連携

Mew のコードには公開用の Client ID が組み込まれているため、既定のインストールでは OAuth アプリの登録や環境変数の設定は不要です。各ユーザーが GitHub ログインを通じて自身のアカウントを認可します。トークンはインストールサーバー上でアカウントごとに保存され、アプリ所有者のアカウント権限を共有することはありません。

独自のアプリを使う場合は、GitHub の **Settings → Developer settings → OAuth Apps** でアプリを登録し、**Enable Device Flow** を有効にしてください。現在のデバイスコードフローではコールバックを使用しませんが、登録画面の URL 欄には実際のサービスアドレスを入力してください。リポジトリ外のサーバー設定に `MEW_GITHUB_CLIENT_ID=<発行されたID>` を設定し、サーバーを再起動すると既定のアプリから切り替わります。前後の空白は除去され、未設定・空文字・空白のみの場合は組み込みアプリが使われます。Client secret は不要です。既定の実装は `server/git-providers.ts` で管理されています。

アプリは `repo read:user` スコープを要求します。企業や組織のリポジトリでは、別途アプリの承認や SSO が必要になる場合があります。トークンの期限切れや認可の取り消しが発生した際は再ログインしてください。OS 上の既存ログインは代替として使われません。また、既定のアプリにも GitHub のアプリ単位の認証制限が適用されます。実際のアプリ承認状態および Device Flow が有効になっているかは、ユーザー側で確認してください。

利用手順は [GitHub ログイン](../guides/projects.md#github-login)を、鍵・暗号文のバックアップや保存境界は [Git 接続仕様](../../../.mew/docs/development/git-connections.md)を参照してください。

<a id="prebuilt-cli-settings"></a>
## 事前ビルド CLI の設定

[CLI 配布仕様](../../../.mew/docs/development/cli-distribution.md)では、既存の `config.env` ファイルや明示的な環境変数で指定されたデータ保存先を引き継ぎます。`--data-dir` や `--port` などの明示的なオプションが優先され、ワークスペースは現在のフォルダーまたは `--workspace` で指定したパスになります。既存のクローン内にある `.data/` を使う場合は、`--data-dir` で指定してください。ランチャーは内部で `MEW_DISTRIBUTION=release` を設定し、ソース更新、ビルド、再起動、および同梱 tmux の個別更新を無効化します。初回公開前は、npm コマンドによるインストール経路はまだ一般公開されていません。
