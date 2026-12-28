# Mew · My Easy Workspace

[English](README.md) · [한국어](README.ko.md) · **日本語** · [简体中文](README.zh-CN.md)

**自分のマシンで AI エージェントを動かし、どのブラウザーからでも作業を続けられます。**

コード、Markdown、AI エージェントをまとめて扱えるセルフホスト型開発ワークスペースです。デスクトップで作業を始め、ブラウザーを閉じたあとスマートフォンから差分を確認できます。ファイル、ターミナル、エージェントのセッションはすべてホスト上に残ります。

[はじめに](#get-started) · [Why Mew?](docs/ja/why-mew.md) · [画面ツアー](docs/ja/guides/overview.md) · [ユーザーガイド](docs/ja/guides/MOC.md) · [ドキュメント](docs/ja/README.md)

<a id="get-started"></a>

## はじめに

**Linux、macOS、Windows（WSL 2 またはネイティブ x64）、Android Termux、Docker / Podman** で動作します。ビルド済みインストーラーとコンテナーイメージは共通の `v<version>` GitHub リリースから提供されるため、事前に npm や Git を入れる必要はありません（[リリース状況](.mew/docs/operations/cli-release.md)）。

| 導入経路 | 環境 | コマンド / 案内 |
| --- | --- | --- |
| 1. curl | Linux、macOS、または WSL 2 Ubuntu | 下記の `install.sh` ワンライナー |
| 2. PowerShell | Windows 10 1809+ / 11（64 ビットネイティブ x64、Windows PowerShell 5.1 または PowerShell 7） | [PowerShell ワンライナー](docs/ja/guides/getting-started.md#install-with-powershell-windows-x64-preview) |
| 3. Termux | Android Termux | `curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh \| bash` |
| 4. コンテナー | Docker Engine、Compose、またはルートレス Podman（`amd64`・`arm64`） | [コンテナーデプロイ](docs/ja/deployment/container.md)（`ghcr.io/s-saens/mew:latest` / `compose.yaml`） |
| 5. ソース | [プラットフォーム前提条件](docs/ja/guides/getting-started.md#install-from-source)を満たすホスト | クローン後に `./mew setup` |

### ワンライナーインストール（Linux / macOS / WSL 2）

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

専用の Node ランタイムとランチャーをインストールし、ローカル Postgres（POSIX/WSL）を準備したうえで Mew をバックグラウンド起動します。ログイン時自動起動（systemd、launchd、WSL タスクスケジューラ、またはネイティブ Windows タスクスケジューラ）を登録し、ターミナルにワンタイムの**セキュリティトークン**（60分間有効）を表示します。`http://localhost:5000` を開いてトークンを入力し、ID（またはメール）とパスワードで管理者アカウントを作成するか **Mewlink** でログインし、任意で2段階認証を登録できます（[詳細](docs/ja/guides/getting-started.md#install-with-curl-after-the-first-release)）。セットアップ前なら `mew token` で再発行できます。起動後はブラウザーの **メニュー → 更新 → 更新** から更新でき、失敗時は自動でロールバックされます。

### Docker / Podman

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
```

新規の `/data` ボリュームでは、`docker logs mew` でワンタイムの**セキュリティトークン**とセットアップリンクを確認してください。期限切れ時は `docker exec mew node /app/server/usersCli.js token` で再発行できます。Compose + PostgreSQL 16 構成、Podman、非 root の UID/GID マッピング、イメージ更新は[コンテナーデプロイ](docs/ja/deployment/container.md)を参照してください。

### ソースからインストール

[Windows / WSL 2](docs/ja/guides/getting-started.md#windows-wsl-2)、[macOS](docs/ja/guides/getting-started.md#macos)、[Linux](docs/ja/guides/getting-started.md#linux)の前提条件を整えてから次を実行します。

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

依存パッケージのインストールと対話設定のあと、Mew をビルド・起動してワンタイムの**セキュリティトークン**を表示します（`./mew token` で再発行可能）。`http://localhost:5000` でトークンを入力して管理者アカウント（ID/メールまたは **Mewlink**）を作成し、任意で2段階認証を設定したあと、ヘッダーのプロジェクト切替から **プロジェクトを追加** を開いて作業フォルダーを選んでください（[はじめの一歩](docs/ja/guides/first-steps.md)）。

- **Windows ネイティブ（WSL なし）:** x64 PowerShell インストーラーは Node.js を同梱し、ユーザー `Path` に `mew` と `mew-ide` を追加します。バックグラウンドデーモンとログイン自動起動（`mew status`、`mew stop`、`mew disable-autostart`、`mew remove`、または `mew-ide ...`）、GUI からのワンクリック更新に対応しています（[PowerShell ガイド](docs/ja/guides/getting-started.md#install-with-powershell-windows-x64-preview)）。
- **Windows EXE ウィザード（未公開）:** 単一ファイルの x64 ウィザードはソースに実装済みですが、初回の署名済み EXE 公開とクリーンな Windows 環境での受け入れ確認が保留中です（[リリース状況](.mew/docs/operations/cli-release.md#windows-installation-wizard)）。

![Aurora テーマの Mew 画面: Atlas Web プロジェクトエクスプローラー、ローンチ計画、AI エージェント会話](docs/assets/screenshots/desktop.png)

## なぜ Mew なのか

- **書いている場所でそのまま作業** — ノートやソースコード内で `/ai` と入力してスペースを押すと、カーソル位置の内容をエージェントが編集します。変更内容は Git で確認できます。
- **複数プロジェクトを並べて把握** — API、Web アプリ、ドキュメントを並べて開き、それぞれのファイルとエージェント会話を管理できます。
- **離席中も作業を継続** — ブラウザーを閉じてもホスト上でエージェントが動き続けます。利用上限のリセット時刻が通知された場合は、後続の実行を自動で予約できます。
- **ホストを自由に選択** — 自宅 PC、サーバー、Android スマートフォン（Termux）で動かせます。デスクトップクライアントを入れずに[別デバイスのブラウザーから接続](#open-it-from-another-device)できます。
- **プラグイン構成が不要** — エディター、ターミナル、Git ツール、エージェントパネルを標準搭載しています。使いたい[エージェントランタイム](docs/ja/configuration/agent-runtimes.md)を接続するだけで始められます。

[Mew の特徴を詳しく見る](docs/ja/why-mew.md)

## 主な機能

- **ドキュメントとコード編集** — Markdown のプレビュー表示とソース表示を切り替えながら、チェックリスト、表、リンク、ドキュメントプロパティを編集できます。分割画面でコードとノートを並べて扱え、内容はローカルファイルに自動保存されます。（[エディター](docs/ja/guides/editor.md) · [プロジェクトとファイル検索](docs/ja/guides/projects.md)）
- **ターミナル・エージェント・ウォーム worktree スロット** — セッショングリッドからプロジェクト用ターミナルや保存済みの AI 会話を開けます。ファイル添付、MCP ツール、韓国語・英語・日本語・簡体字中国語向けドキュメントスキルと共通コミットスキル（**スキル管理 → Mew**）に加え、任意選択または `main` 稼働中に自動推奨される分離作業（エージェントの完了後に `main` へ自動マージ）を備えています。（[ターミナルとエージェント](docs/ja/guides/terminal-agents.md) · [ランタイム設定](docs/ja/configuration/agent-runtimes.md) · [スキルと MCP](docs/ja/configuration/agent-harness.md) · [worktree プールベンチマーク](.mew/docs/work/adaptive-warm-worktree-pool.md)）
- **Git レビュー** — ワークスペース内で変更ファイル、差分、コミット履歴を確認できます。自動保存と Git コミットが分かれているため、記録するタイミングを自分で選べます。（[Git ワークフロー](docs/ja/guides/projects.md#git-operations-panel)）
- **マルチプロジェクトモード** — **レイアウト → マルチプロジェクトモード**に切り替えると、独立した最大 8 つのプロジェクトパネル（それぞれのファイル、ツール、作業ディレクトリ、会話）を 1 画面に配置できます。（[マルチプロジェクト操作](docs/ja/guides/projects.md#desktop-workspace-modes)）
- **モバイル利用と共有** — サーバーごとにオーナー 1 名の構成です。ログイン済みの別デバイスから下部ドックで作業を続けられるほか、ドキュメントへのコメントや読み取り専用のファイル・フォルダーリンクの共有ができます。（[コラボレーションと共有](docs/ja/guides/collaboration.md) · [モバイル操作](docs/ja/guides/editor.md#mobile-and-fullscreen)）
- **標準搭載の拡張機能** — [PDF 注釈](docs/ja/guides/editor.md#reading-and-annotating-pdfs)、[プロジェクトアプリタブ](docs/ja/guides/browser.md)、[Postgres テーブル](docs/ja/guides/database.md)（ビルド済みインストーラーはローカル Postgres を自動準備、ソースインストール時は独自接続を設定可能）、[コマンドボタンとスケジュール実行](docs/ja/guides/commands.md)。

![3 つのプロジェクトの 11 セッションのうち、Orbit API のインデックス移行が承認を待っている画面](docs/assets/screenshots/orchestration.png)

**マルチエージェントのオーケストレーション** — 複数のエージェントに作業を分担させ、確認が必要なセッションをプロジェクトごとに把握できます。

![マルチプロジェクトモードで 4 列 2 行に配置された 8 つのプロジェクトと、それぞれの英語エージェント会話](docs/assets/screenshots/multi-project.png)

*マルチプロジェクトモード: Atlas Web、Orbit API、Studio UI、Beacon Docs、Pulse Analytics、Horizon Mobile、Nimbus Infra、Meadow Notes がそれぞれ独立したエージェント会話を表示しています。*

<p>
  <img src="docs/assets/screenshots/mobile.png" alt="Atlas Web ローンチ計画と下部ドックを表示したモバイル版 Mew" width="280">
  <img src="docs/assets/screenshots/mobile-agent.png" alt="Atlas Web ローンチチェックリストについてのエージェント会話を表示したモバイル版 Mew" width="280">
</p>

*モバイルビューポートでの画面キャプチャ: 下部ドックから計画ドキュメントとエージェント会話を切り替えられます。（[キャプチャ詳細](docs/ja/guides/overview.md#capture-details)）*

<a id="open-it-from-another-device"></a>

## 別のデバイスから開く

[Mewlink](https://link.mew.run) を使うと、独自ドメインやルーターのポート開放なしでデバイス登録と接続設定を行えます。ワークスペースのデータはホストとブラウザーの間で直接やり取りされます。

初回管理者作成の直後に **エージェント設定**（**メニュー → エージェント設定**）が開き、続いてリモートアクセス選択ポップアップ（**Mewlink**、**Tailscale**、**Cloudflare Tunnel**。後から **メニュー → Mewlink** で再表示可能）が表示されます。ローカル環境のみで使う場合、外部サービスのアカウントは不要です。

1. ホスト上でオーナーとしてログインし、**メニュー → Mewlink → デバイスを登録**を開きます。
2. 登録リンクを開いて Mewlink にログインし、ユーザー名とデバイス名を設定します。
3. 別デバイスで表示されたデバイスアドレス（例: `https://link.mew.run/you/laptop`）を開き、ホストの**ローカル mew メールアドレスとパスワード**でログインします（接続側デバイスには Mewlink アカウントは不要です）。

- 登録済みデバイスは `https://link.mew.run/you` でアカウント所有者本人のみが確認できます。
- 利用条件: ホストがスリープせずオンラインの状態で mew を実行している必要があります。直接接続を遮断するネットワークではアクセスできない場合があります。Mewlink のデバイス登録とローカル mew のログインは別系統です。

[リモートアクセスと代替手段](docs/ja/guides/getting-started.md#remote-access)

## ドキュメント

| トピック | 入口 |
| --- | --- |
| Mew の特徴と活用シーン | [Why Mew?](docs/ja/why-mew.md) |
| インストールと初回セットアップ | [インストール](docs/ja/guides/getting-started.md) · [はじめの一歩](docs/ja/guides/first-steps.md) |
| 日常的な機能と操作 | [ユーザーガイド](docs/ja/guides/MOC.md) |
| アカウント、外観、検索、エージェント、スキル、MCP | [設定](docs/ja/configuration/MOC.md) |
| サーバー導入、HTTPS、更新、復旧 | [デプロイ](docs/ja/deployment/_deployment.md) · [運用](docs/ja/operations/MOC.md) |
| 開発環境の構築とコントリビューション | [開発セットアップ](docs/ja/development/getting-started.md) · [コントリビューション](docs/ja/development/contributing.md) |

## セキュリティ

- **認証** — ソルト付きハッシュによるパスワード保存、ログイン試行のレート制限、パスワード変更時の既存セッション自動失効。
- **認可** — サーバー側でファイルと機能の権限を強制し、権限変更時はアクティブな接続を再検証します。
- **通信と分離** — 状態を変更するリクエストと WebSocket で Origin を検証し、生ファイル表示にはサンドボックスまたは別 Origin を用います。
- **アカウントデータ** — ワークスペースファイル API からサーバーアカウントデータへのアクセスを遮断します。保存された GitHub トークンは暗号化され、アカウント削除時に削除されます。

ターミナルとエージェントはサーバー OS ユーザーの権限で動作します。オーナー認証情報は厳重に管理してください。（[セキュリティ](docs/ja/operations/security.md) · [既存環境のアップグレード](docs/ja/configuration/accounts.md#upgrading-an-existing-installation)）

## 開発

Mew は独立したプロジェクトです。コード変更前に[開発セットアップ](docs/ja/development/getting-started.md)と[コントリビューション要件](docs/ja/development/contributing.md)を確認してください。内部仕様、エージェント手順、意思決定記録は [AGENTS.md](AGENTS.md)、[プロジェクトナレッジ](.mew/docs/AGENT.md)、[開発契約](.mew/docs/development/MOC.md)、[ドキュメント規約](.mew/docs/README.md)、[意思決定記録](.mew/docs/decisions/_decisions.md)にあります。

```bash
npm ci
npm run dev     # プライベート開発 UI（ポート 4999）
npx tsc -b      # 型チェック
npm test
npm run lint
npm run check:docs
```

サーバーは `dist/` を直接配信するため、ビルドを行うと稼働中インスタンスの UI アセットが即座に更新されます。コーディングエージェントは[リポジトリ実行ルール](.mew/docs/development/getting-started.md#execution-and-verification)と[メッセージごとのビルド・デプロイルール](docs/ja/guides/project-setup.md#build-verification)に従います。サーバーの起動・停止・再起動やランチャー実行には別途明示的な指示が必要です。

<a id="license"></a>

## ライセンス

[Mew Source Available License 1.0](LICENSE) — 商用制限付きのソース公開（Source-available）ライセンスです。

- **許可** — 有償業務や非公開の改変を含む、個人利用および社内業務利用が許可されます。自身のドキュメント、コード、成果物の権利は利用者に帰属します。
- **制限** — Mew や改変版の販売、有償ホスティングまたは SaaS としての提供には、別途商用ライセンスが必要です（名称変更やバンドルを行っても制限は解除されません）。
- **権利帰属と既存権利** — プロジェクト所有者は自身が所有またはライセンス権限を持つコードの商用権を保持します。サードパーティライセンスおよび過去の MIT リリースで付与済みの権利は引き続き有効です。

[ライセンス決定記録](.mew/docs/decisions/0053-source-available-license.md) · [コントリビューション要件](docs/ja/development/contributing.md)
