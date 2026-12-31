---
title: "Skills and MCP Management"
created: 2026-09-17
updated: "2026-12-26"
description: "Manage common/project skills and grouped MCP connections with separate usage and authentication. Covers the default project-setting, compact-docs, and helper-agents skills, project overrides, service groups, safe Cloudflare consolidation, direct-browser OAuth, tool discovery, session sync, imports, and removable skill defaults."
상위파일: "MOC.md"
---

Decisions: [Managed skill library](../../.mew/docs/decisions/0140-managed-skill-library.md), [grouped MCP management](../../.mew/docs/decisions/0141-grouped-mcp-management.md), and [native MCP sources](../../.mew/docs/history/decisions/0157-mew-native-agent-harness-management.md).

## Mew common MCP

Use **Agent panel → Manage MCP → Add connection** as an owner. Choose **Common** or **This project**, select a quick preset or pick **Remote URL (HTTP)**, **Local command (stdio)**, or **JSON (advanced)**, then click **Save** or **Save and connect**. A new project-only connection starts off in other projects. You can also trigger connection directly from the server row or from the server detail panel using **Connect**, **Log in**, or **Log in in my browser**.

Servers enter Mew ACP conversations when their project-effective usage and group gate are on and their saved connection state is **Connected**. An owner must connect and complete any required login before first use, including for local commands and remote servers that need no login. Enabled servers that are not yet connected display a warning in the list and detail panel so you can see why they are not yet active. Non-owner accounts see a notice when a server awaits owner connection or sign-in. You can prepare authentication while usage is off.

When a remote MCP server requires OAuth, open the provider page in your browser and approve the connection. If a loopback callback cannot reach the host from your device, paste the redirected callback URL into Mew to complete the pending authorization.

During **Connect**, Mew runs the MCP initialization handshake and queries `tools/list` when the server advertises tools, recording the discovered tool count and tool names. The agent panel header MCP icon, the session info popover, and the MCP Manager header bar display which shared MCP servers are loaded in the active conversation. When ready selections differ from the active conversation, use **Apply to current conversation** (when the runtime supports session reload) or **Apply in new conversation** to refresh bindings immediately, or start, clear, or load a conversation later. The same common connection and saved authentication are available to every account with agent access across runtimes and projects. CLIs launched outside Mew retain their own configuration.

To reuse a server already registered in Claude, Codex, or another supported source, open **External connections**, select it, and choose **Import to Mew**. Mew converts the supported configuration and preserves the original source. After import, Mew offers **Connect in Mew MCP** to jump directly to the imported connection and an optional **Remove duplicate original** action when the native file is writable. A name collision or unsupported setting produces an error without overwriting the original. For unsupported native options, prepare a common definition with the intended supported behavior instead of silently dropping settings. Native OAuth tokens are not copied, so the first common connection may require a fresh approval. Imported native definitions continue loading independently unless you remove or disable them in their owning runtime.

The connection controls show the last checked state, discovered tools, and classified error hints (missing command, missing environment variable, expired authorization, or network timeout), and allow retry or cancellation. Closing a pending login cancels its job while preserving saved credentials. Usage switches preserve authentication. **Log out** clears the common connection's saved authentication; the external editor calls this action **Disconnect**. It does not remove the definition or revoke the provider's grant.

**Connected** records the latest verified readiness, not continuous server health. If a runtime bridge later fails during tool execution (for example due to an expired token, HTTP 401/403, or broken server process), Mew automatically degrades the saved status to **Log in required** or **Connection error** so subsequent conversations do not stall on stale status. An owner can then reconnect before applying changes to a conversation.

Mew common definitions and credentials are private server data shared by all accounts on this installation. Accounts with agent access can list and use them and change project usage. Owners with agent access manage common usage, groups, definitions, imports, raw configuration, and authentication. Logging out clears authentication for every account using that connection. Deleting an account preserves shared connections. Previous account-private registries are retained without automatic promotion; an owner must explicitly register or import a shared definition. See the [grouped management contract](../../.mew/docs/development/mcp-management.md), [common MCP contract](../../.mew/docs/development/shared-mcp.md), and [connection-readiness decision](../../.mew/docs/decisions/0128-shared-mcp-readiness.md).

## Usage

At the top of the agent panel, the book icon opens **Manage Skills**, and the plug icon opens **Manage MCP**. Both work before a session connects. The gear opens the separate [default instructions settings](../guides/project-setup.md#edit-the-shared-guidance-file).

### Skills

The main list contains one row per skill name. Each row shows its description, scope, and an on/off control. Select a skill to read its description and instructions. Expand **Sources** to inspect the current path, duplicate external sources, and included files.

- **Common** makes a skill available across projects and runtimes in this Mew installation. **This project** stores a project-specific skill or overrides a common skill's on/off setting. Use **Use common setting** to clear that override.
- **Add** creates a skill in common or project scope. Edit and save managed skills without choosing a Codex- or Claude-specific folder.
- **External skills** lists skills discovered in supported native folders. Select one and import it into common or project scope. Import copies supporting files, preserves the original, and rejects unsafe links or existing destinations. These sources are not active Mew registrations until imported.
- **Off** keeps the skill and removes it from Mew suggestions and automatic workflow selection. **Delete** removes a managed copy or a default registration after confirmation. External originals remain untouched. Removing a project override does not silently activate its common fallback.
- **Default skills** lets you explicitly restore a removed default. Normal reads, updates, and session startup do not register removed defaults again.

Mew provides four documentation workflows, a commit workflow, `mew-project-setting`, `compact-docs`, and `helper-agents`. The documentation workflows include their editing and translation helpers; those internal dependencies are not separate active rows. Packaged sources remain read-only, while their registration and enablement are controllable. A same-name project skill can customize a packaged workflow.

Changes enter the catalog supplied with the next agent request, including queued requests when they execute. Mew's Codex and Claude sessions suppress their native automatic skill catalog; other runtimes receive the same selection policy without verified native suppression. Existing conversation text is retained. This setting does not restrict file tools or change CLIs launched outside Mew.

### MCP

The main list groups registered connections by service. Each server row shows its individual usage and saved connection state. Select a group heading to collapse or expand its rows. The group count shows how many members are in use; it is not a live health count. Search by connection or group name.

- Choose **Common** to change the installation default, or **This project** to override usage for the current project. **Use common setting** clears a project override.
- Turn a group off to stop selecting its members while retaining their individual choices. Turning it back on restores those choices. Authentication remains saved.
- Owners can add a group, rename it, or assign connections to it. Removing a group preserves its connections and authentication and lets individual usage choices apply. Group membership is shared; the scope selector controls usage.
- Official Cloudflare endpoints are suggested as one Cloudflare group. You can assign a connection to another group or leave it ungrouped.

**Cloudflare API** offers an explicit transition to `https://mcp.cloudflare.com/mcp`. Add or select the unified connection first, connect it, and verify that it exposes the tools and account permissions you need. Return to the helper to select dedicated Mew connections to turn off in the chosen scope. Retirement controls require the unified connection's saved **Connected** state. Existing definitions, authentication, and external originals remain. Specialized servers may still be useful for workflows outside the unified API; Mew does not retire them automatically.

Open **External connections** for installation-wide raw settings, global native settings, the current project, and subprojects. Filter by scope and agent or search by name. Source details identify the runtime, path, and read-only reason. These native definitions may load independently of Mew group switches.

Use **Add**, **Edit**, **Move**, or **Delete** for a supported native server configuration. Moves remain within the same runtime. Delete removes one server entry after confirmation. Package and symbolic-link sources are read-only. Native source editing does not connect servers or restart sessions.

### Preservation and access

Scope controls use the shared keyboard/touch selection component. Unsaved edits require a discard decision before navigating or closing. Failed saves preserve the draft; stale revisions and destination collisions preserve existing files. On mobile, use **Back to list** to leave details. Esc and Back dismiss the current selection popup before the management dialog.

Common skills and native global settings belong to the server OS user and are shared by Mew accounts. The APIs require the existing `agent` permission. Shared MCP management requires owner access; project MCP usage is available to agent-enabled accounts. See the [access contract](../../.mew/docs/development/access-control.md).

To generate sprites with a local model, optionally [connect the separate project's local-sprites MCP](local-sprites.md). Its generation code, models, and Python dependencies are not included in Mew.

## Mew Project Setting Skill

Use `/mew-project-setting` in the agent composer to configure a new project, adapt an existing one, or repair its setup. The [default skill](../../resources/skills/mew-project-setting/SKILL.md) uses the user's concept and feature specification to configure editable build/deploy buttons and useful results, such as a Browser preview or APK download. It uses existing scripts and configuration first, investigates gaps with the agent, and keeps setup failures from blocking project creation or editing.

The skill maintains Mew documentation through the project's existing owners and document descriptions. It defaults to writing or updating tests before implementation, including tests for changed features. User instructions or other skills can replace concrete guidance beyond the necessary Mew actions and documentation setup, including the default TDD workflow. Existing project rules and execution restrictions still apply; preparing a deployment action does not authorize deploying it.

Manage its enablement, removal, and restoration like other default skills. To customize its instructions for one project, add a project skill named `mew-project-setting`; this overrides the common source without modifying the package.

## Compact Docs Skill

Use `/compact-docs` in the agent composer to compress prose-heavy wiki or technical documents into concise bullets, tables, and scoped links without losing context. The [default skill](../../resources/skills/compact-docs/SKILL.md) trims narrative padding while preserving scope, conditions, exceptions, brief rationale, protected verbatim elements (such as commands, paths, dates, and unmeasured markers), and valid frontmatter. Manage its enablement, removal, restoration, and project-level overrides like other default skills.

## Helper Agents Skill

Ask an agent to bring in another one, for example "have Codex review these changes", or use `/helper-agents` in the agent composer. The [default skill](../../resources/skills/helper-agents/SKILL.md) starts the other agent in a Mew terminal, gives it the task, waits, and reads the answer. It applies only when you ask for another agent.

- **Watch or take over** — The agent tells you the helper's name. Run `hc attach <name>` in any Mew terminal tab, or `herdr-core attach <name>` if Mew was installed with its installer. Press `Ctrl+\` to leave the helper running.
- **Answer its questions** — A helper stops when its CLI asks you to trust a folder or approve an action. Attach and answer it yourself; the agent does not answer for you.
- **Login and limits** — A helper uses the login, quota, and permission mode of its own CLI, not those of the Mew conversation.

Helpers do not appear as session cards. The agent removes the ones it started when it finishes, and `hc ls` in a Mew terminal tab lists any that remain. Claude Code and Codex report when they finish or need you; other CLIs may not. Manage the skill's enablement, removal, restoration, and project-level overrides like other default skills.

## Mew-Specific Commit Skill

The commit workflow appears in **Manage Skills** alongside other common skills. Its editable common copy uses `<DATA_DIR>/skills/commit/SKILL.md`; until customized, the packaged template supplies the default. Project overrides can provide their own commit workflow. Saving preserves user edits, and disabling or removing the workflow prevents automatic references to it.

`/commit` through Mew and **AI Auto Commit** use the enabled resolved workflow. If it is off, Git's built-in plan format and validation remain available without adding the disabled instructions. Commit authorization still comes from the user or shared commit setting; enabling a skill does not authorize a commit. No runtime-specific copies are installed.

The default commit skill instructs the agent to read the actual source text of any available writing or proofreading skill matching the repository's message language and refine the title and description. It optionally uses skills such as Korean `korean-writing-reviewer`, English `writing-clearly-and-concisely`, Japanese `yomiyasu`, and Simplified Chinese `tech-doc-style-chinese`; if linked through a documentation entry point, only the sentence proofreading stage applies. Preserve the facts of the changes, terminology, uncertainty, and existing language and prefixes; do not add separate structural design, translation, or evaluation. If no skill is available, write under the existing rules without installation or additional confirmation.

Because additional file reads and tool calls are restricted for `mew-commit-plan` and `mew-commit-evidence` in the Git panel, they use only writing instructions whose full text is provided in the request. A skill's name or path alone does not automatically supply its source text; without separately supplied text, the existing rules apply. Even when proofreading, preserve JSON keys, file paths, fragment numbers, and JSON-only responses. Default template changes do not automatically apply to user skills already created, so add only the needed instructions to existing files in Manage Skills.

For large changes, repeated lines, shared before-and-after text, and dictionaries of identical changes are losslessly compressed locally, and all change evidence is passed along. If it fits in one packet, planning runs once; otherwise, all packets are read and their evidence combined for planning. No files are left out because of size or compression. Change-purpose records are referenced only when they match actual Git objects; source comments or embeddings are not required. Only analysis is compressed; commits use the complete originals. Detailed formats, limits, and the contract for rechecking originals follow the [AI commit execution contract](../../.mew/docs/development/agent-sessions.md#git-ai-commit-jobs).

AI Auto Commit validates the per-file plan before executing actual commits, and for `/commit` in regular conversations, the agent follows the same procedure within the approved scope. Specific execution and cancellation scope follow the [Git usage guide](../guides/projects.md#git-operations-panel).

## Language-Specific Documentation Skills

Mew provides documentation skills for Korean, English, Japanese, and Simplified Chinese. Read the source text in **Manage Skills**. Package originals are read-only; each workflow can be disabled, removed, or explicitly restored. A registered project skill takes precedence over a same-name common skill. Native copies require import and are shown as provenance rather than competing active rows.

| Default Source Language | Skill |
| --- | --- |
| Korean | [korean-technical-docs](../../resources/skills/korean-technical-docs/SKILL.md) |
| English | [english-technical-docs](../../resources/skills/english-technical-docs/SKILL.md) |
| Japanese | [japanese-technical-docs](../../resources/skills/japanese-technical-docs/SKILL.md) |
| Simplified Chinese | [chinese-technical-docs](../../resources/skills/chinese-technical-docs/SKILL.md) |

**Settings → Language → Documents & instructions** sets the default source language for new documents. **Same as responses** (default) follows the response language, and **Same as display** there uses the actual language of the screen where the request is made. User-specified document languages and existing project or file language requirements take precedence over the default, so changing the setting does not cause existing documents to be rewritten in another language. Without a separate specification or screen language, the source language is determined from the current response language instructions and user message. Manually edited language instructions are not reinterpreted and overwritten.

`project-context-text.ts` passes only enabled resolved documentation paths matching the document or response language instructions read in the same request. If the language cannot be determined, it passes the enabled language entrypoints and selection criteria. Turning off the matching workflow removes that automatic reference on the next request. For documentation work, use the source-language skill to improve structure and wording and review accuracy. If translation is requested, translate directly from the finalized source into each target language, then review expression and meaning with the target-language skill. The source language is not fixed to Korean, and other language editions are not automatically generated or modified without a translation request. Disabling automatic project guidance also disables this documentation linking guidance. The independent active skill catalog still follows Skills settings.

Language-specific entry points connect the documentation stages, and each stage reads and applies the original text of the existing specialized skills below. For Korean source text, proofread and finalize it in Korean, then translate directly into other languages. For English source text, proofread and finalize it in English, then translate directly into other languages. Perform the final translation review after completing translation proofreading and sentence proofreading in the target language.

| Stage | Skills Actually Installed and Reasons for Selection |
| --- | --- |
| Document structure | [documentation](https://github.com/mcollina/skills/tree/main/skills/documentation): Covers reader goals in Diátaxis and information order by document type. |
| Korean proofreading | [korean-writing-reviewer](https://github.com/CreatoonForge/korean-writing-reviewer): Includes a technical documentation profile and criteria for grammatical agreement, paragraph flow, and source text protection. |
| English proofreading | [writing-clearly-and-concisely](https://github.com/softaworks/agent-toolkit/tree/main/skills/writing-clearly-and-concisely): Focuses on paragraph organization, word relationships, and concise sentences. |
| Japanese proofreading | [yomiyasu](https://github.com/nanaism/yomiyasu): Provides references for technical and business documents, revision that preserves conditions and actors, and checking scripts. |
| Simplified Chinese proofreading | [tech-doc-style-chinese](https://github.com/Fenng/Tech-Doc-Style-Chinese): Covers usage, API, and operations documentation, addressing long sentences, terminology, and notation while distinguishing machine syntax. |
| Translation and review | `translating-core`, `translating-documentation`, `translating-korean`, `translating-japanese`, `translating-chinese`, and `reviewing-translations` from [translating-products-skill](https://github.com/BrunoMiguens/translating-products-skill): Divide responsibility for translating meaning, protecting document syntax, language-specific translation proofreading, and final comparison. English translation proofreading uses core and the English proofreading skill. |

The originals are in the repository's `resources/skills/`, and the linking instructions are in `resources/skills/technical-docs-common/`. The 11 external skills were installed in `.vendor/` with their original text, references, scripts, and licenses preserved. This path contains external skill packages and is not mixed into the description list for human-authored current documents. The [dependency record](../../resources/skills/dependencies.json) records repositories, pinned commits, per-file SHA-256 hashes, and language-specific roles. The originals are not modified; during updates, compare the new originals and configuration files and update the records and validation together. External skills are not downloaded again at runtime.

Source installations and prebuilt executables use the same package without duplicating it into runtime configuration files. Finalizing the source text is a review step within the requested work and does not repeatedly require editing or translation approval already granted. Apply the structure skill's folder organization and follow-up questions and the translation skill's configuration requirements according to existing project policies and the established audience, language, tone, and approval scope. Follow the project's subagent permissions, and do not report independent review or actual native-speaker review unless it was performed.

`server/documentation-skills.test.ts` checks language settings, subsequent requests, source text preservation, specialized skill links, source hashes, and skill lookup; `server/release-runtime.test.ts` checks the scope of original text, references, licenses, and checking scripts included in the distribution.

## Supported Locations

External skill import candidates and native MCP locations are listed below. They account for `CODEX_HOME`, `CLAUDE_CONFIG_DIR`/`MEW_AGENT_CONFIG_DIR`, `XDG_CONFIG_HOME`, `KIMI_CODE_HOME`, `HERMES_HOME`, `OPENCLAW_STATE_DIR`/`OPENCLAW_CONFIG_PATH`, `GEMINI_HOME`, and the corresponding env values in Mew runtime settings. Arbitrary configuration paths, profiles, and additional skill paths in custom launch arguments are not automatically interpreted.

### Skills

Managed common skills use `<DATA_DIR>/skills`; managed project skills and overrides use `.mew/skills` at the nearest project boundary. The following folders are read-only discovery sources for imports, not active Mew storage destinations.

| Owner | Global | Project |
| --- | --- | --- |
| Shared | `~/.agents/skills` | `.agents/skills` |
| Codex | `~/.codex/skills` | `.codex/skills` |
| Claude | `~/.claude/skills` | `.claude/skills` |
| Cursor | `~/.cursor/skills` | `.cursor/skills` |
| OpenCode | `~/.config/opencode/skills` | `.opencode/skills` |
| Kimi Code | `~/.kimi-code/skills` | `.kimi-code/skills` |
| Prime Agent | `~/.prime/agent/skills` | `.prime/agent/skills` |
| Antigravity | `~/.gemini/antigravity/skills` | `.agent/skills` |
| Hermes | `~/.hermes/skills` | Uses the shared skill location |
| OpenClaw | `~/.openclaw/skills` | `skills` |

Discovery stops at each skill entrypoint rather than exposing its nested dependency skills. Kimi and Prime root-level `.md` sources can be imported into `<name>/SKILL.md` format. Existing `.kimi/skills` and `~/.gemini/antigravity-cli/skills` are also searched. Plugin caches and system folders are external sources; unsafe links cannot be imported. Older cache versions may appear in the external list without becoming active. Child and sibling projects are excluded; open the relevant project to manage its library.

### MCP

| Runtime | Global | Project | Server Key |
| --- | --- | --- | --- |
| Codex | `~/.codex/config.toml` | `.codex/config.toml` | `mcp_servers` |
| Claude | `~/.claude.json` | `.mcp.json` (shared), `projects[절대경로]` in the global file (personal) | `mcpServers` |
| Cursor | `~/.cursor/mcp.json` | `.cursor/mcp.json` | `mcpServers` |
| OpenCode | `~/.config/opencode/opencode.json`, `.jsonc` | `opencode.json`, `.jsonc` | `mcp` |
| Kimi Code | `~/.kimi-code/mcp.json` | `.kimi-code/mcp.json` | `mcpServers` |
| Prime Agent | `~/.prime/agent/settings.json` | `.prime/agent/settings.json` | `mcpServers` |
| Antigravity CLI/IDE | `~/.gemini/config/mcp_config.json` | `.agents/mcp_config.json` | `mcpServers` |
| Hermes | `~/.hermes/config.yaml` | None | `mcp_servers` |
| OpenClaw | `~/.openclaw/openclaw.json` | None | `mcp.servers` |

Existing `.kimi/mcp.json` and `~/.gemini/antigravity/mcp_config.json` are also displayed when present. Claude's custom `CLAUDE_CONFIG_DIR` contains `.claude.json`. `.mcp.json`, `mcp.json`, and `mcp_config.json` in Codex and Claude plugin caches are read-only. Mew common MCP uses its private installation registry; native settings are not automatically duplicated into other runtimes.

## Saving and Applying

The management window checks existing revisions and conflicts, preserving drafts on failure. Native source editing also checks syntax and move conflicts. It does not connect MCP servers or restart sessions, so check the relevant runtime's application and trust settings. Mew common MCP has explicit connection and authentication controls described above. Skill resolution follows the [skill library contract](../../.mew/docs/development/skill-library.md); groups and usage follow the [MCP management contract](../../.mew/docs/development/mcp-management.md); native saving follows the [harness contract](../../.mew/docs/development/agent-harness.md).

## Sources

The unified API endpoint and dedicated server roles follow [Cloudflare's official MCP server documentation](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/).

Configuration locations and formats were checked against official documentation and source code for [Codex MCP](https://developers.openai.com/codex/mcp/), [Claude MCP](https://code.claude.com/docs/en/mcp), [Claude skills](https://code.claude.com/docs/en/skills), [Cursor skills](https://cursor.com/docs/skills), [Cursor MCP](https://cursor.com/docs/mcp), [OpenCode skills](https://opencode.ai/docs/skills/), [OpenCode MCP](https://opencode.ai/docs/mcp-servers/), [Kimi configuration](https://www.kimi.com/code/docs/en/kimi-code-cli/configuration/config-files), [Prime skills](https://github.com/PrimeIntellect-ai/prime-agent/blob/main/packages/coding-agent/docs/skills.md), [Prime MCP](https://github.com/PrimeIntellect-ai/prime-agent/blob/main/packages/coding-agent/README.md#mcp-integrations), [Hermes MCP](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp/), [OpenClaw skills](https://docs.openclaw.ai/tools/skills), [OpenClaw MCP](https://docs.openclaw.ai/tools/mcp), and [Antigravity MCP](https://antigravity.google/docs/cli/mcp/).
