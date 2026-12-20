---
title: "外部 local-sprites MCP 接続"
description: "Mew とは別プロジェクトの local-sprites を MCP で接続し、画像専用モデルで代表画像を生成・選択してからアニメーション作成や任意の Mewpet 登録へ進む手順と、再利用・配布の境界を説明します。"
created: 2026-10-19
updated: 2026-10-19
상위파일: "agent-harness.md"
---

# 外部 local-sprites MCP 接続

`local-sprites` は、Mew とは別のオープンソースツールです。生成コード、Python 依存パッケージ、モデルの重みファイルは Mew の配布物に含まれません。他の MCP クライアントからも再利用でき、インストール・モデル・生成・検証の手順は別プロジェクト側の `README.md` で管理されています。この方針は [Decision 0021](../../../.mew/docs/decisions/0021-external-local-sprites.md) に従います。

<a id="connect-to-codex"></a>
## Codex への接続

現在のツールソースは `/home/saens/dev/local-sprites` にあり、インストール済みモデル、仮想環境、作業データは `~/.local/share/mew-sprites` に配置されています。既存のデータは再ダウンロードせずにそのまま保持されます。新規インストール時の既定データ保存先は `~/.local/share/local-sprites` です。

以下は、Mew の稼働中 `DATA_DIR` が `/home/saens/dev/mew/.data` である現在のインストール環境での実行例です。別の環境では、ソース・Python・データ・スキンディレクトリのパスを実際の絶対パスに置き換えてください。保存先の仕様は [Mew のデータ保存先](../../../.mew/docs/development/architecture.md#server-state-files-data)を確認してください。

```bash
"$HOME/.local/share/mew-sprites/venv/bin/python" \
  /home/saens/dev/local-sprites/register_mcp.py \
  --runtime codex \
  --python "$HOME/.local/share/mew-sprites/venv/bin/python" \
  --sprites-home "$HOME/.local/share/mew-sprites" \
  --skins-dir /home/saens/dev/mew/.data/mewpet/skins
```

旧パスから既存の `local-sprites` 項目を移行する場合は `--replace` を付けてください。他の MCP 項目は保持されます。登録作業に Mew のソースチェックアウトや Node.js は不要です。他のクライアントで使う場合は、`--print-config` で出力した stdio 設定をクライアントの形式に合わせて登録してください。Mewpet への登録が不要な場合は `--skins-dir` を省略できます。

<a id="use-in-chat"></a>
## チャットでの使い方

登録後、Mew で新しい Codex チャットを開き、`local_sprite_status` でインストール状況、GPU、登録パスを確認します。指示の例は次のとおりです。**「添付した画像を参考に Mewpet を描いてください。待機・歩行・つかまれ状態のアニメーションを作って結果を見せてください。」**参考画像は任意で、エージェントが参照できるローカルパスとして指定します。

エージェントはまず、`generate_character` で画像専用モデルを使って代表画像を生成し、`get_sprite_job` と `preview_character` で結果を表示します。代表画像のみを依頼した場合はここで完了します。ユーザーが画像を選ぶと、該当する `character_job_id` または選択画像のローカルパスを `generate_sprites` に渡してアニメーションを生成し、`preview_sprites` で確認します。生成の完了はファイル出力が整った状態を示すものであり、画像の造形やアニメーション品質は実際の出力を見て確認する必要があります。モーション生成は現在実験的な機能であり、見た目の崩れ、意図しない物体の混入、ループの不自然さといった未解決の課題が残っているため、元フレームと GIF を必ず目視で確認してください。

登録を依頼すると、`install_sprite_skin` が指定の `<DATA_DIR>/mewpet/skins` にスキンを追加します。その後、**設定 → Mewpet** から選択できます。[スキン形式](../../../.mew/docs/features/appearance-accounts-operations/mewpet-mascot-notifications-and-breaks.md#registering-skins-from-files)の仕様は Mew 側で管理されており、生成ツールのインストールや接続のために Mew をビルド・再起動する必要はありません。
