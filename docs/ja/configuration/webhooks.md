# Webhook 通知の設定

Mew のオーナーアカウントでログインします。Mew のタブをすべて閉じても、サーバーが稼働していれば通知を送信できます。ブラウザーの通知権限は不要です。

## 送信先 URL の取得

信頼できる HTTPS の送信先を使い、URL、トークン、ヘッダーの値は非公開にしてください。通知にはエージェント名やプロジェクト名が含まれる場合があります。

- [Discord](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks) — サーバー設定から連携サービス → ウェブフックを開きます。ウェブフックを作成し、チャンネルを選んで URL をコピーします。
- [Slack](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) — Slack アプリの Incoming Webhooks を有効にします。ワークスペースに Webhook を追加し、チャンネルへの投稿を許可して URL をコピーします。
- [Google Chat](https://developers.google.com/workspace/chat/quickstart/webhooks) — ブラウザーでスペースの「アプリと統合」を開きます。Webhook を追加して保存し、`key` と `token` を含むリンク全体をコピーします。
- [Telegram](https://core.telegram.org/bots/tutorial) — @BotFather でボットを作成し、そのボットにメッセージを送ります。`https://api.telegram.org/bot<TOKEN>/sendMessage` の `<TOKEN>` をボットのトークンに置き換えます。[getUpdates](https://core.telegram.org/bots/api#getupdates) の応答か、既存のボットが受信した更新情報で、そのメッセージの `message.chat.id` を確認して「Chat ID」に入力します。
- [ntfy](https://docs.ntfy.sh/publish/) — 推測しにくい名前のトピックを購読し、`https://ntfy.sh/<topic>` にトピック名を指定します。非公開トピックの場合は「シークレット / Bearer トークン」に接頭辞 `Bearer` を除いたトークンを入力します。独自のホストでは形式に「ntfy」を指定します。
- **汎用 JSON** — HTTP POST で JSON を受け取れる URL を使います。`X-Mew-Event` でイベントを確認し、`X-Mew-Delivery` で重複を除きます。シークレットを設定した場合は、その値を鍵として受信したリクエスト本文を加工せずに HMAC-SHA256 を計算します。16 進数の計算結果の先頭に `sha256=` を付けて `X-Mew-Signature-256` と照合します。

## Webhook の追加とテスト

1. 「設定 → 通知 → Webhook 配信 → Webhook を追加」を選びます。
2. URL を貼り付けます。「自動判別」で識別できない URL には汎用 JSON を送信します。必要に応じて形式を選びます。
3. イベントを 1 つ以上選んで「保存」を押します。編集時に URL とシークレットを空欄にすると、保存済みの値を維持できます。
4. 保存した送信先の横にある「テスト送信」を押し、チャンネルにテストメッセージが届くことを確認します。

## 通知が届かない場合

「最近の配信履歴」で直近 10 件の結果を確認します。HTTP 401 または 403 の場合はトークンと投稿権限を確認してください。HTTP 408、429、5xx またはネットワークエラーの場合、初回を含めて最大 3 回送信を試みます。

テストに成功したら、Webhook が有効で該当するイベントを選択しているか確認してください。全体設定か個別設定で離席時のみ送信するように設定すると、同じアカウントの Mew ウィンドウがいずれかの端末で表示され、フォーカスがある間は自動送信をスキップします。
