---
title: "トラブルシューティング"
description: "ログイン、サーバー接続、編集、Git、エージェント、DB の問題について症状別の確認箇所をまとめ、Windows WSL のフリーズと WSLg の反復クラッシュを切り分けて原因調査・回避策・復旧方法を案内します。"
created: 2026-10-11
updated: "2026-10-15"
상위파일: "MOC.md"
---

まずは症状が出ている機能から確認してください。サーバーを再起動する前に、ファイルの保存状態と実行中のエージェント・ターミナル作業を確かめましょう。

| 症状 | 最初に確認すること | 詳細ガイド |
| --- | --- | --- |
| アドレスが開かない、または接続が切れる | サーバー PC の電源が入っているか、ローカルアドレスでも開けないか、サーバーの状態とログ | [実行と更新](getting-started.md#running-and-updating) |
| Mewlink にログインしたが Mew に入れない | デバイス登録に使う Mewlink アカウントと、接続先 Mew サーバーのローカルアカウントを混同していないか | [リモートアクセス](getting-started.md#remote-access) |
| フォルダー、ボタン、ファイルが表示されない、または読み取り専用になる | 機能権限、ファイルルール、**設定 → Dock** の表示設定 | [アカウントと権限](../configuration/accounts.md#my-account-and-account-management) |
| Markdown の表示エラーが出る | エラー通知の **ソースモードで開く** で現在の内容を確認する | [基本編集](editor.md#basic-editing) |
| 外部で編集したファイルが以前の内容に戻る | 同じファイルを開いている Mew エディターが古い内容を保存していないか確認し、エディターを閉じるか **Revert File** を使う | [実行と検証ルール](../../../.mew/docs/development/getting-started.md) |
| Git リポジトリが存在しないと表示される | 現在のプロジェクトフォルダー自体が Git リポジトリかどうか確認する。親や子のリポジトリは自動では開かれない | [Git パネル](projects.md#git-operations-panel) |
| エージェントが開かない、または認証に失敗する | 選択したランタイムのインストール、ログイン、モデル設定とパネルのエラー | [ランタイム設定](../configuration/agent-runtimes.md) |
| データベースが未設定と表示される | サーバーの `DATABASE_URL` と Postgres が起動しているか | [DB セットアップ](database.md#running-only-postgres-with-docker-compose-optional) |

<a id="when-wsl-freezes-or-disconnects"></a>

## WSL がフリーズする・切断されるとき

まず、Windows は正常に動いているか、WSL ターミナル自体も応答しないのか、mew の接続だけが切れたのかを切り分けてください。mew の実行中に起きたからといって、mew が WSL を落としたとは限りません。mew だけが切断された場合は、[サーバーの状態とログ](getting-started.md#running-and-updating)を確認してください。WSL 全体が応答しない場合は、Windows の WSL および VM のイベントも確認してください。

<a id="repeated-wslg-crashes"></a>

### WSLg の反復クラッシュ

WSLg は Windows 上に Linux の GUI アプリを表示するための WSL コンポーネントであり、mew とは別の仕組みです。`weston` や `rdp-backend.so` が繰り返しクラッシュしている場合、それは WSLg 側のエラーであり、mew との競合を示すものではありません。また、これらのログだけで WSL 全体のフリーズ原因を断定することもできません。ブラウザー経由で mew サーバー、ターミナル、エージェントを通常利用するうえで WSLg は不要です。

Ubuntu などの WSL ターミナルで、直近の GUI クラッシュとメモリ不足（OOM）による強制終了を分けて確認します。

```bash
journalctl -k -b --no-pager --grep='weston|rdp-backend'
journalctl -k -b -1 --no-pager --grep='oom-kill|Out of memory|Killed process'
tail -n 40 /mnt/wslg/stderr.log
```

`weston` が短い間隔で `signal 11` や `segfault` を出して終了と再起動を繰り返している場合は、WSLg の問題を疑ってください。WSLg 1.0.73.2 で同様の症状が [Microsoft WSL issue #41552](https://github.com/microsoft/WSL/issues/41552) に報告されています。メモリ不足の記録がある場合は、[エージェントメモリ保護](../operations/agent-memory.md)も確認してください。前回の起動ジャーナルが保持されていない場合や WSLg が無効な場合は、これらのログが取得できないことがあります。

<a id="workaround-when-not-using-linux-gui-apps"></a>

### Linux GUI アプリを使わない場合の回避策

Linux の GUI アプリを使わないのであれば、WSLg を無効化して同じ障害が再発するか比べてみてください。Windows ブラウザーからの mew 利用はそのまま続けられますが、これまで WSLg 経由で表示していた Linux GUI アプリは使えなくなります。この設定は **すべての WSL 2 ディストリビューションに適用されます**。

1. Windows PowerShell で次のコマンドを実行し、ユーザー設定を開きます。

   ```powershell
   notepad "$env:USERPROFILE\.wslconfig"
   ```

2. 既存ファイルのバックアップを取ったうえで、既存の `[wsl2]` セクションに `guiApplications=false` を追加します。同じキーがすでにある場合は値を変更してください。メモリ、スワップ、ネットワークなど他の設定はそのまま残し、`[wsl2]` セクションを重複して作らないでください。

   ```ini
   [wsl2]
   guiApplications=false
   ```

3. 作業内容を保存し、実行中のエージェント、ターミナル、Docker などのタスクを終わらせたあと、**ユーザー自身で** PowerShell から WSL をシャットダウンします。次のコマンドは実行中のすべての WSL ディストリビューションを終了します。

   ```powershell
   wsl --shutdown
   ```

4. Ubuntu など普段使っているディストリビューションを再度開き、いつもの手順で mew を起動します。設定ファイルを保存しただけでは、稼働中の WSLg はすぐには終了しません。

再起動後、同じ条件で障害が再発するかどうかを確認してください。フリーズが続く場合は WSLg が原因と決めつけず、[Microsoft の WSL 診断手順](https://learn.microsoft.com/en-us/windows/wsl/troubleshooting-guide)に沿って Windows と VM のログを収集してください。

GUI サポートを元に戻すときは、同じキーを `guiApplications=true` に変更するか追加したキーを削除し、ユーザー自身で WSL を再起動します。設定の意味、適用範囲、再起動の要否については、[Microsoft WSL 設定ドキュメント](https://learn.microsoft.com/en-us/windows/wsl/wsl-config)に従ってください。
