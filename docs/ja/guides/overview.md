---
title: "Mew スクリーンショットツアー"
description: "英語のサンプル画面を使って現在の Mew インターフェースを紹介します。既定のデスクトップワークスペース、独立したエージェントを持つ 8 つのプロジェクト、ドキュメントとコードの分割表示、Git レビュー、モバイルでのドキュメントと会話を収録しています。"
created: "2026-10-14"
updated: "2026-12-28"
상위파일: "MOC.md"
---

# Mew スクリーンショットツアー

Mew はファイル、ドキュメント、コード、AI エージェント、Git を 1 つのブラウザーワークスペースにまとめたツールです。1 つのプロジェクトから始めたり、複数のプロジェクトをデスクトップ上に広げたり、スマートフォンから作業を続けたりできます。以下の画面は、英語のサンプルコンテンツを用いた架空のプロジェクトを例にしています。

[Mew をインストール](getting-started.md) · [最初のプロジェクトを開く](first-steps.md) · [ユーザーガイド](MOC.md)

<a id="start-with-one-project"></a>

## 1 つのプロジェクトから始める

![Aurora テーマの Mew デスクトップワークスペースに表示された Atlas Web。プロジェクトファイル、レンダリングされたプロジェクトドキュメント、エージェント会話が並んでいる](../../assets/screenshots/desktop.png)

既定のデスクトップレイアウトでは、プロジェクトの移動、エディター、各種ツールにすぐ手が届きます。左側でファイルを選び、中央で編集し、Dock からエージェントや他のツールを開けます。上の画面では、Atlas Web のプロジェクトノートとエージェント会話が並んで表示されています。

Markdown は **Hotview** で開き、見出し、チェックリスト、表、コードブロックをレンダリング結果のまま編集できます。ソースを編集したいときは **Plain** に切り替えます。ファイルは自動保存され、Git コミットの記録は別の操作として行います。[ドキュメント編集](editor.md) · [プロジェクトとファイル](projects.md)。

<a id="follow-multiple-projects-at-once"></a>

## 複数プロジェクトを同時に進める

![マルチプロジェクトモードの Mew。Atlas Web、Orbit API、Studio UI、Beacon Docs、Pulse Analytics、Horizon Mobile、Nimbus Infra、Meadow Notes の 8 つの独立したエージェントパネルを表示](../../assets/screenshots/multi-project.png)

複数のプロジェクトを並行して進めたいときは、**レイアウト → マルチプロジェクトモード** を使います。この画面では、Web アプリ、API、デザインシステム、ドキュメントサイト、分析サービス、モバイルアプリ、インフラ、個人ノートの 8 つのプロジェクトが、それぞれ独立したエージェント会話と並んで表示されています。

各プロジェクトパネルには独自の Dock とツールがあります。**プロジェクトパネルを追加** でパネルを増やし、6 点ハンドルで位置を移動し、境界をドラッグしてサイズを変えられます。1 つの作業に広く画面を使いたいときは、シングルプロジェクトモードに戻せます。[デスクトップワークスペースモード](projects.md#desktop-workspace-modes) · [エージェント会話](terminal-agents.md)。

<a id="multi-agent-orchestration"></a>

## マルチエージェントのオーケストレーション

![3 つのプロジェクトの 11 セッションのうち、Orbit API のインデックス移行が承認を待っている画面](../../assets/screenshots/orchestration.png)

**エージェント** パネルでプロジェクトごとに **+** を押し、作業ごとにセッションを作成します。ここでは、あるエージェントがモバイル画面をテストする間に、別のエージェントがドキュメントのリンクを確認しています。**Index migration** を開くと、ステージング環境のデータベースを変更する前に承認依頼を確認できます。

<a id="keep-documents-beside-code"></a>

## ドキュメントとコードを並べて見る

![Aurora テーマの Mew で、Atlas Web のプロジェクトドキュメントと TypeScript ソースを並べて開き、ファイルエクスプローラーを表示した画面](../../assets/screenshots/split.png)

ドキュメントタブをエディターペインの端へドラッグすると、画面を分割できます。要件やチェックリスト、仕様メモを対象のコードの横に並べ、作業に合わせてペイン幅を調整できます。ドキュメントとソースファイルは同じプロジェクトフォルダーに置かれます。[エディターペインと分割表示](editor.md#editor-panes-document-tabs--split-view)。

<a id="review-changes-before-committing"></a>

## コミット前に変更を確認する

![Atlas Web のドキュメントの横に Mew の Git パネルを開き、4 つの変更ファイルを表示した画面](../../assets/screenshots/git.png)

Dock から **Git** を開くと、変更ファイルとコミット履歴を確認できます。変更ファイルを選んで差分を開き、エージェントの作業結果を確認したうえで、コミットに含めるファイルを選べます。過去のコミットを見たいときは **コミット履歴** に切り替えます。[Git レビューと選択コミット](projects.md#git-operations-panel)。

<a id="continue-from-your-phone"></a>

## スマートフォンから続きを進める

<br/>

<img src="../../assets/screenshots/mobile.png" alt="Mew のモバイルレイアウトで表示された Atlas Web のローンチ計画と下部 Dock" width="360">

<br/>

<img src="../../assets/screenshots/mobile-agent.png" alt="Mew のモバイルレイアウトで表示された Atlas Web のエージェント会話。英語のサンプル応答とメッセージ入力欄を表示" width="360">

<br/>

狭い画面でも同じファイルを閲覧・編集できます。画面全体を使って 1 つのパネルが表示され、下部の Dock からエディター、ファイル、エージェントなどのツールを切り替えます。

**エージェント** に切り替えれば、スマートフォンから会話を確認して追加の指示を送れます。別のデバイスからホストへ接続するには、**メニュー → Mewlink → デバイスを登録** を使って発行されたデバイスアドレスを開きます。接続中はホストがスリープせず、オンラインで Mew が起動している必要があります。[リモートアクセス](getting-started.md#remote-access) · [モバイル操作](editor.md#mobile-and-fullscreen)。

<a id="make-the-workspace-yours"></a>

## ワークスペースを自分好みに整える

ランタイムをインストールして認証すると、**エージェント** からランタイムを選んで会話を始められます。同梱のドキュメントスキルやコミットスキルは **スキル管理 → Mew** で確認できます。[ランタイム設定](../configuration/agent-runtimes.md) · [スキルと MCP](../configuration/agent-harness.md) · [エージェントの指針](project-setup.md)。

これらの画面では既定のテーマである **Aurora** を使い、**Mewpet** はオフにしています。フォント、テーマ、Dock の表示を変更したり、Mewpet を有効にしたりするには **設定** を開いてください。[外観](../configuration/appearance.md) · [Mewpet](../../../.mew/docs/features/appearance-accounts-operations/mewpet-assistant-conversations-and-controls.md)。

<a id="explore-other-workflows"></a>

## その他のワークフローを見る

| やりたいこと | ガイド |
| --- | --- |
| ドキュメントの共同編集、コメント、ゲスト共有を行う | [コラボレーションと共有](collaboration.md) |
| PDF を閲覧して注釈を付ける | [PDF 注釈](editor.md#reading-and-annotating-pdfs) |
| 実行中のプロジェクトを新しいタブで開く | [プロジェクトアプリタブ](browser.md) |
| ドキュメントにデータベーステーブルを追加する | [Postgres テーブル](database.md)（別途データベース接続が必要） |
| プロジェクトコマンドや定期タスクを実行する | [コマンドとスケジュール](commands.md) |

<a id="get-started"></a>

## はじめる

1. [お使いの OS 向けに Mew をインストール](getting-started.md)し、新規インストール時は管理者アカウントを作成します。
2. [最初のプロジェクトとドキュメントを開きます](first-steps.md)。
3. 日常的な操作は[ユーザーガイド](MOC.md)で、実装の詳細は[プロジェクトナレッジ](../../../.mew/docs/AGENT.md)で確認できます。
