---
title: "ユーザーガイド"
created: "2026-09-11"
updated: "2026-12-20"
description: "インストール後のドキュメント、ファイル、Git、エージェント、コラボレーション、ホストブラウザーの各ガイドをまとめています。画面、言語、スキルの追加設定も案内します。"
상위파일: "../README.md"
---

# ユーザーガイド

[English](../../guides/MOC.md) · [한국어](../../ko/guides/MOC.md) · **日本語** · [简体中文](../../zh-CN/guides/MOC.md)

目的に合わせて必要なガイドを選んでください。

<a id="getting-started"></a>

## はじめに

- [なぜ Mew なのか](../why-mew.md)
- [Mew の概要とスクリーンショットツアー](overview.md)
- [インストール](getting-started.md)
- [最初のプロジェクトとドキュメントを開く](first-steps.md)

Mew は Linux、macOS、Windows（WSL 2 またはネイティブ x64）、Android Termux、Docker / Podman で動作します。

<a id="documents-and-projects"></a>

## ドキュメントとプロジェクト

| やりたいこと | ガイド |
| --- | --- |
| フォルダーを開く、プロジェクトを切り替える、ファイルを閲覧する、Git を使う、タスクを管理する | [プロジェクトとファイル](projects.md) |
| Markdown、コード、表、添付ファイル、PDF を編集・自動保存する | [エディター](editor.md) |
| Documents を接続し、既定の指針を設定してエージェントを案内する | [プロジェクト設定](project-setup.md) |
| 共同編集、コメント、メンション、ゲスト共有を行う | [コラボレーションと共有](collaboration.md) |
| ファイル名や内容を検索・置換する | [検索](../configuration/search.md) |

<a id="execution-and-automation"></a>

## 実行と自動化

- [ターミナル、AI エージェント、会話、タブ](terminal-agents.md)
- [コマンドボタン、スケジュール実行、システムリソース](commands.md)
- [Postgres テーブル、ドキュメント DB、読み取り専用参照](database.md)

<a id="remote-access-and-previews"></a>

## リモートアクセスとプレビュー

| やりたいこと | ガイド |
| --- | --- |
| スマートフォンや別の PC のブラウザーから Mew を開く | [Mewlink、Tailscale、Cloudflare Tunnel](getting-started.md#remote-access) |
| プロジェクトのアプリやプロバイダーのログイン画面を開く | [プロジェクトアプリタブ](browser.md) |

<a id="settings-and-troubleshooting"></a>

## 設定とトラブルシューティング

| 必要なこと | ガイド |
| --- | --- |
| テーマ、フォント、Dock、キーボードショートカット、通知、アカウントを変更する | [設定](../configuration/MOC.md) |
| AI ランタイムをインストール・認証してモデルを選択する | [エージェントランタイム](../configuration/agent-runtimes.md) |
| 標準ドキュメントスキル、カスタムスキル、MCP を管理する | [スキルと MCP](../configuration/agent-harness.md) |
| Documents の接続、エージェントの既定の指針、応答言語を変更する | [プロジェクト設定](project-setup.md) |
| 接続、ログイン、編集、WSL の問題を切り分ける | [トラブルシューティング](troubleshooting.md) |
| 共有前に権限とセキュリティを確認する | [セキュリティ](../operations/security.md) |
