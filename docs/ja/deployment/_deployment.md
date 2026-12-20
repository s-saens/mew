---
title: "デプロイ"
created: "2026-09-11"
updated: "2026-10-29"
description: "セルフホストサーバー運用者向けに、ソースインストール、HTTPS、更新、バックアップ、復旧の手順を案内します。プロジェクトの公開手順や中央サービス運用手順は、別の保守ドキュメントで管理しています。"
상위파일: "../README.md"
---
# デプロイ

個人のパソコンに初めてインストールする場合は、[インストールガイド](../guides/getting-started.md)を参照してください。このページでは、セルフホストサーバー運用者向けにインストール、HTTPS、更新、復旧に関するガイドへのリンクをまとめています。

- [コンテナーデプロイ（Docker・Podman）](container.md): マルチアーキテクチャの `ghcr.io/s-saens/mew` イメージ、分離した Postgres を使う Compose 構成、ルートレス Podman
- [ネイティブサーバーインストール](native.md): 専用 OS ユーザー、HTTPS、systemd、バックアップ
- [デプロイ前後の確認事項](../operations/deployment.md)
- [アクセス・セキュリティ・復旧](../operations/MOC.md)

<a id="project-maintenance-procedures"></a>

## プロジェクト保守手順

Mew の公開担当者向けの[CLI リリース](../../../.mew/docs/operations/cli-release.md)、中央サービス運用者向けの Mewlink デプロイ（非公開 `mew-link/docs/operations/remote-central.md`）およびメールログインデプロイ（非公開 `mew-link/docs/operations/email-login.md`）は、プロジェクト内部のドキュメントで管理しています。一般のホストインストールと中央サービスは別のデプロイ対象であるため、各ドキュメントで実際の公開・適用・検証状況を確認してください。
