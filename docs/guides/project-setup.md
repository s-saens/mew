---
title: "Connect project documentation and configure automatic agent guidance"
created: 2026-09-16
updated: "2026-12-02"
description: "Explains project documentation and default project-setting skill setup, per-account instructions, and per-message Build/Deploy authorization and precedence. Links project Build/Deploy action configuration and covers guidance priority, preservation, verification, tests, wiki description defaults, Git, and session lifetime."
상위파일: "MOC.md"
---

This guide explains how to connect a project's documentation folder or configure instructions for the agent to reference every time. If a folder is already open, start with the settings that match your goal.

| What to change | Where to start | Scope |
| --- | --- | --- |
| Documents location and document creation | Right-click the **Documents** toggle in the file explorer → **Agent guidance and document settings** | Current project (owner) |
| Project build/deploy buttons, variants, and result access | Project **Build** or **Deploy**, then edit or discover actions | Current project |
| Build verification and deployment for the next request | **Build** and **Deploy** icons to the right of the CLI command-mode toggle | Current agent tab; captured per message |
| Git, code quality, tests, documentation, and additional instructions | **Default instructions** gear at the top of the agent panel → **Mew global instructions** | All projects for the signed-in Mew account |
| Model congestion retry interval and count | Same window → **Mew global instructions** | All ACP conversations for the signed-in Mew account |
| Project-specific instructions and automatic guidance on/off | Same window → **Current project** | Current project (owner) |
| Documentation skills and MCP servers | Book and plug buttons at the top of the agent panel | Check by source in [Skills and MCP management](../configuration/agent-harness.md) |

Documentation skills are provided as Mew default skills, so you do not need to copy them into each project. User-specified languages and existing file languages take priority; the default language for new documents is set under **Settings → Language → Documents & instructions**, which follows the response language unless changed. See [ADR 0155](../../.mew/docs/history/decisions/0155-mew-project-agent-context.md) for the design rationale.

## Set up project actions with an agent

The default `/mew-project-setting` skill configures [Build and Deploy actions](commands.md#build-and-deploy-a-project), useful result links or downloads, and project documentation from your concept and feature specification. It defaults to writing or updating affected tests before implementation, then running them through failure and success. User instructions and other applicable skills can replace concrete guidance beyond essential Mew action and documentation integration.

Open the project and choose **Set up with agent** from project actions. Automated discovery handles supported manifests; an agent fills gaps without treating a failed setup as a reason to block project creation or editing. Configuring a deployment action does not authorize running it.

The skill follows the normal [managed library](../configuration/agent-harness.md) rules: inspect, disable, remove, restore, or override it for a project. Generated setup prompts respect those choices. Project action buttons execute configured tasks; the agent composer's separate Build/Deploy controls choose what an agent request is authorized to do.

## What is passed automatically

By default, Mew sends its chat-based (ACP) agents the project root, working folder, Documents location, and brief guidance on finding and updating documentation. This works without creating a separate AGENTS.md. You can configure additional documentation entry points and project instructions.

In an empty Antigravity conversation, Mew asks whether to turn off its default instructions to reduce usage. Choose **OK** to send only your input without injected Mew instructions, project context, or skill catalog blocks for this conversation, or **Cancel** to keep them. To remember either answer for your Mew account across projects and devices on the same Mew instance, turn on **Apply to future chats** before choosing.

The guidance asks agents to follow the project README and existing instructions, find wiki pages by path and frontmatter `description`, and find other documents by path, heading, or text. Instructions on updating owning documents, ADRs, work records, and similar items are passed according to the account's **Documentation** selections. It does not automatically copy full document bodies, company-specific policies, or brand rules. It is neither mandatory system-role instructions nor a feature that verifies document access.

Additional project instructions take priority in that project when they conflict with Mew global instructions. Explicit user requests and existing project instructions still apply. The composer enables build verification by default; see [Build verification](#build-verification) for per-message controls and advanced settings. Keep concrete project commands and restrictions on running, deploying, or restarting in the project instructions. Build guidance does not authorize those operations. Restrictions for the Mew source repository itself are in this repository's `.mew/agent-context.json`, [project instructions](../../AGENTS.md), and [execution rules](../../.mew/docs/development/getting-started.md).

The default guidance asks agents to record a brief purpose for the changes and the files involved in this task before completing the work or making an approved commit. This does not add commit comments to source code. Sending the purpose, paths relative to the Git root, and checks actually performed as stdin JSON to the supplied recording command stores them only in Git metadata. Files mixed with other work, secrets, and verbatim conversations are not recorded. Work continues even if the record is missing or fails, and automatic commits compare the record against the actual old and new Git objects and read the full diff. The record does not replace commit approval or formal documentation. The detailed contract follows [AI commit execution](../../.mew/docs/development/agent-sessions.md#git-ai-commit-jobs). Updates do not overwrite user guidance in existing installations.

The guidance asks agents to skip announcing skill use in introductions or progress messages and summarize it in a single `사용된 스킬: 스킬명, 스킬명` line at the very end of the final response. English responses use `Used skills: ...`; other languages use a heading in that language. List only skills actually used, without duplicates, and omit the line if none were used. For existing accounts as well, the instructions are supplemented when passed without overwriting saved files. If higher-priority runtime instructions require advance notice, those instructions take priority.

Mew keeps guidance separate from the displayed conversation. Use **View guidance to be passed** in settings to inspect the full project guidance. Agents started in a subfolder also receive entry points for that folder.

Mew sends a short summary and line ranges for a temporary file. It shortens recognized defaults and keeps your custom rules intact. The agent reads the initial range before work, Git rules before editing and recording instructions before committing or finishing edits. It can reuse ranges already read at the same revision. Reading a range consumes context.

If Mew cannot write the file, it sends the full guidance. The runtime may retain prompts and tool results in its logs.

## Edit the shared guidance file

Use the **gear button to the right of Skills·MCP (Agent default instructions)** at the top of the agent panel to select **Mew global instructions** or **Current project**. Accounts with server file explorer permission (manager and owner by default) can edit **Mew global instructions**. These apply across all projects and sessions for the signed-in Mew account and do not apply to other accounts. Under **Current project**, an owner edits the current project's instructions. Both scopes take effect starting with the next actual ACP request.

The settings popup opens over a blurred view of the current screen, like an agent conversation. Scope tabs sit below the title, and only the body scrolls. **Mew global instructions** shows one row per setting, grouped into **General**, **Git**, and **Documentation**. Select the value at the end of a row to change it. A dimmed value adds no instruction of its own.

- **Commit behavior**: Unspecified / Commit after each completed change / Commit only when requested. Applies in **Use existing commit settings** mode. In automatic mode, task commits are included in the handling scope, and the saved commit selection is restored when returning to manual mode.
- **Languages**: choose the response, commit message, and document languages under **Settings → Language**, not in this window. Each choice is saved immediately to the same shared guidance file.
- **Git**: choose commit timing. Ordinary agent work uses `main` in the existing working folder. Branch strategy, Git automation, and branch details are no longer configurable. See [Git working behavior](#git-branch-guidance).
- **Response length**: Unspecified / Concise / Detailed.
- **Subagent delegation**: Unspecified / Delegate automatically when needed / Delegate only when requested / Disabled. Automatic delegation instructs supported runtimes to delegate work that can be separated independently and benefits speed or quality. The primary agent handles small tasks and sequentially dependent work, coordinates changes to shared files, and reviews and integrates results. If existing instructions have no settings section, the value remains Unspecified. This option does not enable or forcibly block runtime capabilities; it applies within the higher-priority instructions and supported capabilities of the model and runtime.
- **Test writing**: Required (default) / Follow project instructions. Required mode instructs agents to write or extend automated tests for added or changed behavior and bug fixes, including regression tests for bug fixes. It asks them to run relevant tests within the project's execution restrictions and report the reason if they cannot run them. Documentation-only changes do not require new tests. **Follow project instructions** adds no Mew-specific test-writing obligation. For existing accounts without a settings section, the required instructions are passed starting with the next request without overwriting saved files. Manually edited sections and existing selections are preserved. This setting is guidance passed to the agent; it does not forcibly block or guarantee test execution.
- **Code quality**: Apply default guidance (default) / Follow project instructions, under **General**. The default asks agents to keep a single responsibility in cohesive small modules, components, and functions; make interfaces and dependencies clear; separate domain logic from UI and I/O where useful; and use clear names, control flow, error handling, and existing abstractions. Split code when it helps understanding, testing, or maintenance, while avoiding duplication, dead code, speculative abstractions, trivial wrappers, and unrelated rewrites. The selection saves immediately and applies from the next request. It does not change **Test writing** or override project conventions. Missing sections in existing guidance receive defaults without changing the file or revision; explicit project selections and custom or damaged sections are preserved. See [Decision 0117](../../.mew/docs/decisions/0117-focused-documentation-and-clean-code-guidance.md).
- **Debugger use**: Enabled (default) / Disabled. Enabled passes English instructions to inspect variables and call stacks with an available debugger when logs and tests alone cannot adequately explain an error or execution flow. It also asks agents to respect existing execution and permission restrictions and clean up connections and temporary processes. Disabled instructs agents to use a debugger only when explicitly requested by the user. This setting does not automatically install or run adapters or establish connections.
- **Documentation**: Set each of the 8 items below to **Apply default guidance** (default) or **Follow project instructions**. Selections are saved immediately and apply starting with the next actual request. Deferring to project instructions adds no separate Mew requirement for that item. Explicit user requests and existing project documentation rules still apply.
- **Additional instructions**: Enter up to 8,000 characters to pass across all projects; changes are saved automatically. This field changes only its dedicated settings section, preserving existing freeform instructions and presets. Write rules for a single project under **Current project**.
- Selection lists use the app's own dropdowns. Navigate with the arrow keys, confirm with Enter/Space, and use Esc to close the list first. On mobile, tap to select from the same themed list.
- The settings window has no Save button. Retry, additional instruction, and automatic project guidance settings are saved automatically 400ms after the last change; other presets are saved immediately upon selection. Check the saving and saved status at the bottom. Invalid numeric inputs are not saved, and an error is displayed. Unspecified removes only the text for that setting and preserves other manually written instructions.
- Use **View file** to open `agent-guidance.md` in the existing editor and edit it freely. Reopening settings or clicking **Reload** reads values from the file. Setting text that does not match a selection is shown as **Manually edited instructions** and preserved when other settings change.
- If another edit has changed the source text, saving is rejected and you are prompted to reload. Saving settings also updates the saved content of an already open file. Unsaved drafts are preserved, and attempting to save outdated content reports a conflict.

The actual canonical source is `DATA_DIR/agent-accounts/<정규화 이메일 SHA-256>/agent-guidance.md`. The default installation data folder is `~/.local/share/mew`. Installations using `MEW_DATA_DIR` or the legacy `.data` use that data folder. For the first owner account created, the existing shared MD, TXT, runtime settings, and model defaults are copied once, preserving the originals. Other accounts start from the default template. If the account MD is missing when the first request is made or settings are opened, the contents of `agent-guidance.txt` in the same account folder are copied unchanged. If there is no TXT either, `server/prompts/agent-guidance.txt` is used. The existing TXT is preserved, and only MD is used afterward. App updates and restarts do not overwrite existing MD files. When reading for the runtime, Mew updates the former defaults for MOC navigation, registration, and document descriptions; saved files and user settings are preserved. Running only the preview creates no files and reads in the order MD → existing TXT → template. For existing MD and TXT files without a debugger settings section, the default enabled guidance is supplemented only when passed, without overwriting the originals. Explicitly disabled or manually edited sections are preserved. If debugger markers are damaged, default guidance is not supplemented, and repair is requested when editing settings.

Setting text is stored between `<!-- mew:agent-setting:항목 -->` and `<!-- /mew:agent-setting:항목 -->` in the MD. Instructions are stored as ordinary sentences; structured settings such as build verification include versioned metadata and matching guidance, while model congestion retries use execution metadata. You can write freeform instructions outside these markers, and setting changes replace only the corresponding section. If sections are damaged by missing, duplicate, or overlapping markers, you must fix them in View file first.

The **Current project** tab saves both whether automatic guidance is enabled and up to 8,000 characters of additional instructions. Confirm the target by its project name and path, then write build, server execution, and other rules needed for this project. It uses the same `<프로젝트>/.mew/agent-context.json` as the additional instructions in the existing Documents settings, preserving other settings such as the Documents location and entry documents. Turning off automatic guidance stops both Mew global and project instructions from being passed; explicit composer execution choices still apply.

Additional instructions remain a draft until saved. If saving fails or concurrent edits cause a conflict, the input is retained and an error is displayed. Use Reload to check the latest settings; if there is an unsaved draft, you are asked whether to discard it. Pending automatic saves continue when switching scopes, and after moving to another project, the previous project's draft is not saved to the new project.

**Settings → Language → Responses** offers Same as display / Not specified / Korean / English / Japanese / Simplified Chinese. **Same as display** follows the language of the screen that sent the request. Explicitly specified languages and manually edited instructions are preserved. CLI and scheduled requests without a screen language follow the language of the user message, while **Not specified** adds no language instruction.

**Commit message** offers English (default) / Korean / Japanese / Simplified Chinese / Same as display / Same as responses. It applies to commit titles and bodies from regular agents and Git panel AI automatic commits, keeps repository prefixes and formats, and is independent of commit timing. Explicit user requests and project instructions take priority. **Same as display** uses the language of the screen that sent the request, or English if there is no screen language. **Same as responses** follows the selected response language; if it is Not specified or manually edited, agents write in the same language as the actual response. For existing accounts without a commit language section, the English default is supplemented only when reading. Existing source text, revision, and manually edited or damaged sections are preserved. Saving settings does not change past commit messages.

**Documents & instructions** sets the default language for project documentation and agent instruction files such as `AGENTS.md`: Same as responses (default) / Korean / English / Japanese / Simplified Chinese. Explicit requests and existing project or file language rules take priority, and existing documents are not rewritten.

mew automatically appends project, working, and Documents paths, documentation entry points, and project-specific additional instructions. Saving an empty MD removes the existing shared text while retaining path information, used-skill notation, default debugger use, test writing, code quality, build verification, documentation items, direct-main working guidance, and English commit language. To restrict debugger guidance, select Disabled; to avoid adding separate requirements for tests, code quality, or documentation, explicitly select Follow project instructions for those items. Use the composer Build toggle for a request's generated default build guidance. After deleting the MD, the next request or opening regenerates it from the TXT in the same account folder or the default template. It does not reimport the old shared file. CLI use without an account uses the old shared file. An already running supervisor from an older version requires reopening the tab after the app changes take effect to use per-account settings. Read errors are reported as request errors. Turning off automatic guidance for a project stops both the shared file and automatic path information from being passed. Storage and UI decisions follow [ADR 0171](../../.mew/docs/history/decisions/0171-mew-agent-guidance-settings.md). The shared guidance row in the file explorer was removed to consolidate access to settings in the agent panel. Do not reintroduce duplicate entry points without a user request.

### Build verification

Use the icon-only **Build** and **Deploy** toggles immediately to the right of the CLI command-mode toggle, before the model selector. Build starts on; Deploy starts off. Each icon has a translated accessible name and shared tooltip, exposes its pressed state, and shows an on/off toast when changed. Selections survive refresh for the same account, project, and agent tab in that browser. Other tabs keep independent selections.

Each immediate, queued, startup-pending, or scheduled message captures the selected options. Changing the composer afterward does not change messages already accepted. Editing a queued message loads its saved options; saving or canceling restores the separate new-message selection.

Build on authorizes and requests the documented project build after implementation changes, retaining recognized command, scope, and failure details. Build off asks the agent to skip that build, including when older saved project guidance requires it. Both choices are explicit instructions for the submitted message and override older saved build requirements or bans; the latest explicit user request takes precedence. Saved custom and damaged sections remain intact, but older build instructions do not override the current choice.

Deploy on authorizes the agent to follow the task's documented deployment procedure after applicable verification. The agent checks the actual target, credentials, and result; an older saved deployment ban does not require another confirmation. Missing procedures, credentials, or provider permission remain blockers. Deploy off excludes deployment unless your latest explicit request directs it. Neither selection authorizes the Mew launcher or server start, stop, or restart; those operations need a separate explicit request. [ADR 0168](../../.mew/docs/decisions/0168-request-build-deploy-authorization.md) defines this precedence.

The Default Instructions dialog no longer contains a build mode selector or Build details. Existing settings remain in the shared guidance file and backend API. Use **View file** to inspect or edit the full `mew:agent-setting:buildVerification` section. Structured values remain available as follows:

| Field | Default | Behavior |
| --- | --- | --- |
| `mode` | `required` | Legacy default for requests without composer options; `project` adds no separate Mew build requirement. An explicit Build selection controls generated guidance for its message. |
| `command` | Empty | Follow the project's documented build and package manager, using `npm run build` for an npm build script. A custom command must be one line of at most 1,000 characters. |
| `scope` | `implementation` | Include code, features, dependencies, and build configuration; `all` also includes documentation-only and other changes. |
| `fixFailures` | `true` | Repair failures and rerun the build; `false` asks for the actual failure report without automatic repair. |

The section is recognized as generated only when its versioned metadata and prose exactly match the output of `agentBuildVerificationText` in `shared/agent-build-verification.ts`. Changing only metadata makes it custom; the toggle then preserves the written instructions instead of applying those metadata values. For hand edits, maintain both together or deliberately write custom guidance. The existing settings API also generates matching metadata and prose when updating structured values.

Failed or blocked builds must be reported accurately with the work marked incomplete. Projects without a build system are reported as not applicable; this guidance does not ask agents to install or create build tooling. Applicable tests, lint, and documentation checks remain required. The toggles change request context without rewriting the account file or its revision. Custom and damaged sections remain intact; repair damaged markers through **View file**. Existing requests without execution options retain their earlier build behavior. Turning off automatic project guidance omits account and project guidance but still passes explicit per-message Build/Deploy authorization and precedence. Build on then uses the general project-build instruction without account-level advanced details.

The [guidance contract](../../.mew/docs/development/agent-guidance.md#per-message-execution-options) defines storage and context delivery. [Decision 0153](../../.mew/docs/decisions/0153-agent-composer-execution.md) records the composer placement and compatibility with [Decision 0116](../../.mew/docs/decisions/0116-configurable-agent-build-verification.md).

### Model congestion retries

Changes to **Retry interval (seconds)** and **Maximum retry count** under **Default instructions → Mew global instructions → General → Automatically retry during model congestion** are saved automatically. The defaults are 30 seconds and 20 retries. The interval must be an integer from 1 to 3,600 seconds, and the count an integer from 0 to 100 retries; saving 0 retries disables automatic retries. The count is the number of additional attempts after the initial request. Input remains a draft until saved and is preserved if saving fails.

When the selected model in ACP chat is temporarily too busy to accept a request, retries continue with the same conversation and model. While waiting, the remaining time and retry count are displayed, and the working status and pending messages are retained. Use **Stop** to cancel the wait. This setting does not apply to exhausted user quotas or subscription, billing, or authentication errors. When all retries are used, an error is displayed and pending messages are held; sending a new message manually resumes the conversation. Official TUIs, regular terminals, and CLI commands are not automatically rerun.

This setting is Mew's execution policy, not text passed to the agent. It applies even when automatic project guidance is disabled, and changes take effect starting with the next turn. Detailed storage, evaluation, and queue contracts follow the [session contract](../../.mew/docs/development/agent-sessions.md#automatic-retry-for-insufficient-model-capacity).

### Documentation guidance

Under **Mew global instructions → Documentation**, select a value for each row.

| Item | Requirements when default instructions apply |
| --- | --- |
| Update canonical documents | Update the relevant canonical documents as part of the same work as code, feature, configuration, or operational changes, and edit the existing owning document instead of creating duplicate copies. |
| Decision records (ADR) | Record the background, alternatives, decision, rationale, impact, and status of significant architectural or technical choices, shared contract changes, and reversals of prior decisions using the existing format and location. Do not create an ADR for every simple fix. |
| Work and verification records | Record the implementation purpose, outcome, checks actually performed and their results, and remaining limitations in the project's work record. Distinguish local verification from actual production application. |
| Documentation writing style | Write concisely for the audience and purpose, and distinguish current contracts, usage, decisions, and history. Preserve facts, conditions, code, uncertainty, and existing terminology and formatting. |
| Document structure | Keep files focused on a topic and reader task. Separate independently maintained subjects when useful, keep a canonical source with links instead of copied facts, and support selective reading with clear filenames and headings. Follow existing project organization without arbitrary line limits, excessive fragmentation, or a MOC requirement. |
| Document description | For new or modified wiki documents, write or update an accurate, nonempty frontmatter `description`. This default covers `.mew/wiki/`, `.mew/docs/`, and `wiki/`. Outside those paths, follow the project’s metadata format. |
| Document link management | When moving or renaming files or headings, fix incoming links and anchors in the same work and link to the canonical document. MOC registration is not required. |
| Documentation checks | Run existing metadata, link, and format checks. If no checking tools exist, manually check metadata and local links in changed documents, and report why checks were not run or failed. |

For existing accounts, missing sections are also supplemented with defaults at request time without changing the saved file or revision. Fixed documentation update wording in the previous default template is replaced with configurable guidance only when passed along, so it does not conflict with selected options. User-edited text, configuration sections, and example code blocks are preserved. These options do not waive ADR locations or documentation obligations separately established by the project. Document structure is independent of writing style, descriptions, and links; changing it leaves those choices and test-writing guidance unchanged. Decisions and compatibility behavior follow [Decision 0073](../../.mew/docs/decisions/0073-documentation-guidance-options.md) and [Decision 0117](../../.mew/docs/decisions/0117-focused-documentation-and-clean-code-guidance.md).

## Git branch guidance

Ordinary agent tasks use the repository's `main` branch in its existing working folder. Mew does not ask the agent to create feature branches, create worktrees, or merge after each task. The **Git** group contains only commit timing.

The agent checks the branch and existing changes before editing. If `main` is already checked out elsewhere, it uses that existing checkout. Existing staged, unstaged, and untracked work stays intact. An unavailable or unsafe `main` checkout is reported rather than replaced with a new branch workflow. Explicit user instructions and repository restrictions still apply. Pushes require a user request.

Previous account settings, including v1, v2, v3, and manually edited branch sections, remain in the saved file for reference but are omitted from new agent requests. They no longer grant permission to create branches, merge, clean up worktrees, or push. Existing branches and worktrees are retained; this change does not merge, move, or delete them. The [guidance contract](../../.mew/docs/development/agent-guidance.md#git-working-behavior) defines API compatibility and damaged-section handling; [ADR 0156](../../.mew/docs/decisions/0156-single-main-agent-workflow.md) records the decision.

After the user applies the server code, reopen existing agent tabs so their supervisors use the new guidance reader. A frontend build alone does not reload server-side code.

## Configure through the GUI

1. After opening a project or creating a new folder, right-click the **Documents** toggle (English: **Documents**) at the top of the file explorer. On mobile, press and hold to open the item menu.
2. Open **Agent guidance and document settings** (owner only).
3. Set the Documents relative path, whether guidance is passed automatically, additional document entry points (one per line), and additional instructions. Entry points are existing Markdown files within the project.
4. For a new project, select **Create missing basic document structure**. For an existing project, you can simply connect the current documentation folder and specify only the necessary entry points.
5. To use documentation guidance in external tools too, select **Create AGENTS.md for external tools**.
6. In **Preview**, review the files to be created, updated, or kept unchanged and the guidance to be passed along, then select **Apply**. If you change the inputs, you must preview again. Reload the screen after applying.

Initialization targets `AGENT.md` and `README.md` in Documents and the project's `README.md`. The Documents entrypoint and rules include `description` when initialized in a wiki root. The project-root README starts with a heading. Initialization skips MOC creation. Only missing files are created; existing document content, maps, and AGENTS.md are not overwritten or moved. Default GUI and CLI creation templates are in English. The document preparation tool in the [Mewpet assistant](../../.mew/docs/features/appearance-accounts-operations/mewpet-assistant-conversations-and-controls.md) creates only missing documents in the current UI language. Existing MOCs are preserved for display and link compatibility, but there is no obligation to navigate through them or register new documents. Additional folders and ADR storage locations are left to project policy.

AGENTS.md export creates a short Documents linking file only when that file does not exist. Existing files are shown as **Keep existing** in the preview and are not automatically merged. In this case, the user decides whether the existing instructions need a link to the Documents entry point.

## Configure through the CLI

Run this in the mew repository. The default is a read-only preview; writes require `--apply`.

```bash
# 기존 프로젝트의 문서 폴더 연결·미리보기
npm run project:setup -- --project /absolute/path/to/project --docs docs

# 문서가 없는 기존 프로젝트의 기본 구조 생성
npm run project:setup -- --project /absolute/path/to/project --init-docs --apply

# 새 프로젝트와 기본 문서, 외부 도구용 연결 파일 생성
npm run project:setup -- --project /absolute/path/to/new-project --create --init-docs --export-agents --apply

# 기존 Markdown 진입점과 프로젝트 지침 지정
npm run project:setup -- --project /absolute/path/to/project --entry docs/AGENT.md --instructions "Follow the existing project decisions." --apply

# 자동 안내 끄기 / 도움말
npm run project:setup -- --project /absolute/path/to/project --disable --apply
npm run project:setup -- --help
```

`--entry` can be repeated and replaces the saved list of additional entry points. `--instructions ""` clears additional instructions. `--enable` re-enables automatic guidance. The CLI configures project files only; it does not run, build, or restart the mew server or open a project tab. If you change the Documents path of a currently open project through the CLI, reopen that project to update the path on screen as well.

## Storage and session lifetime

Per-project settings are stored in `<프로젝트>/.mew/agent-context.json`.

```json
{
  "version": 1,
  "enabled": true,
  "docsDir": "docs",
  "entrypoints": [],
  "instructions": ""
}
```

Documents path selection priority is project settings → existing `MEW_DOCS` whose folder actually exists → existing `docs` → existing `.mew/docs` → existing `.mew/wiki`, with `docs` as the fallback for a new project. The selected folder supplies the entrypoint location. Wiki description defaults follow the wiki paths above. The existing **Change folder** action also writes the same project settings. Only relative paths are allowed, and symbolic links are not followed in configuration or creation paths. Invalid JSON is not overwritten; an error is reported.

When a session starts, its project root and Documents connection are bound to the session ID. Switching project screens or restoring old history does not change them to another project's connection. After changing the Documents path, the new path is used starting with **New conversation** (`/clear`). The automatic guidance toggle and additional instructions are read on the next actual request. Queued messages also receive the instructions in effect when they execute.

Starting in an explicitly configured subproject uses that project's settings. Subfolders without settings inherit the current workspace connection. Sessions started outside the workspace use settings and default Documents from their own path and do not borrow the document path from another screen.

## Supported scope and updates

- Chat input, execution after queue edits, scheduled messages, and recurring scheduled tasks receive guidance at the shared ACP transmission point. Recurring scheduled commands explicitly specify the task's project and Documents connection.
- Guidance is not automatically injected into content entered directly in regular terminals or terminal-based agents. Use the optionally exported linking file according to the external tool's AGENTS.md support.
- An older standalone agent supervisor that is already running is not replaced by restarting the server alone. After the task finishes, close and reopen the existing agent tab to use the updated delivery path.
- For changes in the Mew source repository, agents run the required `npm run build`; the user handles deployment and server lifecycle operations according to this repository's [execution rules](../../.mew/docs/development/getting-started.md). The concrete command and server restrictions remain repository-specific, while configurable build verification applies across projects.

Use README files and project instructions as entry points. Filter wiki documents by path and description and use filename, heading, or text search elsewhere. Read only relevant body text. Local RAG commands are not included in automatic project guidance ([search contract](../configuration/search.md#document-discovery)).
