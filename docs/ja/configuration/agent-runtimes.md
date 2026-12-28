---
title: "エージェントランタイム設定"
description: "全 9 種類の AI エージェントについて、ランタイムのインストール、行の警告・エラー表示、更新前のプロセス確認、更新ターミナル、提供元へのログイン、実行設定、削除手順を案内します。Mew が削除できるインストールファイルの範囲と、保持された実行ファイルの再接続方法も説明します。"
updated: "2026-12-12"
상위파일:
  - "../../../.mew/docs/_docs.md"
  - "MOC.md"
---
[インストールと実行](../guides/getting-started.md)

<a id="installation-login-and-subscriptions"></a>
## インストール・ログイン・サブスクリプション

最初の管理者を作成すると、リモートアクセス設定の前に**エージェント設定**が開きます。所有者は**メニュー → エージェント設定**からいつでも開き直せます。このポップアップには ACP ランタイムとそのインストール状況が一覧表示され、対応ランタイムのインストールやランタイム設定画面への移動のほか、Mew アシスタント・AI コミット・スケジュールタスク・AI で作成で使用する既定のランタイム・モデル・推論強度を指定できます。これらの既定値はインストール全体で共有されますが、個別のタスクで別の値を指定することも可能です。未割り当てにするには手動選択を選んでください。ランタイムのインストールと提供元へのログインは別々の手順です。

セッションを開始せずにランタイムを管理するには、エージェントパネル上部バーの左側にあるランタイムアイコンを選びます。ポップアップには、すべてのエージェントランタイムが残量または状態、実行できるインストール・更新ボタンとともに表示されます。ランタイムを展開すると、取得できたすべての上限とリセット時刻、アカウントとログイン・ログアウト、インストール済みのバージョン、設定の歯車アイコンを確認でき、上部バーに表示するかどうかも選べます。ログインを選ぶと、そのランタイムの新しいセッションが開きます。

ランタイムの横にある歯車アイコンを選ぶと、そのランタイムの設定画面が開きます。スマートフォンでは画面下部に、広い画面では画面中央に表示されます。ランタイム名の下のステータスでインストール済みかを確認でき、**概要**タブで提供元アカウントの確認やログインを行えます。

| 設定タブ | できること |
| --- | --- |
| **概要** | インストール状況の確認、未インストールランタイムのインストール、ログインを行います。対応する提供元では、接続済みアカウントと契約プランも表示されます。 |
| **詳細実行設定** | ランタイムが対応する実行ファイル、引数、環境変数を編集します。**保存**を選ぶと、変更内容が新しいセッションから反映されます。 |
| **管理** | 保存した実行設定のリセット、またはこの Mew ホスト上の全アカウントを対象としたランタイムの削除を行います。 |

ランタイム行の**インストール**または**更新**を選びます。ジョブが開始されると、ターミナルアイコンから進捗と結果を確認できます。ポップアップを閉じてもジョブは継続します。失敗した場合は**再試行**を押してください。更新が成功すると行のターミナルアイコンは消えますが、開いているポップアップ内で結果を確認したり、**更新**画面からログを開き直したりできます。インストール完了後、そのランタイムを選択すると会話を開始できます。

オレンジ色の **!** を選ぶと警告の詳細、赤色の **!** を選ぶとエラーの詳細が表示されます。保存済みのパスやホスト環境変数が、インストーラーでは補えない存在しない実行ファイルを指している場合は、インストール前にその上書き設定を修正またはクリアしてください。

ランタイム選択リストは更新チェックとは独立して読み込まれます。更新の実行にはシステム権限、更新ターミナルを開くにはターミナル権限が必要です。選択した CLI が使用中の場合は、プロセス名と PID の一覧が表示されます。該当セッションの作業内容を保存したうえで、赤いチェックマークを選んで一覧のプロセスを停止して更新を続行するか、キャンセルして作業を続けてください。Codex と Claude のホスト CLI もこれらの操作で更新できます。Mew に同梱されている ACP コネクターは Mew 本体と一緒に更新されます。詳しくは[更新](../deployment/native.md#unified-updates-for-installed-dependencies-and-agents)を参照してください。

新規ホストでは、Mew は Codex CLI、Kimi、OpenClaw、OpenCode を `DATA_DIR/runtimes/npm/` 配下のランタイムごとの書き込み可能な npm ディレクトリにインストールします。シェルプロファイルを変更しなくても Mew から実行ファイルを検出できます。新規の OpenCode インストールでは v2 パッケージが使われ、既存の v1 インストールは更新時も同じパッケージを維持します。Kimi には Node.js 22.19.0 以降が必要です。OpenClaw はサーバーから利用できるインストール済みの[互換 Node.js](https://docs.openclaw.ai/install/node) を選択します。Hermes は uv を使い、`DATA_DIR/runtimes/hermes/` 配下の Mew 専用ツール・実行ファイルディレクトリにインストールされます。Mew は [Astral インストーラー](https://docs.astral.sh/uv/reference/installer/)で uv 自体を準備することもできます。Antigravity は Unix では `.tar.gz` 展開用の `tar` または ZIP 展開用の `unzip` を確認し、Windows では ZIP 展開に PowerShell を使用します。

ネイティブ Windows では、Mew は `.exe` と `.cmd` ファイルを検出し、Windows のプロセス層を使用します。Cursor はインストールディレクトリが新規の場合に公式の PowerShell インストーラーを使用します。Prime は x64 環境で公式の PowerShell インストーラーを使用します。Antigravity の利用可否は公式 ACP Registry のプラットフォーム別ビルドに依存します。詳しくは[ネイティブ Windows 仕様](../../../.mew/docs/development/windows-native.md)を参照してください。

- Claude は会話を開いたときにバックグラウンドでログイン状態を確認します。すぐに入力を始められ、セッションの準備が整うまでメッセージは待機します。未ログインの場合はログイン選択肢が表示されます。

- Codex では、**概要**で**コネクター**と **Codex CLI** の両方を確認してください。ログイン前に両方のインストールが必要です。Codex の会話では**ChatGPT のデバイスコードでログイン**が先頭に表示され、コネクターが対応している場合はその下に API キーの選択肢が表示されます。Claude はホスト CLI が未選択の場合、同梱の CLI を使用します。
- **ランタイムの会話画面からログインします。** 認証方法を選び、Mew の案内に従ってください。Codex のデバイスログインでは、事前に ChatGPT のセキュリティ設定でデバイスコードによるログインを有効にするか、ワークスペース管理者に有効化を依頼してください。コードをコピーし、**自分のブラウザーでログイン**を選んで提供元のページでコードを入力します。Kimi Code も同じ承認フローを使い、`.com` と `.ai` を個別に選べます。Cursor は承認リンクを開きます。Claude Code では Claude アカウントまたは Anthropic Console を選び、求められた場合はブラウザーの認可コードを Mew に貼り付けます。完了を Mew が確認するとエージェントへ再接続されます。ホストブラウザー方式やターミナル方式の一覧は[ランタイム一覧](#model-and-permission-defaults-and-runtime-selection)を参照してください。
- 承認待ちの間に**ログインをキャンセル**を選ぶとログイン選択画面に戻ります。サーバー側でキャンセルを確認できなかった旨が表示された場合は、開いていた提供元のページを閉じてください。
- **ログイン状態とサブスクリプション・利用上限は別管理です**（[ADR 0130](../../../.mew/docs/history/decisions/0130-mew-agent-account-entitlement.md)）。サーバー側の CLI アカウントと契約プランは、Claude・Kimi・Codex・Cursor の ACP チャット内の **i（セッション情報）** ポップアップ、および対応ランタイムの**概要**タブにある**接続アカウント · 契約**から照会できます。サブスクリプション必須、利用上限到達、クレジット不足といった明示的なエラーは、ACP が `Authentication required` としてラップしている場合でもログイン画面へは切り替えません。既存の会話とキュー済みメッセージは保持され、連続自動送信のみ停止します。キュー済みメッセージの編集、再接続、アカウント情報の更新では再送信されず、ユーザーが新しいメッセージを送信したときにキュー順で再開されます。アカウント照会には、Kimi の一時プロセス `web --host 127.0.0.1 --port 0 --no-open --log-level error` 上の `/api/v1/oauth/userinfo`・`usage`・`region`、Codex ホスト CLI の `app-server` 経由の `account/read` と `account/rateLimits/read`、Cursor の `status --format json`、および同一 CLI エンジン経由の Claude `auth status --json` を使用します。実行ファイルと環境変数はランタイム設定に従い、ステータス確認コマンドの引数は固定です。一時プロセスには 20 秒のタイムアウト、256 KiB の標準出力上限、終了指示後の強制終了前待機時間が設定されており、Kimi サーバーの接続トークンはその子プロセスの起動出力から一時的にのみ利用します。提供元の認証ストアを直接読み取ったり、モデルへプロンプトを送信したりすることはありません。確認できたアカウント情報とプラン項目のみを表示します。無料プランであっても利用不能とはみなさず、`VIP10` のような未確認プランコードを未契約の根拠にしません。CLI バージョンやネットワーク障害で照会できない場合や照会機能がない場合は、`確認できません` と再試行手段を表示します。Cursor はプランなしでアカウント情報のみ返す場合があります。Codex では API キー利用と ChatGPT サブスクリプションを区別して扱います。Codex・Claude・Kimi Code・Antigravity の契約残量（％）は、エージェント入力欄のバッテリーアイコンで確認できます。利用可能な場合、その左側に使用済みコンテキストトークン数とコンテキストウィンドウ上限（例: `15.6K / 1M`）が表示されます。Codex の `usedPercent`・`windowDurationMins`・`resetsAt`、および Kimi CLI の正規化済み `summary`・`limits` の `used`・`limit`・`window`・`resetAt` は、公開 `quota` 配列（`remainingPercent`、`windowMinutes`、`resetsAt`、および任意の `name`・`secondaryBucket`）にマッピングされます。全上限ポップアップには Codex の追加計測バケットや Claude のモデル別週間上限も含まれ、サマリーのバッテリー表示を選ぶ際は `secondaryBucket` を除外します。OAuth 接続の Claude では、同一 CLI の stream-json SDK 制御プロトコルで `initialize` → `get_usage` のみを要求し、`rate_limits.five_hour` と `seven_day` から使用率（0〜100）とリセット時刻を読み取ります。モデルプロンプト送信、既存セッション参照、ユーザーフック／MCP 実行を避けるため、`--no-session-persistence`、空の設定ソース、フック無効、空の厳格 MCP 設定、空のツール設定を使用します。実験的な `get_usage` に未対応の CLI や照会失敗時は残量（％）を表示しません。各一時プロセスにも既存の 20 秒・256 KiB 上限を適用します。アカウント状態と使用量を順次照会するため、Claude の完全照会には最大で約 40 秒かかることがあります。実際の API キー接続ではサブスクリプション照会を行いません。ブラウザーはアカウント・ランタイムごとの残量のみをメモリー上に最大 5 分間保持し、同時・重複照会を統合します。セッショントークン数と API 換算コストは従来の i ポップアップで確認できます。`契約を管理` と `契約する` ボタンは、同一アカウント向けの固定された提供元 URL（Kimi のリージョンを反映）を別のログイン映像画面で開きます。ページを閉じるとウィンドウとポップアップが整理され、ステータスのみ再取得します。契約ページのアカウントが表示中の CLI アカウントと一致しているかはユーザー側で確認してください。決済やプロンプトの再送信は自動で行われません。照会結果はメモリー上にのみ表示され、会話ログや localStorage には保存されません。Antigravity のアカウント・プラン照会およびターミナル本文内容は、この情報カードの対象外です。Antigravity の残量表示はバッテリーからオンにした場合のみ有効になり、別途インストール済みの公式 `agy usage --json` を実行して、その CLI にログイン中のアカウントの数値を表示します（[ADR 0236](../../../.mew/docs/decisions/0236-antigravity-quota-through-agy-cli.md)）。Antigravity のログインとチャット自体は ACP 経由で対応しています。

<a id="remove-or-reinstall-an-agent-runtime"></a>
## エージェントランタイムの削除と再インストール

ランタイム横の歯車アイコンから **管理 → ランタイムを削除** を選びます。確認ダイアログでは、Mew が確認済みのインストールファイルをホストから削除するのか、ファイルを残したまま接続だけを解除するのかが表示されます。削除はこの Mew ホスト上の全アカウントに影響します。ファイルを削除する前に、そのインストールを使用中のセッションを閉じてください。同じインストールを共有している他のアプリケーションからも利用できなくなります。

| エージェント | Mew が削除できるインストールファイル |
| --- | --- |
| Antigravity | 管理下の有効な ACP リリースとそのバージョンポインター、または認識済みの旧インストール。外部の ACP 実行ファイルはホストに残ります。 |
| Claude Agent / Codex | ランタイム用 npm プレフィックス内の確認済み CLI または修復コネクター、もしくは npm や標準 Unix スタンドアロンインストーラーで導入された認識済みホスト CLI。Mew 同梱のコネクターは再インストール用に保持されます。 |
| Kimi Code / OpenClaw / OpenCode | Mew のランタイムプレフィックス内にある確認済み npm パッケージ、または選択中のグローバル npm ランチャーが属するパッケージ。現行・旧 OpenCode パッケージの両方に対応します。 |
| Hermes | 確認済みの `hermes-agent` uv ツール。ソースチェックアウト環境ではコード・ゲートウェイ・シェル統合を残すため接続解除のみ行います。 |
| Cursor CLI | Cursor のインストーラーで導入された確認済みバージョンとランチャー。 |
| Prime Agent | マーカー付きのネイティブインストールとそのランチャー、または確認済みの旧グローバル `prime-agent` npm パッケージ。 |

Mew は提供元のアカウント情報、会話履歴、起動設定を保持します。カスタム実行ファイル、リンクされた開発用チェックアウト、未認識のインストールはホスト上に残ります。削除後は、**概要 → インストール**から利用可能な実行ファイルを再接続するか、ホスト環境向けの提供元インストーラーを実行できます。不足している Claude または Codex のコネクターは、Mew のデータディレクトリ内で修復できます。tmux、Zellij、GNU Screen、herdr-core（`hc`）などのターミナルバックエンドは、AI エージェントとは別に設定されます。

<a id="model-and-permission-defaults-and-runtime-selection"></a>
## モデル・権限の既定値とランタイム選択

- Codex と Antigravity では、**モデル**と**推論強度**を分けて選択できます。キュー済みメッセージの編集やタスク設定でも同様です。Antigravity はサーバーが返す名前の末尾にある `(Minimal)`、`(Low)`、`(Medium)`、`(High)`、`(XHigh)` のみを推論強度として認識し、`(preview)` などのモデル修飾子はそのまま保持します。選択中のモデルが対応する推論強度のみ表示されます。モデルを切り替えた際は、現在の推論強度 → `medium` → サーバー一覧の先頭対応項目の順で選ばれます。推論強度の区別がないモデルでは個別選択は表示されません。
- Antigravity がネイティブの `thought_level` 設定を提供している場合、Mew はその設定を使います。提供していない場合は、別の提供元設定リクエストを送るのではなく、サーバーが公開した元のモデル ID をそのまま送信して推論強度を切り替えます。モデル ID のサフィックスを推測したり新しい ID を組み立てたりはしません。既定値とタスク設定には実行用の元 ID をそのまま保持し、キュー済みメッセージの推論強度も実行前に対応するモデル ID へ対応づけます。

- 古い保存済み Codex 設定のように推論強度なしでモデル名のみが保存されている場合、モデル選択リクエストは ACP が公開する同一モデルの `モデル名[推論強度]` ID に対応づけます。完全一致する ID が最優先です。変換が必要な場合は、現在のセッションの推論強度 → `medium` → 同一モデルの先頭対応項目の順で選択します。明示的な推論強度や他ランタイムの ID は変更しません。同一モデルが利用できない場合は、別モデルへ代替せずコネクターのエラーを表示します。保存済みの選択値は書き換えません。

- **過去に保存したランタイム既定値が引き続き適用されます**（[ADR 0063](../../../.mew/docs/history/decisions/0063-mew-agent-runtime-saved-defaults.md)）。設定値はログイン中アカウントの `DATA_DIR/agent-accounts/<正規化アカウントID SHA-256>/agent-defaults.json` にランタイムごとに保存され、同一アカウントの新規タブでの `session/new`・`session/load` やサーバー再起動後にも適用されます。なお、入力欄の保存アイコンは現在[保存済みプロンプト下書き](../../../.mew/docs/features/terminals-agents-automation/agent-input-mentions-skills-and-attachments.md#saved-prompt-drafts)を管理する機能であり、プロンプトの保存や読み込みによってランタイム既定値は変わりません。保存値がない場合、**権限モードの既定値はそのランタイムの「すべて許可」になります**（[ADR 0037](../../../.mew/docs/history/decisions/0037-mew-agent-bypass-permissions-default.md)）。ACP セッションは制限付きモード（claude `default`、codex `auto`）で開始されるため、サーバーが `session/new` と `session/load` のたびにモードを再適用します（`#applyDefaults`）。名称はランタイムごとに異なるため、単一の固定値ではなく候補順（`FULL_ACCESS_MODES`）で選択します（claude `bypassPermissions` · codex `agent-full-access` · kimi `yolo` · hermes `dont_ask` · prime `full-access`）。Claude の `dontAsk` は事前承認済み以外をすべて拒否する逆の意味を持つため末尾に置いています。Antigravity のようにネイティブのフルアクセスモードがないランタイムには、Mew の**フルアクセス**（`mew-full-access`）が提供され、アダプターは開始モードを維持したまま各権限リクエストを Mew 側で承認します（[ADR 0274](../../../.mew/docs/decisions/0274-mew-full-access-mode.md)）。ヘッダーのセレクターからターンごとにモードを変更できます。`MEW_AGENT_MODE` にモード ID を設定すると管理者による強制値となり、保存済みの権限設定より優先されます。モード一覧はバックエンドが公開したものをそのまま使うため、たとえば root 実行時などに対象モードが公開されない場合はエラーを出さずスキップされます。

- **新しいタブでは、ランタイムを選択した時点でセッションが開始されます**（[ADR 0096](../../../.mew/docs/history/decisions/0096-mew-agent-tabs-created-after-selection.md)）。ランタイムをインストールすると選択リストが更新されるだけで、会話は自動では開きません。インストール済みのランタイムを選択した時点で、接続・履歴・入力欄が表示されます。ランタイムはタブごとに `mew:agent-tabs` に保存され、古いタブは最後の `mew:agent-runtime` の値を使って 1 回だけ移行されます。

- **セッションウィンドウ上部のヘッダーアイコンはランタイム切り替えドロップダウンになっています**（[ADR 0074](../../../.mew/docs/history/decisions/0074-mew-agent-header-runtime-switch.md) — 0062 によるタブ内切り替え禁止を解除）。クリックすると新規タブ一覧と同じレジストリ（アイコン、インストール状態、使用／インストール）が展開され、別のエージェントを選ぶと新しいタブを作らずに**そのタブのセッションを切り替えます**。WebSocket 接続処理が `runtime` に依存しているため、再接続して新しいセッションへ接続され、元のセッションは引き続きサーバー管理下に残ります。ドロップダウン内からのインストールでも同じ固定コマンド経路を使用します。

- 実行面とコマンドは `server/agentRuntimes.ts` の `RUNTIMES` レジストリで決まります。クライアントはこの一覧を**アイコン表示のみ**のために複製しており、実行判断はすべてサーバー側で行います。

  | ランタイム | エージェントタブの実行面／コマンド | 認証 | 環境変数 |
  | --- | --- | --- | --- |
  | `claude` | 管理下または同梱の `claude-agent-acp` → 公式 Claude CLI エンジン | `claude auth login --claudeai` または `--console` によるユーザーブラウザー＋認可コード | ACP: `MEW_AGENT_CMD` · `MEW_AGENT_CLAUDE_CMD` と対応する `ARGS`、エンジン: `MEW_AGENT_CLAUDE_CLI_CMD` · `CLAUDE_CODE_EXECUTABLE`、認証環境: `MEW_AGENT_CONFIG_DIR`/`CLAUDE_CONFIG_DIR` |
  | `antigravity` | Google 公式 ACP Registry ビルド | 提供元が公開する ACP ログイン方式、Enterprise、API キー、または Agent Platform | `MEW_AGENT_ANTIGRAVITY_ACP_CMD` · `MEW_AGENT_ANTIGRAVITY_ACP_ARGS` · `GEMINI_HOME` · `GEMINI_API_KEY` |
  | `codex` | 管理下または同梱の `codex-acp` → ホストにインストール済みの `codex` エンジン、認証情報は `~/.codex` | `codex login --device-auth` によるユーザーブラウザー＋デバイスコード | `MEW_AGENT_CODEX_CMD` · `MEW_AGENT_CODEX_ARGS` · `MEW_AGENT_CODEX_CLI_CMD` · `CODEX_PATH` · `NO_BROWSER`（既定値 `1`） |
  | `hermes` | `hermes acp` — mew には同梱しません | `hermes acp --setup` | `MEW_AGENT_HERMES_CMD` · `MEW_AGENT_HERMES_ARGS` |
  | `kimi` | `kimi acp` | `kimi login --region mainland-cn`（.com）または `kimi login --region global`（.ai）によるユーザーブラウザー＋デバイス承認 | `MEW_AGENT_KIMI_CMD` · `MEW_AGENT_KIMI_ARGS` |
  | `openclaw` | `openclaw acp` | `openclaw onboard --tui` | `MEW_AGENT_OPENCLAW_CMD` · `MEW_AGENT_OPENCLAW_ARGS` |
  | `opencode` | `opencode acp` | `opencode auth login` | `MEW_AGENT_OPENCODE_CMD` · `MEW_AGENT_OPENCODE_ARGS` |
  | `cursor` | `agent acp` | `agent login`（`NO_OPEN_BROWSER=1`）によるユーザーブラウザー承認リンク | `MEW_AGENT_CURSOR_CMD` · `MEW_AGENT_CURSOR_ARGS` |
  | `prime` | Mew 組み込みアダプター → 公式 `prime-agent --mode rpc` — 公式インストーラー（`curl -fsSL https://app.primeintellect.ai/prime-agent/install.sh \| sh`）で導入 | TUI `/login`（プロバイダー選択） | `MEW_AGENT_PRIME_ARGS`（旧 `MEW_AGENT_PRIME_CMD` は読み取りません） |
  | `hc` | 既定のシェルターミナルバックエンド | ホストのシェル環境を使用 | 標準のシェル環境 |

  共通設定は `MEW_AGENT_MODE` です（省略時は本書のフルアクセス候補順を適用します）。エントリーポイントが見つからない場合やログイン前に ACP を話さない場合は、エラーとターミナル認証の両方を表示し、一覧からランタイムを隠したりタブを閉じたりしません。ログイン完了後も失敗が続く場合は、最新の起動エラーがそのまま同じ画面に残ります。Prime Agent は 1 接続につき 1 セッションのため、mew の 1 タブが 1 つの Prime セッションに対応します（2 つ目のタブでは別プロセスを起動します）。

| ルート | 権限 | 機能 |
| --- | --- | --- |
| `GET /api/agent-runtimes` | `agent` または `terminal` 権限 | Mew 上でのランタイム利用可否、削除時の動作結果、該当する場合の物理コネクター・CLI の有無、対応アクション、最新のインストール進捗を返します |
| `GET /api/agent-runtimes/:id/models` | `agent` 権限 | タスク設定用の ACP モデル候補 `{models: [{modelId, name}]}` を返します。未対応ランタイムは 400、取得失敗は 502 を返します |
| `POST /api/agent-runtimes/:id/terminal/:tab` | manager・owner | 検証済みの作業ディレクトリでタブのターミナルを起動または再接続します。新しい管理セッションでは hc を使用します |
| `DELETE /api/agent-runtimes/:id/terminal/:tab` | manager・owner | タブが所有するターミナルを終了します |
| `POST /api/agent-runtimes/:id/install` | `agent` 権限 | レジストリの固定コマンドを実行して結果を返します。`?background=1` 指定時はコマンド開始時に HTTP 202 と試行 ID を返します。インストール済みまたは再接続成功時は HTTP 200 を返します |
| `GET /api/agent-runtimes/:id/install?attempt=<id>` | `agent` 権限 | 受け付けたインストールまたは削除の結果を取得します。存在しない、または後続に置き換わった試行 ID では HTTP 404 を返します |
| `GET /api/agent-runtimes/:id/removal` | `agent` 権限 | 現在の削除対象に対する `removesFiles` と不透明なリビジョン値を返します |
| `DELETE /api/agent-runtimes/:id/install` | `agent` 権限 | 確認済みファイルを削除するかランタイムの接続を解除します。設定ダイアログは事前取得したリビジョンと `background=1` を送信し、返された試行をポーリングします。対象が変わった場合は再確認が必要です |
| `POST /api/agent-runtimes/:id/logout` | manager・owner | レジストリで宣言された非対話型の CLI ログアウトのみを実行します。認証情報の値は読み取りも送信もしません |
| `POST /api/agent-runtimes/:id/auth/:method/run` | `agent` | `{tab, cwd}` に対して、登録済みまたは ACP が公開するログインジョブを開始または再利用します |
| `DELETE /api/agent-runtimes/:id/auth/:method/run` | `agent` | `{tab}` が所有するログインジョブを終了します |
| `GET /api/agent-runtimes/:id/account` | manager・owner | 公式 CLI のステータス機能を使い、アカウント表示名・プラン・契約／上限状態・固定契約 URL を一時的に返します。`Cache-Control: no-store` で同時照会のみ統合し、対応ランタイムでは正規化済みの `quota` 配列を含めます |
| `GET /api/agent-runtimes/:id/auth/:method/status?tab=<id>` | `agent` | ジョブの状態、優先ブラウザー、実行中の検証済み URL またはデバイスコード、コード入力可否、対応時はフィルター済みの失敗理由を返します |
| `POST /api/agent-runtimes/:id/auth/:method/input` | `agent` | 登録済み CLI の待機中の認可コード入力プロンプトへ `{tab, input}` を送信します |
| `GET /api/agent-defaults/:id` | manager・owner | ランタイムごとに保存されたモデルと権限の既定値を返します |
| `PUT /api/agent-defaults/:id` | manager・owner | 現在のモデルと権限をそのランタイムの既定値としてアトミックに保存します |
| `GET /api/agent-runtimes/:id/settings` | manager・owner | ランタイム設定（実行ファイル、追加引数、環境変数）を返します。**環境変数の値は末尾 4 文字以外をマスクして返します** |
| `PUT /api/agent-runtimes/:id/settings` | manager・owner | マージ方式で保存します。省略項目は保持され、実行ファイルや引数に空値を明示すると上書きを解除できます。`removeEnv` で他のシークレットを露出せずに指定変数だけを削除できます |
| `DELETE /api/agent-runtimes/:id/settings` | manager・owner | そのランタイムのユーザー設定を削除し、レジストリの既定値に戻します |

- インストールターミナルには、標準出力と標準エラー出力が約 1 秒間隔で表示されます。上の行へスクロールバックしない限り最新行へ自動追従します。成功・失敗後も最新の実行結果を確認できます。
- `GET /api/agent-runtimes` の任意フィールド `installation` は `{state: "running" | "succeeded" | "failed", output}` の形式です。サーバーはランタイムごとに最新のインストール出力の末尾 12,000 文字をメモリー上に保持します。再試行で消去され、サーバー再起動でも破棄されます。画面を開き直すと進行中インストールのポーリングを再開し、完了または失敗で停止します。利用するのは既存のランタイム API 権限とレジストリの固定インストールコマンドのみです。
- ランタイム設定ダイアログは、ランタイム一覧やパネルの重なりで隠れないよう、共通の `DialogFrame` を使って `document.body` に描画されます。設定ダイアログや削除・ログアウト確認ダイアログを操作しても、背面にあるランタイムドロップダウンは閉じません。Esc、戻る操作、フォーカスの閉じ込めと復元は共通モーダル仕様に従います。
- Mew に保存されるモデル・推論・権限の既定値（`agent-defaults.json`）および実行ファイル・引数・提供元環境変数（`agent-settings.json`）は、ログイン中アカウントごとに `DATA_DIR/agent-accounts/<正規化アカウントID SHA-256>/` に保存されます。同じアカウントの全プロジェクトで共通に使われ、他アカウントの保存・削除の影響を受けません。既存の共有設定は最も早く作成された所有者アカウントへ 1 回だけコピーされ、元のファイルも保持されます。他のアカウントは既定値から開始します。提供元 CLI のログインファイルやインストール自体は OS ユーザー単位のままのため、この分離だけで提供元認証がアカウント別に分離されるわけではありません。詳細は[保存と実行の仕様](../../../.mew/docs/development/agent-guidance.md#passing-project-context)を参照してください。
- インストール・削除・実行設定の変更を行うと、開いているランタイム一覧が自動更新されます。見つからないカスタムパスは**詳細実行設定**またはホスト環境変数で修正できます。
- **管理**タブの**起動設定**にある**リセット**を選ぶと、現在の Mew アカウントに保存されている実行ファイル、追加引数、環境変数が消去されます。モデルの既定値と提供元ログインは保持されます。インストール全体に作用する操作については[ランタイムの削除と再インストール](#remove-or-reinstall-an-agent-runtime)を参照してください。
- 詳細実行設定では、実行ファイルまたは引数を空にして保存すると既定値に戻ります。環境変数の行を削除して保存するとその保存済み変数だけが削除され、他のマスク済み変数は保持されます。新規入力中の値は伏せ字で表示されます。
- ACP ランタイムでは、保存済みの実行ファイル・引数・提供元環境変数が `resolvedSpec` を通じて次のタブ起動とインストール確認に適用されます。ターミナルランタイムでは `resolvedTerminalSpec` が使われます。Claude の実行ファイル設定は引き続き公式 CLI エンジンのパスを指し、ACP アダプター自体は環境変数で指定します。以前の TUI 用の追加引数（`extraArgs`、`MEW_AGENT_CLAUDE_CLI_ARGS`）は保持されますが ACP には渡されません。モデルと権限はチャット設定で選択します。会話、スケジュール実行、ログイン、ステータス照会、ログアウトでは同じ CLI エンジンと提供元環境変数が使われます。シークレットはサーバー側のみに保持され、画面には `****末尾4文字` のみが表示されます。提供元ごとの削除・ログアウトコマンドはレジストリが提供します。
- ACP ランタイムのモデル候補と実行 ID には、ACP が公開する値をそのまま使用します。ベースモデルごとのグルーピングと独立した推論強度セレクターによる表示は Codex パネルのみで行います（[表示仕様](../../../.mew/docs/features/terminals-agents-automation/agent-conversations-queue-and-restoration.md#model-and-effort-selection)）。`session/set_model` が成功すると、公開された複合 ID 一覧から推論強度の選択状態と対応オプションが更新され、`session/set_config_option` の応答や `config_option_update.configOptions` もモデルと推論強度の状態に反映されます。既定値には実際の複合モデル ID と個別の推論強度値の両方を保持します。モデル候補 API は既存の正確な ID をそのまま返します。Claude と Antigravity は共通の ACP モデル・権限・履歴画面を使用します。実際の一覧やセッション復元の範囲は各サーバーの機能に依存します。
- タスク用モデルを選択する際、モデル候補 API は `probeModels` のランタイム別メモリーキャッシュと同時リクエスト統合を再利用します。キャッシュがない場合はモデル取得用の一時 ACP セッションを開き、一覧を受け取り次第すぐに終了します。ユーザータブ、WebSocket 接続、プロンプトは一切作成しません。応答には `no-store` が付き、照会には 20 秒の上限が適用されます。インストールやログインが未完了で失敗した場合は、フォームから再試行するかモデル ID を直接入力してください。ランタイムを切り替えたりフォームを閉じたりしたあとに届いた応答は UI 側で破棄されます。

<a id="update-claude-and-codex-adapters"></a>
## Claude および Codex アダプターの更新

**更新**画面では、CLI 本体とは別に **Claude ACP** または **Codex ACP** を選んで更新できます。Mew は `DATA_DIR/runtimes/npm/<id>` 配下に npm パッケージをインストールします。新しいセッションでは管理下の新しいアダプターが利用可能な場合にそちらを使い、管理下の実行ファイルがない場合は同梱の実行ファイルへフォールバックします。カスタムの外部コマンドを指定している場合は引き続きユーザー管理となります。

<a id="antigravity-official-acp"></a>
## Antigravity 公式 ACP

**更新**画面で **Antigravity ACP** を選ぶと、管理下のインストールをアップグレードできます。Mew は[公式 ACP Registry](https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json) を読み込み、お使いのプラットフォーム向けビルドをダウンロードしたうえで、提供された SHA-256 ダイジェストと実行ファイルを検証してからバージョンを切り替えます。既存の 1.1.1 インストールはアップグレードするまで引き続き動作します。詳しくは [ADR 0256](../../../.mew/docs/decisions/0256-independent-acp-adapter-management.md) を参照してください。

- 起動コマンドと引数はレジストリから提供されます。利用できるモデルとログイン方式は、インストール済みバージョンとアカウントによって異なります。
- **Google アカウント**: 新しいタブで `Log in with Google` を選択 → ログインページを開く → 独立したログイン映像画面で Google を認可 → 公式サーバーのループバックコールバックで認証を完了します。Free・Pro・Ultra の利用範囲は Google アカウントに依存します。URL は認証中のみメモリー上に保持されます。キャンセルやタイムアウト時には ACP プロセスのログインリスナーが終了し、再試行時には新しい接続が使われます。失敗すると認証画面に戻ります。
- **API キー**: ランタイム設定の環境変数に `GEMINI_API_KEY` を保存 → 新しいタブ → `Gemini API key` を選択します。公式 1.1.1 サーバーは authenticate の `_meta` 経由で渡されたキーを無視するため、専用のキー入力フォームは用意していません。
- **Enterprise / Agent Platform**: 公式サーバーが公開する認証方式をそのまま提供します。Enterprise のプロジェクト／ロケーションには `<GEMINI_HOME>/antigravity-acp/settings.json` の `gcp` 設定が使われます。Agent Platform では `GOOGLE_API_KEY`、または `GOOGLE_CLOUD_PROJECT`・`GOOGLE_CLOUD_LOCATION` と ADC を使用します。この構成は実際のエンタープライズアカウントでは未検証です。
- **設定と従来の値**: 旧 `MEW_AGENT_ANTIGRAVITY_CMD`・`ARGS` および保存済みの `cmd`・`extraArgs` は TUI 用であり、ACP には渡されません。ACP の実行ファイルと引数はサーバーの `MEW_AGENT_ANTIGRAVITY_ACP_CMD` と `ARGS` で指定してください。保存済みの提供元環境変数は保持されます。別のパスを使う場合は `GEMINI_HOME` を設定してください（既定値 `~/.gemini`）。
- **アカウントと履歴**: 公式 ACP サーバーは `~/.gemini/antigravity-acp/` 配下で認証情報と会話を管理します。これは通常 CLI の `antigravity-cli/` とは別のため、必要に応じて再ログインしてください。既存の CLI 会話は ACP へ自動移行されません。アカウントのメールアドレスや契約残量の情報カードは提供されず、公式の `/logout` などのサーバーコマンドはサーバー側で処理されます。ログアウトする場合は提供元の `/logout` コマンドを使用してください。Mew でランタイムを削除しても、アカウントと履歴のディレクトリは保持されます。
- **クォータとプロンプトサイズ**: Mew の既定の ACP 起動では Google 組み込みのエージェントが使われます。Mew の指針をオフにすると各リクエストで送信されるテキスト量が減り、リンクされた返信も短い抜粋に制限されます。Antigravity から明示的なクォータ上限到達が返された場合、新しいメッセージを送るまでキュー済みメッセージは保留されます。単純な作業では、選択したモデルが対応していれば低めの推論強度を選び、無関係な作業には新しい会話を始めてモデルへ送る履歴を減らしてください。詳しくは [Google のコンテキストとトークンガイド](https://antigravity.google/docs/learn/context-and-tokens/)を参照してください。
- **検証範囲**: 公式 Linux x64 配布物の `initialize` および未認証の `session/new` 応答を確認済みです。インストールの成否、旧設定、分割された OAuth URL 受信、再接続、キャンセル、失敗後の再試行は分離テストで確認しています。実際の Google ログイン、有料プロンプト、Enterprise、macOS での実行は自動検証していません。

公式リファレンス: [Google Zed 連携と認証](https://antigravity.google/docs/ide/extensions/zed/)、[ACP Registry](https://github.com/agentclientprotocol/registry/blob/main/antigravity-acp/agent.json)。公式バイナリには Google の利用規約が適用され、Mew のソースライセンスへ再ライセンスされることはありません。

<a id="prime-installation-detection-and-updates"></a>
### Prime のインストール検出と更新

- インストール状態は、組み込みの Node アダプターではなく、`MEW_PRIME_AGENT_EXECUTABLE` またはランタイム検索パス内の `prime-agent` 実行ファイルの有無で判定します。
- 最新バージョンの確認には、公開 npm レジストリや GitHub Releases ではなく、公式インストールスクリプトが使う配布リポジトリチャネルを使用します。更新時は公式 CLI の `update` コマンドを個別に実行します（[更新仕様](../deployment/native.md#unified-updates-for-installed-dependencies-and-agents)）。
