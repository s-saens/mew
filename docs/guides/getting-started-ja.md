---
title: "mew をはじめる"
updated: "2026-12-01"
description: "WSL/Linux/macOS 向け curl インストーラー、ネイティブ Windows PowerShell インストーラー、Termux インストーラー、ソースセットアップ、GUI からの自動更新を説明します。プラットフォーム別の前提条件、データ保持、初期設定、リモートアクセス、Mewlink の 2 要素認証ログインも含みます。"
---

# mew をはじめる

[English](getting-started-en.md) · [한국어](../ko/guides/getting-started.md) · **日本語** · [简体中文](../zh-CN/guides/getting-started.md)

mew は、PC やサーバー上のフォルダーをブラウザーで開いて作業できるワークスペースです。Markdown やコードの編集、ターミナルや AI エージェントの実行、Git の変更確認、ドキュメントの共同作業を行えます。スマートフォンからも利用できます。

[基本的な使い方](#first-steps) · [リモートアクセス](#remote-access) · [実行と更新](#running-and-updating) · [ドキュメント](#documentation)

<a id="run-with-one-command-after-the-first-release"></a>
<a id="quick-start"></a>

## クイックスタート

次のいずれかの導入経路を選んでください。

| 導入経路 | 前提条件 | 次の手順 |
| --- | --- | --- |
| 1. curl（Linux / macOS / WSL 2） | Bash、curl、既存の Linux / macOS / WSL 2 Ubuntu ターミナル | [シェルインストーラーを実行する](#install-with-curl-after-the-first-release) |
| 2. PowerShell（Windows ネイティブ x64） | Windows 10 1809 以降または Windows 11 の 64 ビット PowerShell | [PowerShell インストーラーを実行する](#install-with-powershell-windows-x64-preview) |
| 3. Termux（Android） | curl が使える Termux | [Termux インストーラーを実行する](#termux-on-android) |
| 4. Docker / Podman（Linux amd64・arm64） | Docker Engine、Docker Compose、またはルートレス Podman | [コンテナーで実行する](#run-with-docker-or-podman) |
| 5. ソース | Git と各プラットフォームのビルド前提条件 | [クローンしてセットアップを実行する](#install-from-source) |

**ビルド済みインストーラーとコンテナーイメージは同じ統合 `v<version>` GitHub Release から公開されているため、事前に npm や Git をインストールする必要はありません。** [リリース状況](../../.mew/docs/operations/cli-release.md)。

<a id="run-with-docker-or-podman"></a>

### Docker または Podman で実行する

[`compose.yaml`](../../compose.yaml) を使うと、分離された PostgreSQL 16 と一緒に Mew を起動できます。

```bash
curl -fsSLO https://raw.githubusercontent.com/s-saens/mew/main/compose.yaml
mkdir -p ./workspace
docker compose up -d
docker compose logs mew
```

PostgreSQL を使わずに単体で起動することもできます。

```bash
docker run -d --name mew -p 127.0.0.1:5000:5000 -v mew_data:/data -v "$PWD:/workspace" ghcr.io/s-saens/mew:latest
docker logs mew
```

新しい `/data` ボリュームでは、ログに出力された `#setup=` リンクを開いて管理者アカウントを作成します。コンテナーの更新は `docker compose pull && docker compose up -d` で行えます。Docker、Podman、ボリューム権限、セキュリティの詳細手順は[コンテナーデプロイ](../ja/deployment/container.md)にあります。

<a id="install-with-powershell-windows-x64-preview"></a>

### PowerShell でインストールする（Windows x64 プレビュー）

Windows 10 バージョン 1809 以降または Windows 11 で、プロジェクトフォルダーから 64 ビット PowerShell を開きます。インストーラーには専用の Node.js と単体動作する CLI ランチャーが含まれます。次を実行してください。

```powershell
& ([scriptblock]::Create((Invoke-RestMethod -UseBasicParsing 'https://github.com/s-saens/mew/releases/latest/download/install.ps1')))
```

インストーラーは Windows 標準の PowerShell 5.1 と PowerShell 7 の両方で動作します。v0.1.13 以前のインストーラーは Windows PowerShell 5.1 でインストール後に `Split-Path` の `AmbiguousParameterSet` エラーで停止していました。上記のコマンドを再実行するとセットアップが完了します。

スクリプトは必要な Windows アセットを含む最新の安定版 `v<version>` リリースを選び、`%LOCALAPPDATA%\mew-bootstrap` にインストールします。あわせて `mew.cmd` と `mew-ide.cmd` を作成し（無関係な既存の `mew.cmd` がある場合は上書きせず保持します）、`%LOCALAPPDATA%\mew-bootstrap` を Windows のユーザー `Path` と現在の PowerShell セッションに追加します（追加しない場合は `-NoModifyPath` または `MEW_NO_MODIFY_PATH=1` を指定）。その後、Mew をバックグラウンドで起動し、ユーザーごとの Windows ログインタスクを登録して、ブラウザーで Mew を開きます。アカウントと会話データの既定の保存先は `%LOCALAPPDATA%\mew\data` です。

バックグラウンド実行中のインスタンスは、PowerShell またはコマンドプロンプトから `mew`（または `mew-ide`）で操作します。

```powershell
mew                    # List available commands (also: mew-ide)
mew start              # Reopen or start Mew
mew status             # Check status and URL
mew stop               # Stop Mew while preserving data
mew disable-autostart  # Remove the Windows login task
mew remove             # Completely remove Mew (use --keep-data to keep accounts/config; alias: mew uninstall)
```

`Path` 登録を省略した場合は、`& "$env:LOCALAPPDATA\mew-bootstrap\mew.cmd"`（または `mew-ide.cmd`）を直接呼び出します。ターミナル管理下でフォアグラウンド実行する場合は `--foreground`、ログイン時登録を省く場合は `--no-autostart` を指定します。初回コマンドに `-InstallOnly` を付けると起動せずにランチャーと専用 Node.js だけをインストールでき、`-Version <version>` を付けると特定の公開リリースを固定できます。Windows ネイティブ版は WSL なしで直接動作しますが、ブラウザーのデスクトップストリーミングは引き続き Linux/WSL 専用機能であり、ドキュメントデータベースを使うには `DATABASE_URL` で既存の PostgreSQL 接続を指定する必要があります。[プレビュー範囲とリリース状況](../../.mew/docs/development/windows-native.md#execution-updates-and-scheduling)。

<a id="install-with-curl-after-the-first-release"></a>

### curl でインストールする（初回リリース以降）

既存の **WSL 2 Ubuntu ターミナル**、Linux ターミナル、または macOS のターミナルを開き、次を実行します。

```bash
curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install.sh | bash
```

スクリプトは公開済みの最新 GitHub リリース（`v<version>`、互換フォールバックとして旧 `mew-cli-v<version>`）を自動で解決し、チェックサム検証済みの専用 Node ランタイムと対応する単体 Mew ランチャーをユーザーディレクトリにダウンロードして Mew を起動します。特定バージョンを固定するには `MEW_INSTALL_VERSION=<version>` を設定します。事前に npm のインストール、リポジトリのクローン、Mew のコンパイルを行う必要はありません。続いて既定設定の適用、管理対象 Postgres の準備、バックグラウンド起動、ブラウザーでの管理者作成、リモートアクセスポップアップまで自動で進みます。ブラウザーの準備では sudo や OS 側の認証を求められる場合があります。

WSL では、すでに開いているディストリビューションと Linux ユーザーが使われます。Mew が Windows ブラウザーを開き、ユーザーごとの Windows ログインタスクを登録できるよう、Windows 相互運用性が有効になっている必要があります。このタスクは Windows サインイン後に同じディストリビューションを起動するため、ユーザー systemd は不要です。スクリプトが別の WSL ディストリビューションを作成することはありません。プロジェクトは `~/mew-workspace` など Linux ファイルシステム内に置いてください。

ネイティブ Linux ではログイン時起動にユーザー systemd を、macOS ではユーザー LaunchAgent を使います。前述の Linux/macOS バージョンおよび CPU アーキテクチャが対象です。

操作用コマンドは `~/.local/bin/mew` と `~/.local/bin/mew-ide` に配置されます（無関係な既存の `mew` コマンドがある場合は警告を出して保持します）。`~/.local/bin` がまだ `PATH` に含まれていない場合、`MEW_NO_MODIFY_PATH=1` が設定されていない限り、インストーラーがシェルプロファイル（`~/.zshrc`、`~/.bashrc`、`~/.profile`、または fish の `conf.d/mew.fish`）へ追加します。新しいターミナルを開くか、インストーラーが表示した更新済みプロファイルを読み込んでから次を実行してください。

```bash
mew                    # List available commands (also: mew-ide)
mew start              # Reopen or start Mew
mew status             # Check status and URL
mew stop               # Stop Mew while preserving data
mew disable-autostart  # Remove Mew's login registration
mew remove             # Completely remove Mew (use --keep-data to keep accounts/config/DB; alias: mew uninstall)
```

`stop` はアカウントとデータベースのデータを保持します。`disable-autostart` は Mew のログイン起動登録を削除します。`remove`（または `uninstall`）は確認のうえで Mew を停止し、ログイン起動登録、ランチャー、PATH 設定、専用 Node、ランタイム、Mew データを削除します（`--keep-data` を付けるとアカウント、会話、設定、ローカル Postgres を残せます。`--dry-run` で事前確認でき、`-y`/`--yes` で確認プロンプトを省略できます。ワークスペースフォルダーは削除されません）。更新方法は[実行と更新](#running-and-updating)を参照してください。

<a id="install-from-source"></a>

### ソースからインストールする

[Windows / WSL 2](#windows-wsl-2)、[macOS](#macos)、または [Linux](#linux) の前提条件を整えたあと、リポジトリをクローンして Mew をビルドします。

```bash
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

この経路ではアプリをローカルでビルドし、ソースインストール用の設定を対話形式で入力します。以降のプラットフォーム別手順と[セットアップを完了する](#finish-setup)はこの経路に適用されます。

<a id="windows-wsl-2"></a>

### Windows（WSL 2）

単一ファイルの Windows x64 インストールウィザードはソースに実装されていますが、初回の署名済み EXE、ランタイム公開、クリーンな Windows 環境での確認がまだ完了していないため、承認済みのインストーラーダウンロードはまだありません。公開後は環境準備を自動で行い、必要な Windows 再起動のあとも手順を引き継いでブラウザーで管理者アカウント作成画面を開く予定です。既存の WSL 環境は保持され、Windows 側に Rust やコンパイラツールはインストールされません。[インストーラーのリリース状況](../../.mew/docs/operations/cli-release.md#windows-installation-wizard)。当面は下記の手動手順を利用してください。

WSL 2 上の Ubuntu で mew を起動し、Windows のブラウザーから開きます。

**1. WSL と Ubuntu をインストールする。** PowerShell を管理者として開き、次を実行します。

```powershell
wsl --install -d Ubuntu
```

Windows を再起動したあと、スタートメニューから **Ubuntu** を開き、Linux のユーザー名とパスワードを作成してください。これは Windows のログインアカウントとは別です。このコマンドには Windows 11、または Windows 10 バージョン 2004（ビルド 19041）以降が必要です。インストールに失敗する場合は [Microsoft の WSL インストールガイド](https://learn.microsoft.com/en-us/windows/wsl/install)を参照してください。

すでに Ubuntu をインストール済みの場合は、PowerShell で `wsl -l -v` を実行して確認します。バージョンが `1` になっている場合は、一覧に表示されたディストリビューション名を使って `wsl --set-version Ubuntu 2` を実行してください。

**2. mew をインストールする。** **Ubuntu** で次のコマンドを実行します。

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential python3
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

nvm で Node をインストールするか尋ねられたら承諾してください。Linux ツールの動作速度を保つため、リポジトリとプロジェクトは `~/apps` や `~/mew-workspace` など Linux ファイルシステム内に置くことを勧めます。現在のフォルダーは `explorer.exe .` で Windows エクスプローラーに開けます。[Microsoft の WSL ファイルストレージ指針](https://learn.microsoft.com/en-us/windows/wsl/setup/environment#file-storage)も参照してください。

**3. ログインする。** 下の[セットアップ手順](#finish-setup)に従ったあと、表示された URL を Edge や Chrome などの Windows ブラウザーで開きます。通常は `http://localhost:5000` です。[WSL は Windows からの localhost アクセスを自動転送します](https://learn.microsoft.com/en-us/windows/wsl/networking#accessing-linux-networking-apps-from-windows-localhost)。

### macOS

**1. Apple のコマンドラインツールをインストールする。** ターミナルを開いて次を実行します。

```bash
xcode-select --install
```

インストールウィンドウが終わるまで待ちます。すでにインストール済みの場合は次の手順へ進んでください。

**2. Homebrew と必要なツールをインストールする。** `brew` が入っていない場合は、[Homebrew](https://brew.sh/) のコマンドを実行します。

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

インストーラーに表示される **Next steps** に従って Homebrew をシェルへ追加したあと、次を実行します。

```bash
brew install python
```

**3. mew をインストールする。** 同じターミナルウィンドウで次を実行します。

```bash
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

nvm で Node をインストールするか尋ねられたら承諾してください。下の[セットアップ手順](#finish-setup)を完了し、表示された URL をブラウザーで開きます。

### Linux

Debian または Ubuntu の場合は次を実行します。

```bash
sudo apt update
sudo apt install -y git curl ca-certificates build-essential python3
mkdir -p ~/apps
cd ~/apps
git clone https://github.com/s-saens/mew.git
cd mew
./mew setup
```

他のディストリビューションでは、相当するパッケージを先にインストールしてから進めてください。続けて[セットアップを完了する](#finish-setup)に進みます。OS 起動時の自動起動やリモート接続の受け付けを行うサーバー構成では、[デプロイガイド](../ja/deployment/native.md)を利用してください。

<a id="termux-on-android"></a>

#### Android の Termux

ネイティブの Termux ターミナルから、最新の統合 Mew リリースをダウンロードして 1 コマンドでセットアップできます。

```bash
pkg install -y curl && curl -fsSL https://github.com/s-saens/mew/releases/latest/download/install-termux.sh | bash
```

インストーラーは公開済みの最新 `v<version>` リリース（見つからない場合は旧 `mew-termux-v*` リリース）を検出し、`mew-source.tar.gz` を `SHA256SUMS` で検証したうえで `~/.local/opt/mew-termux-<version>` にインストールし、既存の設定とデータを引き継ぎます。インストール後は、Mew 内の **メニュー → 更新 → 更新** からも直接更新できます。新規セットアップでは `~/mew-workspace` を使用し、5000 番から空きポートを選びます。外部の `DATABASE_URL` が未設定の場合はローカル PostgreSQL データベースを準備します。ローカル認証エンドポイントが応答すると、初回オーナー用リンクを表示し、`termux-open-url` が使える場合はスマートフォンのブラウザーで自動的に開きます。このリンクは他人に共有せず安全に管理してください。

Termux 対応は実験的であり、完全なセットアップ検証はまだ済んでいません。Termux でソースセットアップを直接実行すると、不足している Node LTS・npm、コンパイラ、make、Python を sudo なしで `pkg` からインストールする案内が出ます。公式の hc ビルドは Android 向けには提供されていないため、Mew 管理下の CLI ジョブを使うには互換性のある hc インストールが必要です。Termux ライブラリの不整合で Node が起動できない場合は、`pkg update` と `pkg upgrade` でパッケージを更新し、`node --version` が通ることを確認してからやり直してください。

セットアップ後は、どのフォルダーからでも `mew`（または `mew-ide`）を実行してコマンド一覧を確認できます。サーバーの起動は `mew start` です。インストーラーは両方のコマンドを Termux の `$PREFIX/bin`（標準で `PATH` に含まれます）に配置します。稼働中のインスタンスで期限切れや漏えいしたセットアップリンクを作り直すには、`mew setup-link` を実行してください。

セットアップ中にサーバープロセスが終了したと報告された場合（旧インストーラーでは `kill ESRCH` と表示されます）、サーバーログの末尾にある起動エラーを確認します。既定の保存先では次を実行します。

```bash
tail -n 60 "$HOME/.local/state/mew/mew.log"
```

セットアップが別のログパスを表示した場合は、そのパスを確認してください。HTTP 準備完了タイムアウトは、最終確認時点でプロセス自体は動作していたものの、認証エンドポイントから期待する応答が返らなかったことを意味します。プライベートリンクはこの確認が成功したあとに表示されます。

最新のエラーに `Failed to load native module: pty.node` と出ている場合は、そのエラー内の `/node_modules/node-pty/` の直前にあるインストールディレクトリを開いてください（ログには複数のインストール分が記録されている場合があります）。npm 12 を使っている場合は、そのディレクトリでインストール済みバージョンのビルドスクリプトを承認します。

```bash
npm approve-scripts node-pty
```

続けてターミナルモジュールを再ビルドし、Node から読み込めることを確認します。

```bash
npm rebuild node-pty --foreground-scripts &&
  node -e "require('node-pty'); console.log('node-pty OK')"
```

再ビルドが失敗した場合は、出力の先頭付近にあるコンパイラエラーまたは `gyp` エラーを確認してください。`node-pty OK` と表示されたら、ビルド済みのアプリを同じディレクトリから `bash ./mew start` で起動できます。`setup-link` 対応バージョンでは、`bash ./mew setup-link` で管理者セットアップリンクを再発行できます。

新しいバージョンへの更新は[実行と更新](#running-and-updating)に従ってください。サーバー側の Chrome および Playwright 機能はネイティブ Termux では利用できません。

<a id="finish-setup"></a>

### セットアップを完了する

`./mew setup` によるソースインストールでは、次の項目を入力します。

- **ワークスペースフォルダー:** プロジェクトの親フォルダーです。既定は `~/mew-workspace` で、その配下の各フォルダーがプロジェクトになります。
- **ポート:** 既定は `5000` です。使用中の場合は近くの空きポートが自動で選ばれます。
- **Postgres 接続:** データベーステーブル用の任意設定です。スキップしてあとから追加できます。

最初の管理者アカウントは、ターミナルでのメール入力ではなく、セットアップ後にブラウザーから作成します。

セットアップでは npm 依存関係のインストール、アプリのビルド、サーバーの起動を行います。ネットワーク接続のある対話型ターミナルで実行してください。

ソースセットアップは選択した Node 実行ファイルを `MEW_NODE` として `~/.config/mew/config.env` に保存します。設定済みの Node があればそれを優先し、次に有効な nvm 環境内の互換 Node、さらに `PATH` 上の互換 Node の順で探します。ソースランチャーは npm コマンド実行時にその実行ファイルのディレクトリを `PATH` の先頭に置き、サーバー起動にも保存済みの実行ファイルを使います。その Node バージョンを削除する前に `MEW_NODE` を更新してください。既存のソースインストールでも、同じファイルに Node の絶対パスを設定できます。

新規インストールでは、セットアップが表示した **プライベートセットアップリンク** を開き、メールアドレスとパスワードを入力して確認入力を行います。これで管理者アカウントが作成され、ログイン状態になります。既存のインストールではローカルオーナーが使われます。ヘッダーの **+** からプロジェクトフォルダーを開き、ファイルエクスプローラーでファイルを選んでください。[アカウントの設定と復旧](../ja/configuration/accounts.md#first-administrator)。

このソースインストールでは、PC の再起動後に Ubuntu またはターミナルを開き、インストールフォルダーから Mew を起動します。

```bash
cd ~/apps/mew
./mew start
```

<a id="remote-access"></a>
<a id="connect-remotely"></a>

### リモートアクセス

別のブラウザーから接続するには Mewlink を使うか、下の Tailscale または Cloudflare Tunnel を選びます。ホストはスリープせずオンラインの状態で mew を起動したままにしてください。プロキシ方式を使う場合は `MEW_BIND=127.0.0.1` のままにし、`5000` は自分の設定ポートに置き換えてください。

#### 1. Mewlink

1. ローカルの mew にオーナーとしてログインします。一時復旧パスワードが設定されている場合は必要に応じて変更してください。
2. **メニュー → Mewlink → デバイスを登録** を開きます。ワンタイム URL に進み、Mewlink にログインしてユーザー名とデバイス名を決めます。
3. オンライン表示になるのを待ち、固定 URL `https://link.mew.run/<username>/<device-name>` をコピーします。
4. 別の PC やスマートフォンでその URL を開きます。Mewlink にログインしなくても接続でき、ホストの mew ログイン画面が表示されます。**そのホスト PC のローカル mew メールアドレスとパスワード** でログインしてください。接続側のブラウザーを登録する必要はありません。有効なローカルセッションが残っていれば、次回以降はそのまま再開できます。

デバイスアドレスにはローカルのオーナーアカウントでログインしてください。他の人にファイルを共有したい場合は、[公開閲覧リンク](../ja/guides/collaboration.md#public-file-and-folder-links)を渡します。

Mewlink アカウントを保護するには、Mewlink ダッシュボードのプロフィールを開き、**2단계 인증**（2 要素認証）の項目を確認します。対応ブラウザーでパスキーを登録するか、認証アプリで QR コードを読み取って 6 桁のコードを入力してください。両方登録して、ログイン時にどちらか一方を使うこともできます。認証デバイスを紛失したときに備える場合は、ワンタイムのリカバリーコードを生成して保存してください。次回ログイン時からは、通常のメールまたはプロバイダー認証のあとにこの手順を行います。これらの設定を変更するには直近のログインが必要です。

ホストは起動したままオンラインを維持する必要があります。直接接続を遮断するネットワークではエラーが表示されます。登録手順をもう一度見たいときは `./mew remote-access account` を実行してください。運用担当者は中央サービスセットアップ（非公開ドキュメント `mew-link/docs/operations/remote-central.md`）に従ってください。この認証変更を適用するにはローカル mew の更新と Mewlink の再デプロイが必要であり、実際の外部ネットワークでの検証は別途行われます。

パスワードレスでアクセスしたい場合は、同じ接続でオーナーパスワードを使ってログインしたあと、**マイアカウント** から認証済みの Mewlink ID を連携してください。[オーナー ID の連携](../ja/configuration/accounts.md#linking-mewlink-to-an-existing-email-account)。

#### 2. Tailscale

自分のデバイス同士で接続する場合に適しています。ドメインを購入する必要はなく、アクセスはプライベートな Tailscale ネットワーク（tailnet）内に限定されます。

1. mew ホストと接続元の各デバイスに [Tailscale をインストール](https://tailscale.com/download)し、すべてのデバイスで同じ tailnet にサインインします。

2. mew ホストで次を実行します。

   ```bash
   tailscale serve --bg http://127.0.0.1:5000
   ```

   HTTPS を有効にするリンクが表示された場合は、そのリンクを開いて有効化してください。Linux で権限エラーが出る場合は `sudo` を付けます。WSL 2 の場合は **Windows** 側に Tailscale をインストールし、Windows ブラウザーで `http://localhost:5000` が開くことを確認したうえで **PowerShell** からこのコマンドを実行してください。

3. スマートフォンや別の PC で Tailscale に接続した状態で、表示された `https://<machine>.<tailnet>.ts.net` URL を開き、mew にログインします。

詳しくは公式の [Tailscale Serve ガイド](https://tailscale.com/docs/features/tailscale-serve)と[コマンドリファレンス](https://tailscale.com/docs/reference/tailscale-cli/serve)を参照してください。

#### 3. Cloudflare Tunnel

接続側デバイスに Tailscale を入れず、安定した HTTPS アドレスでブラウザーから使いたい場合に適しています。**この構成には Cloudflare DNS で管理しているドメインが必要です。**

1. 公式の [Cloudflare ドメイン登録ガイド](https://developers.cloudflare.com/registrar/get-started/register-domain/)に沿ってドメインを取得するか、[既存ドメインを Cloudflare に追加](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/)してネームサーバー設定を行います。
2. 公式の [Cloudflare Tunnel セットアップガイド](https://developers.cloudflare.com/tunnel/get-started/)に従ってトンネルを作成し、mew ホストに `cloudflared` をインストールして起動します。WSL 2 の場合は mew と同じ Ubuntu 環境内で `cloudflared` を実行してください。
3. **Published application** ルートを追加し、ホスト名に `mew.example.com` などを、サービス URL に `http://127.0.0.1:5000` を設定します。mew を `/` で配信するため、パス欄は空のままにします。
4. `cloudflared` を起動したまま、別のデバイスから `https://mew.example.com` を開いて mew にログインします。

この構成では公開 HTTPS の入口が作られますが、mew のアカウント権限は引き続き適用されます。プロキシ要件と接続確認は[セキュリティ](../ja/operations/security.md)と[デプロイガイド](../ja/deployment/native.md#2-connect-an-https-proxy-or-tunnel)を参照してください。

<a id="requirements-and-permissions"></a>

## 動作要件と権限

サーバーは Linux または macOS で動作し、Windows では WSL 2 を使用します。Node 22.18 以上または Node 24 以上が必要で、Node 24 を推奨します。ソースセットアップでは `node-pty` をコンパイルするため Python と C/C++ ツールチェーンが必要です。対応するソースインストールで管理対象ターミナルと CLI ジョブを有効にするには、herdr-core の横にある **ターミナル → + → インストール** を選びます。Postgres 用の Docker は任意であり、mew アプリ自体のコンテナー実行は現在サポートされていません。

オーナーのログイン情報は厳重に管理してください。ターミナルとエージェントはホスト OS ユーザーの権限で動作します。閲覧者には読み取り専用のファイルまたはフォルダーリンクを共有してください。[セキュリティ](../ja/operations/security.md)。

<a id="first-steps"></a>
<a id="using-mew"></a>

## mew を使う

プライベートセットアップリンクから最初の管理者アカウントを作成するか、既存のアカウントでログインします。一時復旧パスワードが設定されている場合は必要に応じて変更してください。

1. ヘッダーの **+** から作業フォルダーを開きます。
2. ファイル一覧から Markdown またはコードファイルを選びます。
3. 必要に応じて Dock からターミナル、エージェント、Git を開きます。

[スクリーンショットツアー](../ja/guides/overview.md) · [初回操作ガイド](../ja/guides/first-steps.md) · [ユーザーガイド](../ja/guides/MOC.md)。

<a id="projects-files-and-search"></a>

### プロジェクト、ファイル、検索

ヘッダーの **+** でフォルダーを開き、左側でファイルを選びます。`Ctrl+P` でファイル名を、`Ctrl+Shift+F` でファイル内容を検索できます。

[プロジェクト、ファイル、タスク](../ja/guides/projects.md) · [検索と置換](../ja/configuration/search.md) · [プロジェクト指針](../ja/guides/project-setup.md)。

<a id="writing-code-and-media"></a>

### 文章、コード、メディア

レンダリングされた Markdown をそのまま編集するときは **Hotview**、ソースを見るときは **Plain** を使います。ファイルの内容は自動で保存されます。コード、表、添付ファイル、PDF、メディアもファイル一覧から開けます。

[編集、保存、ファイル履歴](../ja/guides/editor.md)。

<a id="git"></a>

### Git

Dock から **Git** を開くと、変更ファイルとコミット履歴を確認できます。ファイルを開いて差分を確かめ、コミットするファイルを選べます。

[Git パネル](../ja/guides/projects.md#git-operations-panel)。

<a id="collaboration-and-sharing"></a>

### コラボレーションと共有

ログイン済みの自分のデバイス間で編集を続けたり、ドキュメントにコメントを残したり、閲覧用または編集用の公開リンクとしてファイルやフォルダーを共有したりできます。

[コラボレーションと共有](../ja/guides/collaboration.md) · [セキュリティ](../ja/operations/security.md)。

<a id="terminals-agents-and-automation"></a>

### ターミナル、エージェント、自動化

Dock からターミナルやエージェントを開きます。事前に AI ランタイムをインストールして認証しておいてください。会話、コマンドボタン、スケジュール実行の使い方は各ガイドを参照してください。

[ターミナルとエージェント](../ja/guides/terminal-agents.md) · [ランタイム設定](../ja/configuration/agent-runtimes.md) · [コマンドとスケジュール](../ja/guides/commands.md)。

<a id="browser-android-and-remote-desktop"></a>
<a id="browser"></a>

### ブラウザー

コマンドメニューの **見つかったサーバー** から実行中のプロジェクトを選ぶと、利用中デバイスの新しいタブで開きます。

[プロジェクトアプリタブとサインイン](../ja/guides/browser.md)。

<a id="databases"></a>

### データベース

Postgres を設定したあと、ドキュメント内で `/db` を使うとデータベーステーブルを挿入できます。Markdown の表とは別機能であり、ドキュメントやコードの編集に DB は不要です。

[データベーステーブル](../ja/guides/database.md)。

<a id="layout-settings-and-accounts"></a>

### レイアウト、設定、アカウント

Dock からパネルを開き、タブをドラッグして配置を整えられます。スマートフォンでは下部 Dock でパネルを切り替えます。テーマ、言語、フォント、ショートカット、Mewpet、アカウントは **設定** で変更します。

[分割表示とモバイル](../ja/guides/editor.md) · [環境とアカウント](../ja/configuration/MOC.md)。

<a id="running-and-updating"></a>

## 実行と更新

**メニュー → 更新 → 再確認** を開くと、実行中のバージョンと自分のインストール方法に対応する最新リリースを比較できます。新しいバージョンがある場合は、**更新** ダイアログからそのまま **更新** をクリックできます（curl、PowerShell、Termux、組み込みソースインストールに対応）。Mew は切り替え前に新しいリリースを検証し、新しいランタイムの起動に失敗した場合は自動でロールバックします。

| Mew のインストール方法 | 更新方法 |
| --- | --- |
| Git リポジトリをクローンして `./mew setup` を実行した場合 | 組み込みランチャー管理下なら Mew 内で **更新** をクリックするか、クローン先で `./mew update` を実行します。systemd など別のスーパーバイザー管理下では[デプロイ手順](../ja/deployment/native.md#4-updates-backups-and-failure-checks)に従ってください。 |
| curl インストーラー（`install.sh`）を実行した場合 | **メニュー → 更新** で **更新** をクリックします（自動ロールバック付きでランタイムを切り替えます）。手動で CLI 更新する場合は、`mew stop`（または `mew-ide stop`）を実行したあと `install.sh` コマンドを再実行します。 |
| PowerShell インストーラー（`install.ps1`）を実行した場合 | **メニュー → 更新** で **更新** をクリックします（自動ロールバック付きでランタイムを切り替えます）。手動で CLI 更新する場合は、`mew stop`（または `mew-ide stop`）を実行したあと [PowerShell インストールコマンド](#install-with-powershell-windows-x64-preview)を再実行します。 |
| Windows セットアップウィザードを実行した場合 | 管理対象の WSL インスタンス内で **メニュー → 更新** から **更新** をクリックするか、**更新** に表示されたリリースから新しいセットアップ EXE をダウンロードして実行します。 |
| Termux インストーラー（`install-termux.sh`）を実行した場合 | **メニュー → 更新** で **更新** をクリックします（検証済みソースアーカイブを隣接ディレクトリでビルドし、ロールバック対応で切り替えます）。または `mew stop` のあと `install-termux.sh` を再実行します。 |

更新確認が使えない場合は、前回と同じインストール方法を実行してください。インストーラーが既存ファイルを見つけられるよう、カスタムのデータ保存先やワークスペース設定は同じ値を指定します。

<a id="source-launcher-commands"></a>

### ソースランチャーのコマンド

以下のコマンドは Mew リポジトリ内で実行します。Windows では Ubuntu ターミナルを使ってください。コントリビューターは[分離 UI テスト用に Chromium を準備](../../.mew/docs/development/browser-dependencies.md)することもできます。

```bash
./mew start                    # Start the server
./mew stop                     # Stop it
./mew restart                  # Restart it
./mew                          # List available commands
./mew status                   # Show status and paths
./mew logs                     # Follow the server log
./mew update                   # Pull origin/main, install, build, and restart
./mew desktop-setup            # Prepare the desktop helper without restarting mew
./mew users list               # Show the owner or recovery candidates
```

`./mew update` は fast-forward pull を使用します。

設定とランタイムデータは、既定ではクローン先の外に保存されます。

| 内容 | 保存場所 |
| --- | --- |
| 設定 | `~/.config/mew/config.env` |
| アカウント、セッション、完了したエージェントターン | `~/.local/share/mew/` |
| ログ | `~/.local/state/mew/` |

リポジトリのクローンを削除しても、これらのファイルは残ります。ワークスペースや Postgres データと一緒にバックアップしてください。保存先の上書き方法は[サーバー設定](../ja/configuration/environment.md#server-settings)を参照してください。

スマートフォンや別の PC から接続するには、[リモートアクセス](#remote-access)の手順に進んでください。既定ではサーバーはローカルホストのみにバインドされます。個人用の `./mew start` インストールでは自動起動サービスは登録されません。

macOS では、ターミナルを開く前に `node-pty` 1.1.0 の `spawn-helper` に不足している実行権限を mew が修復します。ターミナルが空白のままになる場合は、サーバーログで `[mew:terminal]` エラーを確認してください。

<a id="documentation"></a>

## ドキュメント

全体像は[ドキュメントマップ](../../.mew/docs/_docs.md)からたどれます。詳細な製品仕様、使い方、運用手順、作業記録は `docs/` に収められており、このガイドではセットアップと日常利用を扱っています。コードを変更した際は関連ドキュメントも更新してください。

| トピック | 入口 |
| --- | --- |
| プロジェクト、編集、ターミナル、ブラウザー、コマンド、データベース | [ユーザーガイド](../ja/guides/MOC.md) |
| 環境変数、アカウント、検索、エージェントランタイム | [設定](../ja/configuration/MOC.md) |
| HTTPS、systemd、更新、バックアップ | [デプロイ](../ja/deployment/native.md) |
| コード構成、パッケージ、UI、コラボレーション、エージェントプロトコル | [開発ドキュメント](../../.mew/docs/development/MOC.md) |
| 製品仕様、運用、進行中の作業、履歴 | [ドキュメントマップ](../../.mew/docs/_docs.md) |
| アカウントごとの機能権限とファイル権限 | [アカウント設定](../ja/configuration/accounts.md#my-account-and-account-management) · [アクセス制御](../../.mew/docs/development/access-control.md) |
| 役割、認証、ゲストアクセス | [セキュリティ](../ja/operations/security.md) |

Linux では、`sh native/agent-memory/install.sh` を実行してエージェント作業向けのメモリ制限を導入できます。有効化、確認方法、低メモリ時のジョブ一時停止、キュー保留、エラー通知については[エージェントメモリ保護](../ja/operations/agent-memory.md)を参照してください。
