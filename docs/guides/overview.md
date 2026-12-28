---
title: "Mew screenshot tour"
description: "Tours the current Mew interface with English example screens: the default desktop workspace, eight projects with separate agents, split documents and code, Git review, and mobile documents and conversations. Includes capture settings and fixture boundaries."
created: "2026-10-14"
updated: "2026-12-28"
상위파일: "MOC.md"
---

# Mew screenshot tour

Mew brings your files, documents, code, AI agents, and Git into a browser workspace. Start with one project, spread several projects across a desktop, or continue from your phone. These screens follow fictional projects with English example content.

[Install Mew](getting-started-en.md) · [Open your first project](first-steps.md) · [User guides](MOC.md)

## Start with one project

![Atlas Web in Mew's Aurora desktop workspace, with project files, a rendered project document, and an agent conversation](../assets/screenshots/desktop.png)

The default desktop layout keeps project navigation, the editor, and tools within reach. Select a file on the left, work in the center, and open an agent or another tool from the Dock. Here, Atlas Web's project notes and agent conversation share the screen.

Markdown opens in **Hotview**, where you edit headings, checklists, tables, and code blocks as they render. Switch to **Plain** to edit the source. Files save automatically; recording a Git commit remains a separate action. [Document editing](editor.md) · [Projects and files](projects.md).

## Follow multiple projects at once

![Mew in multi-project mode with eight independent agent panels for Atlas Web, Orbit API, Studio UI, Beacon Docs, Pulse Analytics, Horizon Mobile, Nimbus Infra, and Meadow Notes](../assets/screenshots/multi-project.png)

Use **Layout → Multi-project mode** when several projects need attention. This board shows eight projects, each with its own agent conversation: a web app, API, design system, documentation site, analytics service, mobile app, infrastructure, and personal notes.

Each project panel has its own Dock and tools. Add panels with **Add project panel**, move them with the six-dot handle, and resize their boundaries. Return to single-project mode when you want more room for one task. [Desktop workspace modes](projects.md#desktop-workspace-modes) · [Agent conversations](terminal-agents.md).

## Multi-agent orchestration

![Eleven agent sessions across three projects, with the Orbit API index migration awaiting approval](../assets/screenshots/orchestration.png)

Open **Agents** and use **+** under a project to start a session for each task. Here, one agent tests the mobile layout while another checks documentation links. Open **Index migration** to review the pending request before the staging database changes.

## Keep documents beside code

![Atlas Web's project document and TypeScript source open side by side in Mew, with the file explorer and Aurora theme](../assets/screenshots/split.png)

Drag a document tab to an editor pane's edge to split the view. Keep a requirement, checklist, or explanation beside the code it describes, then resize the panes to suit the task. Documents and source files use the same project folder. [Editor panes and split view](editor.md#editor-panes-document-tabs--split-view).

## Review changes before committing

![Atlas Web's document alongside Mew's Git panel showing four changed files](../assets/screenshots/git.png)

Open **Git** from the Dock to inspect changed files and commit history. Select a changed file to open its diff, check an agent's work, and choose the files to include in a commit. Switch to **Commit history** to review earlier commits. [Git review and selective commits](projects.md#git-operations-panel).

## Continue from your phone

<br/>

<img src="../assets/screenshots/mobile.png" alt="Atlas Web's launch plan in Mew's mobile layout, with the bottom Dock" width="360">

<br/>

<img src="../assets/screenshots/mobile-agent.png" alt="An Atlas Web agent conversation in Mew's mobile layout, with English example responses and the message composer" width="360">

<br/>

Read and edit the same files from a narrow screen. One panel fills the available space, and the bottom Dock switches between the editor, files, agents, and other tools.

Switch to **Agents** to review a conversation and send a follow-up from your phone. To connect to your host from another device, use **Menu → Mewlink → Register device** and open the resulting device address. The host must stay awake, online, and running Mew. [Remote access](getting-started-en.md#remote-access) · [Mobile controls](editor.md#mobile-and-fullscreen).

## Make the workspace yours

Choose a runtime in **Agents** to start a conversation after installing and authenticating it. Open **Skills management → Mew** to inspect the included documentation and commit skills. [Runtime setup](../configuration/agent-runtimes.md) · [Skills and MCP](../configuration/agent-harness.md) · [Agent instructions](project-setup.md).

These screens use **Aurora**, the default theme, with **Mewpet** turned off. Open **Settings** to change fonts, the theme, and Dock controls or to enable Mewpet. [Appearance](../configuration/appearance.md) · [Mewpet](../../.mew/docs/features/appearance-accounts-operations/mewpet-assistant-conversations-and-controls.md).

## Explore other workflows

| Task | Guide |
| --- | --- |
| Coedit documents, comment, and share with guests | [Collaboration and sharing](collaboration.md) |
| Read and annotate a PDF | [PDF annotation](editor.md#reading-and-annotating-pdfs) |
| Open a running project in a new tab | [Project app tabs](browser.md) |
| Add database tables to documents | [Postgres tables](database.md), which require a separate database connection |
| Run project commands and recurring tasks | [Commands and schedules](commands.md) |

## Get started

1. [Install Mew for your operating system](getting-started-en.md) and create the administrator account on a fresh installation.
2. [Open your first project and document](first-steps.md).
3. Find everyday controls in the [user guides](MOC.md) and implementation details in [project knowledge](../../.mew/docs/AGENT.md).

## Capture details

Captured on **2026-12-28** with Playwright Chromium in isolated browser contexts. The Mew demo ran offline with in-memory example projects, files, Git history, agent responses, and session data. All visible example content is in English. The conversations illustrate the interface; no live model requests or operating-system commands were run for them. No private accounts, files, conversations, or secrets are included.

| Screens | Browser viewport | Device scale factor |
| --- | --- | --- |
| Default desktop, split editor, Git | 1728 × 1080 | 1.5 |
| Eight-project board | 2560 × 1440 | 1.5 |
| Multi-agent orchestration | 1440 × 680 | 2 |
| Mobile document and agent | 430 × 932 | 2 |

Mobile captures use browser emulation, not a physical phone. These images document example layouts; they do not establish provider execution, remote connectivity, or physical-device compatibility. Layouts can vary with screen size, settings, and version.
