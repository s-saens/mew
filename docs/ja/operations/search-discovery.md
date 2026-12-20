---
title: "公開紹介ページとワークスペースの検索ポリシー"
description: "インストール済み Mew ワークスペースの noindex と robots レスポンス、および直接接続・開発・P2P アクセスにおける適用範囲を説明します。製品サイトの検索可視性計画と当時の評価記録へのリンクもまとめています。"
created: 2026-10-23
updated: "2026-10-29"
---

# 公開紹介ページとワークスペースの検索ポリシー

Mew ホストはドキュメント、コード、エージェントのためのワークスペースです。検索流入を目的とした公開の製品紹介ページと、インストール済みのワークスペースは区別して扱います。現在の公開一次情報は[公式リポジトリ README](https://github.com/s-saens/mew#readme)であり、Mewlink の役割は[プロジェクト紹介](../../../README.ja.md#open-it-from-another-device)およびドメイン決定（非公開 `mew-link/docs/decisions/0005-mewlink-domain-and-private-dashboard.md`）に従います。

<a id="current-workspace-policy"></a>

## 現在のワークスペースポリシー

[インデックス境界の決定](../../../.mew/docs/decisions/0057-workspace-search-indexing.md)に基づき、ホストからの直接 HTTP レスポンスおよび Vite 開発サーバーのレスポンスは `X-Robots-Tag: noindex, nofollow` を返します。HTML エントリーポイントにも同じ robots メタデータを含め、製品を説明するタイトルと説明文を設定します。P2P でも同じホスト HTTP 処理を使用し、転送ヘッダー一覧に `X-Robots-Tag` を保持します。インストール済みの HTML に robots メタデータを反映するには、新しい UI をビルドして適用する必要があります。

`GET /robots.txt` と `HEAD /robots.txt` は、`text/plain`、ステータス 200、`Cache-Control: no-cache` で次の内容を返します。

```text
User-agent: *
Allow: /
```

クローラーがページ側の `noindex` を読み取れるよう、クロール要求自体は許可しています。`Disallow: /` と `noindex` を併用すると、クローラーが `noindex` を確認できなくなる場合があります。これは [Google のインデックス登録ブロックに関するガイド](https://developers.google.com/search/docs/crawling-indexing/block-indexing)に基づいています。robots と noindex はクローラーが従う検索ポリシーであり、実際のアクセス制限は既存の[認証とファイル権限](security.md)によって強制されます。

ゲストに許可されたドキュメント・ファイルや未定義の SPA パスも、ホストのレスポンスポリシーに従います。ルーティング互換性のため、SPA の 200 フォールバックは維持しています。ブラウザーデモの既存 `noindex` もそのまま維持されます。別系統の中央サービスが提供する公開紹介ページ、ダッシュボード、デバイス接続ページ、および `app.mew.run` からのレスポンスは、このホストミドルウェアの対象外であるため別途確認してください。

製品紹介サイトの検索可視性計画は[事業運用ドキュメント](../../../.mew/docs/business/search-discovery.md)で、当時の評価結果は[調査記録](../../../.mew/docs/research/search-discovery-baseline.md)で管理しています。
