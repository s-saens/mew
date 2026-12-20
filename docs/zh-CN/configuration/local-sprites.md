---
title: "连接外部 local-sprites MCP"
description: "说明如何通过 MCP 连接独立于 Mew 的 local-sprites 工具，先用纯图像模型生成并选定代表图，再继续生成动画与可选的 Mewpet 注册，同时明确复用与分发边界。"
created: 2026-10-19
updated: 2026-10-19
상위파일: "agent-harness.md"
---

# 连接外部 local-sprites MCP

`local-sprites` 是独立于 Mew 的开源工具，其生成代码、Python 依赖与模型权重不包含在 Mew 分发包中。该工具也可在其他 MCP 客户端中复用，安装、模型、生成与校验指南均由该独立项目的 `README.md` 维护。详见[决策 0021](../../../.mew/docs/decisions/0021-external-local-sprites.md)。

<a id="connect-to-codex"></a>
## 连接到 Codex

当前工具源码位于 `/home/saens/dev/local-sprites`，已安装的模型、虚拟环境与工作数据位于 `~/.local/share/mew-sprites`。既有数据会被保留，无需重新下载。全新安装的默认数据目录为 `~/.local/share/local-sprites`。

以下为当前安装实例的示例，其中 Mew 生效的 `DATA_DIR` 为 `/home/saens/dev/mew/.data`。在其他安装环境中，请将源码、Python、数据与皮肤目录替换为实际的绝对路径。详见 [Mew 数据位置](../../../.mew/docs/development/architecture.md#server-state-files-data)。

```bash
"$HOME/.local/share/mew-sprites/venv/bin/python" \
  /home/saens/dev/local-sprites/register_mcp.py \
  --runtime codex \
  --python "$HOME/.local/share/mew-sprites/venv/bin/python" \
  --sprites-home "$HOME/.local/share/mew-sprites" \
  --skins-dir /home/saens/dev/mew/.data/mewpet/skins
```

如需将已有的 `local-sprites` 配置项从旧路径迁移过来，请附加 `--replace`；其他 MCP 配置项会被保留。注册过程不依赖 Mew 源码目录或 Node.js。在其他客户端中，可使用 `--print-config` 获取 stdio 配置，并按该客户端的格式进行注册。若无需注册 Mewpet 皮肤，可省略 `--skins-dir`。

<a id="use-in-chat"></a>
## 在对话中使用

注册完成后，在 Mew 中打开 **新建 Codex 对话**，调用 `local_sprite_status` 检查安装状态、GPU 与注册路径。示例指令：**「以附件图片为参考画一只 Mewpet，生成待机、行走和抓起动画，并向我展示结果。」** 参考图为可选项，如需提供，请传入智能体可访问的本地路径。

智能体会先通过 `generate_character` 调用纯图像模型生成代表图，并使用 `get_sprite_job` 与 `preview_character` 展示结果。如果仅请求了代表图，流程到此结束。用户选定图像后，智能体将对应的 `character_job_id` 或所选图像的本地路径传入 `generate_sprites` 生成动画，再通过 `preview_sprites` 检查。生成完成仅代表文件已就绪，角色外观与动画质量须对照实际输出核查。当前动作生成仍处于实验阶段，存在尚未解决的外观变形、多余物体及循环衔接问题，必须逐一检查原始帧与 GIF。

如果用户请求注册，智能体会通过 `install_sprite_skin` 将皮肤添加到指定的 `<DATA_DIR>/mewpet/skins`，随后即可在 **设置 → Mewpet** 中选用。[皮肤格式](../../../.mew/docs/features/appearance-accounts-operations/mewpet-mascot-notifications-and-breaks.md#registering-skins-from-files)由 Mew 定义；安装或连接该生成工具无需重新构建或重启 Mew。
