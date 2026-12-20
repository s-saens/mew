# Why Mew?

**English** · [한국어](ko/why-mew.md) · [日本語](ja/why-mew.md) · [简体中文](zh-CN/why-mew.md)

Imagine you spot a bug on the train. You open your home computer’s Mew workspace on your phone, add a reproduction case to a Markdown checklist, and ask an agent to write a failing test. By the time you sit down at your desk, you can open the same conversation and inspect the diff.

That’s the idea behind **My Easy Workspace**. The project lives on one machine you control. Any browser that can reach it gives you a place to work.

## Your notes are part of the project

A release checklist can live in the same Git repository as the code it describes. In Hotview, you can edit the rendered Markdown directly, check off tasks, follow links between notes, and update tables. Switch to Plain to see the source. Both views edit the same file, so you can also open it in another editor.

When a step needs work, type `/ai` and press Space beside it. Try asking “Check this command against the install script and fix the example.” Mew saves your edits and gives the agent the file path and cursor position. Hotview also includes nearby text. With write access, the agent can edit the very file you have open. You can review the diff before committing.

[Ask at the cursor](guides/editor.md#ask-at-the-cursor) · [Review changes in Git](guides/projects.md#git-operations-panel)

## One setup serves all your devices

The file tree, editor, terminal, Git tools, and agent panels come with Mew. Configure your agent runtime on the host once. On another device, open the workspace in a browser. There’s no second checkout to sync or set of editor plugins to rebuild.

Even an Android phone can **host** Mew through Termux. If you prefer a computer, use Linux, macOS, Windows, or WSL 2. The host needs to stay awake and online for remote work.

[Mewlink](../README.md#open-it-from-another-device) helps your browser connect directly to the host without a domain or port forwarding. You register the host with Mewlink and sign in to the workspace with your local Mew account. If your network blocks direct connections, see the [remote access options](guides/getting-started-en.md#remote-access), including Tailscale and Cloudflare Tunnel.

## Closing the browser leaves the agent at work

Agent sessions run on the host. Close your laptop while an agent works on a separate server and you can check its progress later from your phone.

Mew can also handle two interruptions while you’re away.

- **Usage limits.** When a recognized limit includes a reset time, Mew schedules a continuation one minute after that time, ahead of the remaining queue. Without a reset time, the queue waits for you. [Scheduling rules](../.mew/docs/decisions/0265-scheduled-queue-slots-and-usage-limit-continuation.md)
- **Low memory.** On supported hosts, Mew pauses the queue during memory pressure. After recovery, it resumes the interrupted AI task first. It leaves shell commands for you to rerun. [Memory protection and OS requirements](operations/agent-memory.md)

## See both sides of a change

A change to an API often means updating its client and documentation too. In [multi-project mode](guides/projects.md#desktop-workspace-modes), you can keep all three repositories visible. Give each panel its own agent, or keep the API diff open beside the client tests and the migration guide. Each project keeps its own working directory and conversations.

You coordinate the work today. Automatic orchestration across agents is planned.

## How the editor handles long documents

Hotview caches Markdown blocks and renders detailed content around the visible part of the page. That keeps the browser from rebuilding every paragraph as you type.

In a [recorded editor benchmark](../.mew/docs/research/hotview-pretext-performance.md), a synthetic 5,000-paragraph Markdown file (1.13 MB) took about one second to open in Hotview. JavaScript work averaged 38 ms per keystroke in Hotview and 6.2 ms in Plain. This was one Chromium run on Linux with networking and autosave mocked. The per-key figures measure script time only.

## Try it with a project you know

[Install Mew](../README.md#get-started), open a familiar repository, and ask an agent to check one paragraph of its README against the code. You can see the document, the conversation, and the resulting changes in one window.

Mew is [source-available](../README.md#license). Personal use and internal business use are permitted. Resale and paid hosting require a separate commercial license.
