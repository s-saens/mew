---
title: "開発セットアップ"
description: "コントリビューター向けの前提条件、管理対象ブラウザーの準備、開発コマンド、検証手順、およびコントリビューション条件やリポジトリ固有のエージェント実行ルールへのリンクをまとめています。"
updated: "2026-12-08"
---

# 開発セットアップ

[インストールガイド](../guides/getting-started.md)の前提条件をインストールしたうえで、リポジトリルートから次のコマンドを実行します。

```bash
npm ci
npm run browsers:install  # Prepare Chromium for UI tests
npm run dev     # Private development UI, port 4999
npx tsc -b      # Type checks without an application bundle
npm test        # Caps Node test concurrency at 3 (override with MEW_TEST_CONCURRENCY)
npm run lint
npm run check:docs
```

独立した UI テストを実行するには Chromium が必要です。読み取り専用の準備状態確認には `npm run browsers:check` を使用します（[ブラウザーテスト前提条件](../../../.mew/docs/development/browser-dependencies.md)）。

サーバーは `dist/` を直接配信するため、アプリをビルドすると稼働中インスタンスの配信ファイルが変わります。ビルドやサーバー変更は、お使いの環境に合わせて適用してください。

変更を提出する前に[コントリビューション要件](contributing.md)を読んでください。実装契約とリポジトリ固有のエージェント実行ルールは[プロジェクト開発ルール](../../../.mew/docs/development/getting-started.md)にあります。プロジェクトドキュメントの起点は[エージェントエントリーポイント](../../../.mew/docs/AGENT.md)です。
