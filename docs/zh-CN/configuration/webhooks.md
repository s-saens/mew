# 设置 Webhook 通知

使用 Mew 所有者账号登录。只要服务器保持运行，关闭所有 Mew 标签页后仍可发送通知。无需授予浏览器通知权限。

## 获取接收地址

使用可信的 HTTPS 地址。请勿公开 URL、令牌和请求头的值。通知可能包含智能体名称和项目名称。

- [Discord](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks) — 在服务器设置中打开「集成 → Webhook」。创建 Webhook，选择频道并复制 Webhook URL。
- [Slack](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) — 为 Slack 应用启用 Incoming Webhooks。将 Webhook 添加到工作区，授权向频道发送消息，然后复制 URL。
- [Google Chat](https://developers.google.com/workspace/chat/quickstart/webhooks) — 在浏览器中打开聊天室的「应用和集成」菜单。添加并保存 Webhook，复制包含 `key` 和 `token` 的完整链接。
- [Telegram](https://core.telegram.org/bots/tutorial) — 通过 @BotFather 创建机器人，并向新机器人发送一条消息。将 `https://api.telegram.org/bot<TOKEN>/sendMessage` 中的 `<TOKEN>` 替换为机器人令牌。从 [getUpdates](https://core.telegram.org/bots/api#getupdates) 的响应或机器人现有的更新处理程序中获取该消息的 `message.chat.id`，填入「Chat ID」。
- [ntfy](https://docs.ntfy.sh/publish/) — 订阅名称难以猜测的主题，在 `https://ntfy.sh/<topic>` 中填入主题名称。如果使用私有主题，请在「密钥 / Bearer 令牌」中输入令牌，省略 `Bearer` 前缀。如果使用自定义主机，请手动选择「ntfy」格式。
- **通用 JSON** — 使用能通过 HTTP POST 接收 JSON 的地址。从 `X-Mew-Event` 读取事件，根据 `X-Mew-Delivery` 过滤重复推送。如果设置了密钥，请使用该密钥对原始请求体计算 HMAC-SHA256。在十六进制结果前加上 `sha256=`，再与 `X-Mew-Signature-256` 比较。

## 添加并测试 Webhook

1. 选择「设置 → 通知 → Webhook 推送 → 添加 Webhook」。
2. 粘贴 URL。对于「自动识别」无法识别的地址，Mew 会发送通用 JSON。必要时可手动选择格式。
3. 至少选择一个事件，然后点击「保存」。编辑时将 URL 和密钥留空即可保留原值。
4. 点击已保存的接收地址旁的「发送测试」，确认接收频道是否收到测试消息。

## 收不到通知时

打开「最近推送记录」查看最近 10 次推送结果。遇到 HTTP 401 或 403 时，请检查令牌和发送消息的权限。遇到 HTTP 408、429、5xx 或网络错误时，Mew 最多尝试 3 次，含首次发送。

如果测试成功，请检查 Webhook 是否已启用，以及是否选中了对应事件。如果全局设置或单个 Webhook 启用了仅在离开时发送的选项，只要同一账号有任一 Mew 窗口可见且处于焦点状态，Mew 就会跳过自动推送。
