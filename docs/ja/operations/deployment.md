---
title: "mew デプロイ運用手順書"
created: 2026-09-04
updated: 2026-10-30
description: "Mew 運用者が変更適用の前後に確認すべきネイティブ構成、OS ユーザー、Mewlink/HTTPS エントリーポイント、バックアップ、権限、ワークスペース検索除外のチェック項目に加え、Tailscale プロキシ転送先の診断、macOS 障害診断、再試行時の制約を定義します。"
---

サポート対象のネイティブおよびコンテナーデプロイの境界は、[ADR 0111](../../../.mew/docs/history/decisions/0111-mew-native-deployment-and-supervisor.md) と [ADR 0231](../../../.mew/docs/decisions/0231-unified-release-and-self-update-architecture.md) で定義しています。実際のインストール、systemd、Compose コマンドの正式な手順は、コードと同じコミットで更新される[ネイティブサーバーデプロイ](../deployment/native.md)および[コンテナーデプロイ](../deployment/container.md)に記載しています。このドキュメントには、Mew 運用者が繰り返し確認すべき項目だけを残しています。ソースフォルダーを移動する場合は、[リポジトリ配置場所の変更](project-location.md)に従ってください。

<a id="before-public-exposure"></a>

## 外部公開前の確認

- サポート対象の[ネイティブ](../deployment/native.md)または[コンテナー](../deployment/container.md)構成（`ghcr.io/s-saens/mew` と分離された Postgres を使う `compose.yaml`）であることを確認します。ネイティブ開発では、`npm run db:up` が `compose.yaml` の `postgres` サービスのみを起動します。
- mew は非管理者の専用 OS ユーザー（コンテナーでは非 root の `mew` ユーザーまたは明示的なホスト UID:GID）で実行します。`MEW_WORKSPACE` にはそのユーザーがアクセスしてよいプロジェクトだけを置き、ホームディレクトリ全体、本番シークレット、他サービスのデータは含めないでください。
- ホストのバインドがループバック（ネイティブでは `MEW_BIND=127.0.0.1`、コンテナーではホスト側ポートマッピング `127.0.0.1:5000:5000`）であることを確認し、外部ファイアウォールで mew ポートを開放しないでください。公開エントリーポイントには Mewlink または HTTPS プロキシ・トンネルを使用します。Mewlink の検証と適用範囲は[デバイス登録と直接接続](../../../.mew/docs/development/remote-access.md)に従います。
- プロキシが元の Host ヘッダーと `X-Forwarded-Proto: https` を転送し、すべての WebSocket アップグレードを中継することを確認します。mew は専用ホスト名の `/` のみで配信してください。
- 初回オーナーアカウントの仮パスワードは安全な経路で渡し、初回ログイン時に変更されたことを確認します。マネージャーおよびオーナーアカウントの人数は最小限に抑え、読み取り専用の共有にはメンバーアカウントではなくゲストパスルールを使用してください。
- `config.env`、`MEW_DATA_DIR`、ワークスペース、および `/db` 利用時の Postgres について、復元可能なバックアップがあることを確認します。

<a id="before-and-after-applying-changes"></a>

## 変更適用の前後確認

- 現在のコミット、状態、バックアップ完了時刻を記録し、作業ツリーがクリーンな状態でのみ fast-forward 更新を行います。
- 個人向けの `./mew start` インストールでは、ヘッダーの **Mew を更新** から `origin/main` との先行・遅延を確認し、非表示の tmux セッションで同じ CLI 更新を実行します。成功すると新しいサーバーの応答後にページが自動更新されます。ブランチ分岐や作業ツリーの競合は `--ff-only` 失敗のまま維持され、自動マージ、stash、reset は行われません。
- 新しい依存関係をインストールしたら、テストとビルドを完了させてからスーパーバイザーを一度再起動します。プロセスマネージャーは 1 つだけ使用してください。systemd へ切り替える前に、個人用の `./mew` バックグラウンドプロセスを停止してください。
- 公開ドメイン上でログイン、パスワード変更、自動保存、共同編集 WebSocket を確認します。マネージャー・オーナー用ターミナルの確認は、制限付きのテストアカウントのみで行ってください。
- [検索ポリシー](search-discovery.md)に従い、ホストの HTML・ファイルに対する `noindex` とテキスト形式の robots レスポンスを確認します。公開用の製品紹介ページのインデックス状況は、該当サイト側で別途確認してください。
- 障害が起きたら、まずスーパーバイザーのログを確認します。アプリクローンを正常なコミットへ戻して再ビルド・再起動できますが、ワークスペースや `MEW_DATA_DIR` の削除・初期化でロールバックしないでください。

<a id="diagnosing-tailscale-access-failures"></a>

## Tailscale 接続障害の診断

`tailscale serve status` の出力を、実際の Mew リスナー（Linux では `ss -ltnp`）および[サーバー設定](../configuration/environment.md)のポートと比較してください。ループバック上のサーバーが正常でも、Serve が古いポートに転送していると Tailscale 経由で到達できません。

1. `http://127.0.0.1:5000/api/auth/me` にリクエストを送ります（`5000` は実際の Mew ポートに置き換えてください）。ログイン前でも JSON が返ることを確認します。
2. ローカル応答は正常なのに HTTPS プロキシ先が誤っている場合は、`tailscale serve --bg --https=443 http://127.0.0.1:5000` で該当リスナーだけを更新します。無関係な Serve リスナーを消さないよう、`tailscale serve reset` は使用しないでください。
3. 表示された HTTPS アドレス経由で `/` と `/api/auth/me` にリクエストを送り、さらに別の tailnet デバイスからブラウザーログインと WebSocket を確認します。ホスト自身からのリクエストだけでは、別デバイスの Tailscale 接続やアクセスポリシーは検証できません。

Mew 本体はループバックにバインドしたままにしてください。プライベートな `http://<tailscale-ip>:5000` エンドポイントが明示的に必要な場合は、`tailscale serve --bg --tcp=5000 tcp://127.0.0.1:5000` で tailnet 内の TCP 転送を追加します。セキュアコンテキストが必要なブラウザー機能のため、通常は HTTPS アドレスを優先してください。プロキシ設定の修正に Mew の再起動は不要です。インストールと HTTPS の前提条件は[Tailscale セットアップガイド](../guides/getting-started.md#2-tailscale)に従ってください。

<a id="diagnosing-macos-agent-and-terminal-failures"></a>

## macOS のエージェント・ターミナル障害診断

- まず同じ CLI と tmux が通常のターミナルで動作するか比較します。Web ターミナルだけが空白になる場合は、サーバーログで `[mew:tmux]` と `posix_spawnp failed` を確認してください。PTY ヘルパーファイルの権限修正と確認手順は[実行と更新](../guides/getting-started.md#running-and-updating)に従います。
- ACP の `Falling back from WebSockets to HTTPS` や `Connection refused` を調査する際は、プロバイダー接続とブラウザー→mew 接続を切り分けてください。mew は ACP アダプターと stdio で通信するため、これらのメッセージだけで公開プロキシの WebSocket アップグレード問題とは断定しないでください。
- mew を起動した環境や CLI の設定ファイルに HTTP(S)/ALL_PROXY 設定が残っていないかローカルで確認します。Codex の場合は `CODEX_HOME`（既定: `~/.codex`）配下の `.env` も確認してください。プロキシのアドレスや認証情報はドキュメントや共有ログに転記しないでください。必要なプロキシまで一律に消すのではなく、設定と実際のリスナーを突き合わせて判断してください。

<a id="container-boundaries"></a>

## コンテナーの境界

コンテナー化されたアプリのデプロイは [ADR 0231](../../../.mew/docs/decisions/0231-unified-release-and-self-update-architecture.md) と[コンテナーデプロイ](../deployment/container.md)に従います。`compose.yaml` で PostgreSQL を分離し、Mew を非 root ユーザーで動かし、`/data` と `/workspace` を明示的に永続化し、ホストポートは `127.0.0.1` にバインドしたうえで Mewlink、Tailscale、または TLS リバースプロキシの背後に置いてください。Mew コンテナーイメージの中に PostgreSQL を組み込んだり、`/` や無関係なホストシークレットを `/workspace` にマウントしたりしないでください。
