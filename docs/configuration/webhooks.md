# Set up webhook notifications

Sign in as the Mew owner. The server can send alerts while all Mew tabs are closed. Keep the server running. Browser notification permission is optional.

## Get a destination URL

Use a trusted HTTPS destination. Keep URLs, tokens and header values private. Alerts can include agent and project names.

- [Discord](https://support.discord.com/hc/en-us/articles/228383668-Intro-to-Webhooks) — In server settings, open Integrations → Webhooks. Create a webhook, select the channel and copy the webhook URL.
- [Slack](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks/) — Enable Incoming Webhooks for your Slack app. Add a webhook to the workspace, authorize the channel and copy the URL.
- [Google Chat](https://developers.google.com/workspace/chat/quickstart/webhooks) — In a browser, open the space’s Apps & integrations menu. Add a webhook, save it and copy the full link, including `key` and `token`.
- [Telegram](https://core.telegram.org/bots/tutorial) — Create a bot with @BotFather and send it a message. Replace `<TOKEN>` in `https://api.telegram.org/bot<TOKEN>/sendMessage`. For **Chat ID**, use the message’s `message.chat.id` from [getUpdates](https://core.telegram.org/bots/api#getupdates) or your bot’s existing update handler.
- [ntfy](https://docs.ntfy.sh/publish/) — Subscribe to a hard-to-guess topic. Enter `https://ntfy.sh/<topic>` with your topic name. For a private topic, enter the token without the `Bearer` prefix in **Secret / Bearer token**. Select **ntfy** explicitly for a custom host.
- **Generic JSON** — Use an endpoint that accepts JSON via HTTP POST. Read the event from `X-Mew-Event` and use `X-Mew-Delivery` to ignore duplicate deliveries. If you set a secret, compare `X-Mew-Signature-256` with `sha256=` followed by the hex HMAC-SHA256 of the raw request body using that secret.

## Add and test the webhook

1. Open **Settings → Notifications → Webhooks → Add webhook**.
2. Paste the URL. **Auto-detect** uses Generic JSON for unrecognized URLs. Choose the format manually if needed.
3. Select at least one event and choose **Save**. Leave the URL and secret blank when editing to keep the saved values.
4. Choose **Send test webhook** beside the saved destination. Check for the test message in the receiving channel.

## If alerts are missing

Open **Recent deliveries** to check the last 10 results. For HTTP 401 or 403, check the token and posting permissions. For HTTP 408, 429, 5xx or network errors, Mew tries up to three times in total.

If the test succeeds, check that the webhook is enabled and the event is selected. If either the global or individual away-only option is on, Mew skips automatic delivery while any Mew window for your account is visible and focused.
