---
title: "エージェントのメモリ保護"
created: 2026-09-21
updated: "2026-10-31"
description: "Linux の systemd と cgroup v2 を用いて動的に利用可能なメモリの 90% をエージェント全体の上限として設定する方法、タスクの一時停止と再開、障害診断と復旧、WSL サポート境界を解説します。エージェント必須のビルド検証およびユーザー主体のサーバーライフサイクル操作も含みます。"
상위파일: "MOC.md"
---

意思決定記録: [ADR 0205](../../../.mew/docs/history/decisions/0205-mew-dynamic-agent-memory.md)、[ADR 0164](../../../.mew/docs/history/decisions/0164-mew-agent-memory-protection.md)。実行契約: [エージェントセッション](../../../.mew/docs/development/agent-sessions.md)。

<a id="installing-os-limits"></a>

## OS 制限のインストール

Linux cgroup v2、systemd 254 以降、および現在ユーザーの systemd マネージャーが必要です。root 権限は不要です。mew を実行する OS ユーザーとして、リポジトリルートから次を実行してください。

```sh
sh native/agent-memory/install.sh
```

`~/.config/systemd/user/mew-agents.slice`（`XDG_CONFIG_HOME` を反映）をインストールして有効化します。既存ファイルは上書きせず、稼働中の mew やエージェントの再起動・グループ移動も行いません。新しいコードで起動した ACP アダプターとエージェントパネルの CLI シェルだけが `systemd-run --user --scope` に入ります。すべてのタブと子プロセスのビルド・チェック処理が同じ総量枠を共有し、mew サーバーと独立したスーパーバイザーは制限の外に残ります。

| 設定 | インストール時の既定値 | 役割 |
| --- | --- | --- |
| `MemoryHigh` | infinity | 初期化まで滞らせ得る個別のスロットリング上限を無効化します |
| `MemoryMax` | 初期値はホスト RAM の 90%、以降は動的枠の 90% | 他アプリの負荷や WSL 総メモリに応じて更新される最終的な OS 上限 |
| `MemorySwapMax` | ホスト RAM の 25% | エージェント全体のスワップ上限 |

各タスクスコープでは `OOMPolicy=kill` を設定し、対象タスクの一部子プロセスだけが終了して残りが居座る事態を防ぎます。通常終了や CLI キャンセル時にも、そのスコープの子孫プロセスをまとめて終了します。共有スライス全体に終了シグナルを送ることはありません。systemd の詳細は[リソース制御](https://www.freedesktop.org/software/systemd/man/latest/systemd.resource-control.html)と[スコープ OOM ポリシー](https://www.freedesktop.org/software/systemd/man/latest/systemd.scope.html)を参照してください。

`MEW_AGENT_MEMORY_SCOPE` は `auto`（既定）、`required`、`off` を指定できます。`auto` は有限の上限を持つ有効なスライスがあれば適用し、なければスーパーバイザーログに警告を出して Linux 利用可能メモリの監視を続けます。`required` は OS 制限を準備できない場合に実行を拒否します。`off` は OS スコープのみを無効化し、利用可能メモリの監視は維持します。設定されたスコープでの実行に失敗しても、無制限で再試行することはありません。

開始前と既存の 2 秒ごとの監視周期で、スーパーバイザーは `/proc/meminfo` の `MemTotal` と `MemAvailable`、およびスライス使用量を再読込します。回収できないエージェント使用量は `max(0, memory.current - inactive_file)`、動的プールは `min(MemTotal, MemAvailable + 에이전트 회수 불가능 사용량)` として算出します。使用中メモリを足し戻すことで、エージェント自身の確保分を二重に差し引くことを防ぎます。プールの 90% が `MemoryMax` として適用されます。目標値と実上限の差が 64 MiB 以上あるときに OS 設定を反映し、`MemoryHigh=infinity` も復元します。複数のスーパーバイザーは実際の cgroup 値を参照し、不要な重複設定を抑えます。

上限が現在の `memory.current` を下回るように引き下げられることはありません。外部アプリの負荷や総メモリの減少で使用量が枠を超えた場合は、まず下記のキャンセル・一時停止経路で使用量を減らしてから上限を適用します。その間、既存の上限が一時的に維持される場合があります。設定に失敗した場合は利用可能メモリ確認の失敗としてタスクを一時停止し、無制限で実行して制限を回避することはありません。

既存のインストールファイルは保持されます。インストールスクリプトを再実行すると、現在の負荷に基づいて実行時上限を更新します。新規インストール時の初期値 90% も、初回計測で動的値に切り替わります。systemd 再起動後は、新しいスーパーバイザーの初回計測時またはインストールスクリプト再実行時に実行時設定が再適用されます。

<a id="pausing-and-resuming-tasks"></a>

## タスクの一時停止と再開

スーパーバイザーは 2 秒ごと、さらにタスク開始直前とキュー取り出し直前にメモリを確認します。`MemFree` だけには頼らず、Linux の `MemAvailable` を使用します。共有スライスでは、上記の動的プールから回収不能使用量を差し引いて余裕量を算出します。ソフトウェア保護はプール余裕量 10% で発動し、OS 上限もプールの 90% であるため、枠から 10% が二重に引かれることはありません。

- ホストまたは共有スライスの余裕量が **10% 以下**（最小余裕量 512 MiB）の場合、タスク開始を拒否します。実行中の AI ターンには ACP キャンセル要求を送り、CLI タスクは既存の中断経路を使います。
- メモリ不足エラーを表示し、日時・ランタイム・利用可能メモリ・しきい値をスーパーバイザーログへ記録します。エラーのトランスクリプトも即座に保存します。キュー内の AI タスク、CLI タスク、`/clear` の順序は保持され、メモリが回復するまで次のタスクは実行されません。
- 回復後、余裕量が **20% 超**（最小余裕量 1 GiB）になると、2 秒ごとの監視周期でタスクを自動再開します。メモリ容量の小さいマシンでは、必要余裕量の上限を総メモリの 40% に抑えます。キャンセル処理が進行中の間は再開しません。
- スケジュールメッセージや自動機能タスクは一時停止中のキューに追加されるだけで、再開は行いません。一時停止中のバックグラウンド単発実行はエラーを返します。自動再開によって編集ロック、認証保留、利用上限保留が解除されることはありません。
- 中断された AI ターンでは、元のモデル・effort・権限のまま同一セッションで継続メッセージを最初に実行します。このメッセージは、前の会話と現在のファイル状態を確認し、完了済み作業を繰り返さないようエージェントに指示します。CLI コマンドは自動で再実行せず、キュー内の次タスクから処理を再開します。ユーザーが停止ボタンを押すと自動継続は取り消され、キューは保持されます（[ADR 0192](../../../.mew/docs/history/decisions/0192-mew-agent-memory-auto-resume.md)）。
- キャッシュの強制解放や他プロセスの強制終了は行いません。OS によるメモリ回収やユーザーによる解放で余裕が戻るのを待ちます。

すでに確保されているメモリを解放できないため、SIGSTOP は使用しません。ACP がキャンセルを無視した場合や 2 秒間隔の監視の合間に使用量が急増した場合は、OS 上限が最後の防波堤になります。OS によってアダプターが終了された場合、スーパーバイザーは終了エラーを表示・保存してセッションを閉じます。この場合、メモリ上のキューは復元されないため、保存済みの完了した会話から作業を再開してください。通常の保護一時停止中は、キューにタスクが残っているスーパーバイザーが非アクティブ扱いで終了することはありません。

<a id="checks-and-logs"></a>

## 確認とログ

```sh
systemctl --user show mew-agents.slice -p ControlGroup -p MemoryHigh -p MemoryMax -p MemorySwapMax
systemctl --user list-units 'mew-agent-*.scope'
journalctl --user --since '1 hour ago' --grep='mew-agent|oom|Killed'
```

`ControlGroup` の先頭に `/sys/fs/cgroup` を付けたパスで `memory.current`、`memory.max`、`memory.events` を確認してください。`oom_kill` はそのグループでの OOM キル累計回数です。mew 側のエラーは `<MEW_DATA_DIR>/agent/<runtime>-<hash>.log` の `[mew:agent-memory]` で確認できます。`SIGKILL`/137 だけではメモリ不足と断定できないため、ジャーナルとあわせて判断してください。

新しいコードは新しく起動したスーパーバイザーから適用されます。進行中の作業が終わったら、既存のエージェントタブを閉じて新しいタブを開いてください。mew サーバーに読み込み済みのスケジュールや機能実行コードは、ユーザーがサーバーを再起動すると反映されます。mew サーバーだけを再起動しても独立した既存スーパーバイザーは稼働し続けるため、それだけでは既存エージェントに新しい保護は適用されません。[実行ルール](../../../.mew/docs/development/getting-started.md)により、エージェントは実装変更後に必須ビルドを実行し、サーバーの起動・停止・再起動は行いません。

<a id="wsl-and-scope"></a>

## WSL と適用範囲

WSL VM の `memory`・`swap` 上限および `autoMemoryReclaim` は、Windows ユーザーの `.wslconfig` で管理します。キャッシュ回収は実行中プロセスのメモリ上限の代わりにはなりません。設定変更後は WSL の再起動が必要です（[Microsoft 設定ドキュメント](https://learn.microsoft.com/en-us/windows/wsl/wsl-config)）。このインストールスクリプトは `.wslconfig` を変更しません。

通常のターミナル、ターミナル画面上のエージェント、別サーバー、Docker、ブラウザー、Windows プロセスは制限グループの対象外です。ユーザー systemd 経由で別サービスを直接起動するタスクもグループ外に出る場合があります。スーパーバイザー自身のトランスクリプト用メモリもスコープ上限に含まれません。したがってこれはリソース保護の仕組みであり、セキュリティサンドボックスやあらゆる WSL 終了を防ぐ保証ではありません。Linux の OOM 記録がないまま WSL 全体が終了した場合は、Windows イベントや VM エラーも確認してください。

これらの OS 制限と `/proc` 監視は Linux 以外の環境には適用されません。

<a id="verification"></a>

## 検証

```sh
node --test --test-concurrency=2 server/agent-memory.test.ts server/agent-clear.test.ts server/agentAcp.test.ts server/agentHost.test.ts server/agent-commands.test.ts
# slice 설치 환경에서만: 64MiB의 별도 scope 안에서 OOM을 발생시키는 제한된 통합 검사
MEW_TEST_MEMORY_SCOPE=1 node --test server/agent-memory.test.ts
```

実際のホストメモリを枯渇させないでください。擬似メモリ値を使い、AI・CLI のキャンセル、キュー保持、回復しきい値、自動継続、ユーザー中断、スケジュール自動タスクの一時停止を検証します。OS 側の検査では、スコープ所属、元引数の保持、64 MiB 制限下での OOM 終了を確認します。
