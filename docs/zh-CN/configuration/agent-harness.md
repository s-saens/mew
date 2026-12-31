---
title: "技能与 MCP 管理"
created: 2026-09-17
updated: "2026-12-26"
description: "管理通用/项目级技能以及使用状态与认证分离的分组 MCP 连接。涵盖内置的 project-setting、compact-docs 与 helper-agents 技能、项目覆盖、服务分组、安全的 Cloudflare 合并迁移、浏览器直连 OAuth、工具发现、会话同步、导入与可移除的内置技能。"
상위파일: "MOC.md"
---

相关决策：[受管技能库](../../../.mew/docs/decisions/0140-managed-skill-library.md)、[分组 MCP 管理](../../../.mew/docs/decisions/0141-grouped-mcp-management.md)与[原生 MCP 来源](../../../.mew/docs/history/decisions/0157-mew-native-agent-harness-management.md)。

<a id="mew-common-mcp"></a>
## Mew 通用 MCP

以所有者身份打开 **智能体面板 → 管理 MCP → 添加连接**。选择 **所有项目** 或 **此项目**，挑选快捷模板，或选择 **远程 URL (HTTP)**、**本地命令 (stdio)** 或 **JSON（高级）**，然后点击 **保存** 或 **保存并连接**。新建的仅限当前项目的连接在其他项目中默认处于关闭状态。也可以在服务器列表行或服务器详情面板中，直接点击 **连接**、**登录** 或 **在我的浏览器中登录** 发起连接。

仅当服务器在当前项目的生效使用开关与所属分组开关均为开启，且已保存的连接状态为 **已连接** 时，该服务器才会进入 Mew ACP 对话。首次使用前（包括无需登录的本地命令和远程服务器），必须由所有者完成连接及所需登录。已开启但尚未连接的服务器会在列表和详情面板中显示警告，便于排查未生效的原因。当服务器等待所有者连接或登录时，非所有者账户会看到相应提示。即使使用开关处于关闭状态，也可以提前准备认证。

当远程 MCP 服务器需要 OAuth 认证时，在浏览器中打开提供方页面并批准连接即可。如果回环回调无法从你的设备触达宿主机，可将重定向后的回调 URL 粘贴回 Mew 以完成待处理的授权。

执行 **连接** 时，Mew 会运行 MCP 初始化握手，并在服务器声明支持工具时调用 `tools/list`，记录发现的工具数量与工具名称。智能体面板顶部的 MCP 图标、会话信息弹窗以及 MCP 管理器顶栏都会显示当前活跃对话中已加载的共享 MCP 服务器。当就绪的选择与当前活跃对话不一致时，可使用 **应用到当前会话**（运行时支持会话重载时）或 **新建会话应用** 立即刷新绑定，也可在之后新建、清空或加载对话时生效。同一通用连接及已保存的认证可供所有拥有智能体权限的账户跨运行时、跨项目使用。在 Mew 外部启动的 CLI 仍保留其各自原有配置。

如需复用已在 Claude、Codex 或其他受支持来源中注册的服务器，请打开 **外部连接**，选中目标后点击 **导入到 Mew**。Mew 会转换受支持的配置并保留原始来源。导入完成后，Mew 会提供 **在 Mew MCP 中连接**（直接跳转至刚导入的连接），并在原生配置文件可写时提供可选的 **删除运行时副本** 操作。若出现名称冲突或不受支持的设置，系统会报错而不会覆盖原文件。对于不受支持的原生选项，请按预期受支持的行为另行准备通用定义，系统不会静默丢弃配置。原生 OAuth 令牌不会被复制，因此首次通用连接可能需要重新授权。除非在原属运行时中将其删除或禁用，否则已导入的原生定义仍会继续独立加载。

连接控制区域会展示最近一次检查状态、已发现的工具以及分类错误提示（缺少命令、缺少环境变量、授权过期或网络超时），并支持重试或取消。关闭进行中的登录会取消对应任务，同时保留已保存的凭据。切换使用开关不会清除认证。点击 **退出登录** 会清除通用连接已保存的认证（外部编辑器中该操作名为 **断开连接**），但不会删除连接定义，也不会撤销提供方侧的授权许可。

**已连接** 记录的是最近一次验证通过的就绪状态，而非服务器持续健康监控。如果运行时桥接后续在工具执行期间失败（例如令牌过期、HTTP 401/403 或服务器进程异常中断），Mew 会自动将已保存状态降级为 **需要登录** 或 **连接错误**，避免后续对话因过期状态而卡住。所有者可在重新连接后再将变更应用到对话。

Mew 通用定义与凭据属于此安装实例下所有账户共享的私有服务器数据。拥有智能体权限的账户可查看、使用这些连接并调整项目级使用状态；拥有智能体权限的所有者负责管理通用使用开关、分组、定义、导入、原始配置与认证。退出登录会清除使用该连接的所有账户的认证态；删除账户会保留共享连接。既有账户私有注册表会被保留，不会自动提升为共享连接；所有者须显式注册或导入共享定义。详见[分组管理契约](../../../.mew/docs/development/mcp-management.md)、[通用 MCP 契约](../../../.mew/docs/development/shared-mcp.md)以及[连接就绪状态决策](../../../.mew/docs/decisions/0128-shared-mcp-readiness.md)。

<a id="usage"></a>
## 使用方法

在智能体面板顶部，书本图标打开 **管理技能**，插头图标打开 **管理 MCP**，两者在会话连接前均可使用。齿轮图标则打开独立的[默认指引设置](../guides/project-setup.md#edit-the-shared-guidance-file)。

<a id="skills"></a>
### 技能

主列表中每个技能名称仅对应一行，每行显示其描述、适用范围与开/关控件。选中技能即可阅读其描述与说明；展开 **来源** 可查看当前路径、重复的外部来源以及附带文件。

- **所有项目** 使技能在当前 Mew 安装实例的所有项目和运行时中可用；**此项目** 用于保存项目专属技能，或覆盖通用技能的开/关状态。点击 **使用通用设置** 可清除项目级覆盖。
- **添加技能** 可在通用或项目范围中新建技能。编辑和保存受管技能时，无需手动挑选 Codex 或 Claude 专属文件夹。
- **发现的外部技能** 列出在受支持的原生文件夹中扫描到的技能。选中后可将其导入至通用或项目范围。导入时会复制附带文件、保留外部原件，并拒绝不安全链接或已存在的目标路径。这些来源在导入之前不作为活跃的 Mew 注册项。
- **关闭** 会保留该技能，但将其从 Mew 推荐与自动工作流选择中移除。**删除** 会在确认后移除受管副本或内置注册项，外部原件保持不变。移除项目级覆盖不会静默激活其通用回退项。
- **内置技能** 支持显式恢复已移除的内置技能。常规读取、更新与会话启动不会重新注册已移除的内置技能。

Mew 内置了四套文档工作流、一套提交工作流，以及 `mew-project-setting`、`compact-docs` 和 `helper-agents`。文档工作流包含其编辑与翻译辅助技能，这些内部依赖不会作为独立活跃行展示。随包分发的原件保持只读，其注册状态与启用开关可自由控制；同名项目级技能可自定义内置工作流。

更改会随下一次智能体请求进入提供的技能目录（包含排队请求在执行时）。Mew 的 Codex 与 Claude 会话会抑制其原生自动技能目录；其他运行时会收到相同的选择策略，但未经验证具备原生抑制能力。已有对话正文保持不变。该设置不会限制文件工具，也不会改变在 Mew 外部启动的 CLI 行为。

<a id="mcp"></a>
### MCP

主列表按服务对已注册连接进行分组。服务器行显示各自的使用状态以及已保存的连接状态。点击分组标题可折叠或展开其列表。分组计数表示当前使用中的成员数量，而非实时健康计数。可按连接名称或分组名称搜索。

- 选择 **所有项目** 可修改安装实例的默认开关，选择 **此项目** 可覆盖当前项目的使用设置；点击 **使用通用设置** 可清除项目级覆盖。
- 关闭整个分组会停止选用其所有成员，同时保留每个成员的独立选择；重新开启分组即可恢复原有选择，且已保存的认证不会丢失。
- 所有者可以创建分组、重命名分组或为连接分配分组。解散分组会保留其下属连接与认证，并改由各连接的独立使用设置生效。分组成员关系为全局共享，范围选择器仅控制使用开关。
- 官方 Cloudflare 端点会建议归入同一个 Cloudflare 分组，也可以将连接分配至其他分组或保持未分组。

**使用 Cloudflare API** 提供向 `https://mcp.cloudflare.com/mcp` 过渡的显式助手。请先添加或选中统一连接、完成连接并确认其暴露了所需的工具与账户权限，再返回助手在所选范围内勾选要关闭的 Mew 专用连接。停用控件要求统一连接已处于保存的 **已连接** 状态。原有定义、认证与外部原件均会保留。对于统一 API 覆盖之外的工作流，专用服务器仍可能有用，因此 Mew 不会自动停用它们。

打开 **外部连接** 可查看安装级原始设置、全局原生设置、当前项目与子项目的配置，并可按范围和智能体筛选或按名称搜索。来源详情会标明运行时、路径以及只读原因。这些原生定义可能会独立于 Mew 分组开关加载。

对于受支持的原生服务器配置，可使用 **添加**、**编辑**、**移动** 或 **删除**。移动仅限同一运行时内部；删除会在确认后移除单条服务器配置。随包分发来源与符号链接来源为只读。编辑原生来源不会主动连接服务器或重启会话。

<a id="preservation-and-access"></a>
### 数据保护与访问权限

范围控件使用统一的键盘/触控选择组件。存在未保存编辑时，跳转或关闭前需确认是否放弃更改。保存失败会保留草稿；过期版本与目标路径冲突不会覆盖现有文件。在移动端可通过 **返回列表** 离开详情页。按 Esc 或返回会优先关闭当前选择弹窗，再关闭管理对话框。

通用技能与原生全局设置归属于服务器操作系统用户，并由各 Mew 账户共享。相关 API 需要既有的 `agent` 权限。共享 MCP 管理需要所有者权限，项目级 MCP 使用开关对具备智能体权限的账户开放。详见[访问控制契约](../../../.mew/docs/development/access-control.md)。

如需通过本地模型生成精灵图，可按需[连接独立项目的 local-sprites MCP](local-sprites.md)。其生成代码、模型与 Python 依赖不包含在 Mew 中。

<a id="mew-project-setting-skill"></a>
## Mew 项目配置技能

在智能体输入框中输入 `/mew-project-setting`，可配置新项目、适配现有项目或修复项目设置。该[内置技能](../../../resources/skills/mew-project-setting/SKILL.md)会根据用户的构想与功能规格，配置可编辑的构建/部署按钮以及实用产出（如浏览器预览或 APK 下载）。它会优先利用既有脚本与配置，与智能体协同排查缺口，并确保配置失败不会阻塞项目的创建或编辑。

该技能通过项目现有的文档归属与文档描述（description）来维护 Mew 文档，并默认在实现代码前先编写或更新测试（包括变更功能的测试）。在满足必要的 Mew 操作与文档配置的前提下，用户指令或其他技能可以替换具体指导规则（包括默认的 TDD 工作流）。既有项目规则与执行限制仍然生效；准备部署动作并不等同于授权执行部署。

其启用、移除与恢复方式与其他内置技能相同。如需为单个项目定制其说明，可添加一个名为 `mew-project-setting` 的项目级技能，以此覆盖通用来源而不修改原包。

<a id="compact-docs-skill"></a>
## Compact Docs 技能

在智能体输入框中输入 `/compact-docs`，可将冗长的说明型维基或技术文档压缩为简洁的条目、表格与带作用域的链接，同时不丢失上下文。该[内置技能](../../../resources/skills/compact-docs/SKILL.md)在精简叙述性铺垫的同时，会保留适用范围、前提条件、例外情况、简要理由、受保护的原样元素（如命令、路径、日期与未实测标记）以及有效的 frontmatter。其启用、移除、恢复与项目级覆盖方式与其他内置技能一致。

<a id="helper-agents-skill"></a>
## 辅助智能体技能

可以直接要求智能体调用另一个智能体，例如「让 Codex 审查这些改动」，也可以在智能体输入框中输入 `/helper-agents`。该[内置技能](../../../resources/skills/helper-agents/SKILL.md)会在 Mew 终端中启动另一个智能体，向它交代任务，等待其完成并读取答复。只有在你要求使用其他智能体时，该技能才会生效。

- **查看或接管**：智能体会告知辅助智能体的名称。在任意 Mew 终端标签页中运行 `hc attach <name>` 即可打开；如果 Mew 是通过安装程序安装的，请运行 `herdr-core attach <name>`。按 `Ctrl+\` 可退出画面，辅助智能体会继续运行。
- **回答它的提问**：当 CLI 询问是否信任文件夹或是否批准某项操作时，辅助智能体会停下来等待。请打开它并自行回答，智能体不会代为回答。
- **登录与额度**：辅助智能体使用其自身 CLI 的登录状态、额度和权限模式，而不是当前 Mew 对话的设置。

辅助智能体不会显示为会话卡片。智能体完成工作后，会移除由它启动的辅助智能体；如有残留，可在 Mew 终端标签页中运行 `hc ls` 查看。Claude Code 和 Codex 会在完成任务或需要你处理时报告状态，其他 CLI 则不一定会报告。该技能的启用、移除、恢复与项目级覆盖方式与其他内置技能一致。

<a id="mew-specific-commit-skill"></a>
## Mew 专属提交技能

提交工作流与其他通用技能一同显示在 **管理技能** 中。其可编辑的通用副本位于 `<DATA_DIR>/skills/commit/SKILL.md`；在自定义之前，默认由内置模板提供。项目级覆盖可提供各自的提交工作流。保存操作会保留用户编辑；禁用或移除该工作流后，系统不再自动引用它。

通过 Mew 执行 `/commit` 以及 **AI 自动提交** 时，都会使用已启用的最终生效工作流。若将其关闭，Git 内置的提交计划格式与校验仍可正常使用，只是不再附加已禁用的技能指令。提交授权仍来源于用户或共享提交设置；启用技能本身不会授予提交权限。不会向各运行时安装独立副本。

默认提交技能会要求智能体读取与仓库提交信息语言相匹配的可用写作或校对技能原件，用以润色提交标题与说明，例如按需使用韩语 `korean-writing-reviewer`、英语 `writing-clearly-and-concisely`、日语 `yomiyasu` 以及简体中文 `tech-doc-style-chinese`；若通过文档入口接入，则仅应用语句校对阶段。润色须保持变更事实、术语、不确定性表述以及既有语言与前缀不变，不得额外引入结构重设计、翻译或评审流程。若没有可用技能，则直接按现有规则撰写，无需安装或额外确认。

由于 Git 面板中的 `mew-commit-plan` 与 `mew-commit-evidence` 受限于额外的读取文件和工具调用，它们仅使用请求中提供完整全文的写作指引。仅凭技能名称或路径不会自动传入原文；未单独提供全文时，沿用现有规则。即使在校对时，也必须保留 JSON 键名、文件路径、片段编号以及纯 JSON 响应格式。默认模板的更新不会自动同步到用户已创建的技能中，因此只需在 **管理技能** 中按需向已有文件补充所需指令即可。

面对大规模变更，系统会在本地无损压缩重复行、共享的变更前后文本以及相同变更的字典，并将全部变更证据传递出去。若可装入单个数据包，则执行一次规划；否则读取全部数据包并汇总证据后再规划，不会因体积或压缩而遗漏任何文件。仅当变更目的记录与实际 Git 对象匹配时才会引用，不要求源码注释或向量嵌入。仅分析阶段使用压缩数据，实际提交使用完整原文件。详细格式、限制与复核原件契约遵循 [AI 提交执行契约](../../../.mew/docs/development/agent-sessions.md#git-ai-commit-jobs)。

AI 自动提交会在执行实际提交前校验逐文件计划；在常规对话中执行 `/commit` 时，智能体也会在授权范围内遵循相同流程。具体执行与取消范围见 [Git 使用指南](../guides/projects.md#git-operations-panel)。

<a id="language-specific-documentation-skills"></a>
## 分语言文档技能

Mew 提供韩语、英语、日语和简体中文四套文档技能，可在 **管理技能** 中阅读原件。随包原件为只读，各工作流均可禁用、移除或显式恢复。已注册的项目级技能优先于同名通用技能；原生副本需先导入，且作为来源信息展示，不会成为相互竞争的活跃行。

| 默认源语言 | 技能 |
| --- | --- |
| 韩语 | [korean-technical-docs](../../../resources/skills/korean-technical-docs/SKILL.md) |
| 英语 | [english-technical-docs](../../../resources/skills/english-technical-docs/SKILL.md) |
| 日语 | [japanese-technical-docs](../../../resources/skills/japanese-technical-docs/SKILL.md) |
| 简体中文 | [chinese-technical-docs](../../../resources/skills/chinese-technical-docs/SKILL.md) |

新建文档的默认源语言在 **设置 → 语言 → 文档与指引** 中设定。默认值 **跟随回复语言** 采用回复语言；若回复设为 **跟随界面语言**，则采用发起请求时界面的实际语言。用户显式指定的文档语言以及既有项目或文件的语言要求优先于默认设置，因此更改该设置不会导致既有文档被改写为其他语言。若未单独指定且无界面语言信息，则根据当前回复语言指引与用户消息判定源语言；手动编辑过的语言指引不会被重新解析并覆盖。

`project-context-text.ts` 仅传递与同一请求中读取的文档或回复语言指引相匹配、且处于启用状态的最终文档技能路径。若无法判定语言，则传递已启用的各语言入口及选用标准。关闭对应工作流会在下一次请求时移除该自动引用。撰写或修订文档时，先使用源语言技能优化结构与措辞并核查准确性；若用户要求翻译，则直接从定稿源文翻译为各目标语言，再使用对应目标语言技能审校表达与语义。源语言不固定为韩语，未收到翻译请求时不会自动生成或修改其他语言版本。关闭自动项目指引也会一并关闭此文档关联指引；独立的活跃技能目录仍遵循技能设置。

各语言入口串联起完整的文档处理阶段，每个阶段都会读取并遵循下列已安装专业技能的原件。对于韩语源文，先以韩语校对定稿再直译至其他语言；对于英语源文，先以英语校对定稿再直译至其他语言。完成目标语言的翻译校对与语句校对后，再执行最终翻译审阅。

| 阶段 | 实际安装的技能与选型原因 |
| --- | --- |
| 文档结构 | [documentation](https://github.com/mcollina/skills/tree/main/skills/documentation)：涵盖 Diátaxis 中的读者目标以及按文档类型组织的信息顺序。 |
| 韩语校对 | [korean-writing-reviewer](https://github.com/CreatoonForge/korean-writing-reviewer)：内置技术文档配置，覆盖语法呼应、段落衔接与原文保护标准。 |
| 英语校对 | [writing-clearly-and-concisely](https://github.com/softaworks/agent-toolkit/tree/main/skills/writing-clearly-and-concisely)：聚焦段落组织、词句关系与精炼表达。 |
| 日语校对 | [yomiyasu](https://github.com/nanaism/yomiyasu)：提供技术与商务文档参考、保留条件与动作主体的润色准则以及检查脚本。 |
| 简体中文校对 | [tech-doc-style-chinese](https://github.com/Fenng/Tech-Doc-Style-Chinese)：面向使用手册、API 与运维文档，处理长句、术语与记号，并严格区分机器语法。 |
| 翻译与审阅 | 来自 [translating-products-skill](https://github.com/BrunoMiguens/translating-products-skill) 的 `translating-core`、`translating-documentation`、`translating-korean`、`translating-japanese`、`translating-chinese` 与 `reviewing-translations`：分工负责语义翻译、文档语法保护、分语言翻译校对与最终对照审阅。英语翻译校对使用 core 与英语校对技能。 |

原件存放在仓库的 `resources/skills/`，串联说明位于 `resources/skills/technical-docs-common/`。全部 11 个外部技能安装在 `.vendor/` 下，完整保留其原文、参考文档、脚本与许可证。该路径存放外部技能包，不混入人工编写的当前文档描述列表。[依赖记录](../../../resources/skills/dependencies.json)记录了上游仓库、固定提交、逐文件 SHA-256 哈希与分语言职责。原件不做修改；更新时需比对新版原件与配置文件，并同步更新记录与校验测试。运行时不会重新下载外部技能。

源码安装与预构建可执行文件共用同一技能包，不会将其复制到运行时配置文件中。定稿源文属于既定请求内的复核步骤，不需要反复申请已获得的编辑或翻译授权。应结合既有项目政策以及已确定的受众、语言、语气与授权范围，应用结构技能的目录整理与追问流程以及翻译技能的配置要求。遵循项目的子代理权限规则；除非实际执行过，否则不得声称完成了独立审阅或真实母语者审校。

`server/documentation-skills.test.ts` 校验语言设置、后续请求、原件保护、专业技能链接、源码哈希与技能查询；`server/release-runtime.test.ts` 校验分发包中包含的原件、参考资料、许可证与检查脚本范围。

<a id="supported-locations"></a>
## 支持的位置

下文列出外部技能导入候选项与原生 MCP 配置位置。扫描时会考虑 `CODEX_HOME`、`CLAUDE_CONFIG_DIR`/`MEW_AGENT_CONFIG_DIR`、`XDG_CONFIG_HOME`、`KIMI_CODE_HOME`、`HERMES_HOME`、`OPENCLAW_STATE_DIR`/`OPENCLAW_CONFIG_PATH`、`GEMINI_HOME`，以及 Mew 运行时设置中对应的环境变量。自定义启动参数中的任意配置路径、配置文件（profile）或附加技能路径不会被自动解析。

<a id="skills-1"></a>
### 技能

受管通用技能使用 `<DATA_DIR>/skills`，受管项目技能与覆盖配置使用最近项目边界处的 `.mew/skills`。下表目录仅作为导入时的只读发现来源，不是活跃的 Mew 存储目标位置。

| 归属 | 全局路径 | 项目路径 |
| --- | --- | --- |
| 共享 | `~/.agents/skills` | `.agents/skills` |
| Codex | `~/.codex/skills` | `.codex/skills` |
| Claude | `~/.claude/skills` | `.claude/skills` |
| Cursor | `~/.cursor/skills` | `.cursor/skills` |
| OpenCode | `~/.config/opencode/skills` | `.opencode/skills` |
| Kimi Code | `~/.kimi-code/skills` | `.kimi-code/skills` |
| Prime Agent | `~/.prime/agent/skills` | `.prime/agent/skills` |
| Antigravity | `~/.gemini/antigravity/skills` | `.agent/skills` |
| Hermes | `~/.hermes/skills` | 使用共享技能路径 |
| OpenClaw | `~/.openclaw/skills` | `skills` |

扫描会在每个技能入口处停止，不会把嵌套的依赖技能暴露出来。Kimi 与 Prime 根目录下的 `.md` 来源可导入并转换为 `<name>/SKILL.md` 格式。既有的 `.kimi/skills` 与 `~/.gemini/antigravity-cli/skills` 也会被扫描。插件缓存与系统目录视为外部来源，不安全链接不可导入。旧版缓存版本可能会出现在外部列表中，但不会自动生效。子项目与同级项目会被排除；请打开对应项目以管理其技能库。

<a id="mcp-1"></a>
### MCP

| 运行时 | 全局路径 | 项目路径 | 服务器键名 |
| --- | --- | --- | --- |
| Codex | `~/.codex/config.toml` | `.codex/config.toml` | `mcp_servers` |
| Claude | `~/.claude.json` | `.mcp.json`（共享），全局文件中的 `projects[<绝对路径>]`（个人） | `mcpServers` |
| Cursor | `~/.cursor/mcp.json` | `.cursor/mcp.json` | `mcpServers` |
| OpenCode | `~/.config/opencode/opencode.json`、`.jsonc` | `opencode.json`、`.jsonc` | `mcp` |
| Kimi Code | `~/.kimi-code/mcp.json` | `.kimi-code/mcp.json` | `mcpServers` |
| Prime Agent | `~/.prime/agent/settings.json` | `.prime/agent/settings.json` | `mcpServers` |
| Antigravity CLI/IDE | `~/.gemini/config/mcp_config.json` | `.agents/mcp_config.json` | `mcpServers` |
| Hermes | `~/.hermes/config.yaml` | 无 | `mcp_servers` |
| OpenClaw | `~/.openclaw/openclaw.json` | 无 | `mcp.servers` |

若存在 `.kimi/mcp.json` 与 `~/.gemini/antigravity/mcp_config.json`，同样会显示在列表中。Claude 自定义的 `CLAUDE_CONFIG_DIR` 目录中包含 `.claude.json`。Codex 与 Claude 插件缓存内的 `.mcp.json`、`mcp.json` 和 `mcp_config.json` 为只读。Mew 通用 MCP 使用其私有安装注册表，原生配置不会自动复制到其他运行时。

<a id="saving-and-applying"></a>
## 保存与应用

管理窗口在保存前会检查既有修订号与冲突，保存失败时保留草稿。原生来源编辑同样会检查语法与移动冲突；该操作不会连接 MCP 服务器或重启会话，请自行核对对应运行时的生效机制与信任设置。Mew 通用 MCP 具备上文所述的显式连接与认证控件。技能解析遵循[技能库契约](../../../.mew/docs/development/skill-library.md)，分组与使用开关遵循 [MCP 管理契约](../../../.mew/docs/development/mcp-management.md)，原生保存遵循[智能体框架契约](../../../.mew/docs/development/agent-harness.md)。

<a id="sources"></a>
## 参考资料

统一 API 端点与专用服务器分工依据 [Cloudflare 官方 MCP 服务器文档](https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/)。

配置位置与格式已对照以下官方文档与源码核验：[Codex MCP](https://developers.openai.com/codex/mcp/)、[Claude MCP](https://code.claude.com/docs/en/mcp)、[Claude skills](https://code.claude.com/docs/en/skills)、[Cursor skills](https://cursor.com/docs/skills)、[Cursor MCP](https://cursor.com/docs/mcp)、[OpenCode skills](https://opencode.ai/docs/skills/)、[OpenCode MCP](https://opencode.ai/docs/mcp-servers/)、[Kimi 配置](https://www.kimi.com/code/docs/en/kimi-code-cli/configuration/config-files)、[Prime skills](https://github.com/PrimeIntellect-ai/prime-agent/blob/main/packages/coding-agent/docs/skills.md)、[Prime MCP](https://github.com/PrimeIntellect-ai/prime-agent/blob/main/packages/coding-agent/README.md#mcp-integrations)、[Hermes MCP](https://hermes-agent.nousresearch.com/docs/user-guide/features/mcp/)、[OpenClaw skills](https://docs.openclaw.ai/tools/skills)、[OpenClaw MCP](https://docs.openclaw.ai/tools/mcp) 与 [Antigravity MCP](https://antigravity.google/docs/cli/mcp/)。
