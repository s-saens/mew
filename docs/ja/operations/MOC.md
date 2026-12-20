---
title: "運用と復旧"
created: "2026-09-11"
updated: "2026-10-29"
description: "公開・共有前のセキュリティ要件、サーバーデプロイ時の確認事項、インストール場所とアクセス境界、エージェントのメモリ復旧への案内をまとめています。置き換え済みの DOM ブラウザー実験については過去の検証記録として区別しています。"
상위파일: "../README.md"
---
# 運用と復旧

実際の運用で繰り返し使用するチェックリストと復旧手順です。

| 必要な作業 | ドキュメント |
| --- | --- |
| 公開リリース・更新・デプロイ前後の確認 | [デプロイ運用手順書](deployment.md) |
| アカウント共有、ロール、ゲスト、デバイス取り消し、データ保持の確認 | [セキュリティ運用基準](security.md) |
| インストール場所、ポート、OS 実行境界の確認 | [アクセスモデル](access-model.md) |
| エージェントのメモリ制限設定、障害診断、作業再開 | [メモリ保護と復旧](agent-memory.md) |
| Windows 接続障害と WSLg クラッシュの診断 | [ユーザートラブルシューティング](../guides/troubleshooting.md) |

ロールと権限の基準は[セキュリティ](security.md)、設定値は[環境設定](../configuration/environment.md)、インストール手順は[デプロイ](../deployment/_deployment.md)でそれぞれ管理しています。

<a id="historical-verification-evidence"></a>

## 過去の検証記録

[DOM ブラウザー Google OAuth 実験](../../../.mew/docs/history/browser-dom-oauth.md)には、2026-09-11 時点の実行方法と検証条件を記録しています。現在のログインは[ログイン仮想デスクトップ](../../../.mew/docs/development/login-desktop.md)に従います。
