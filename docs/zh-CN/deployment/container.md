---
title: "容器部署（Docker 与 Podman）"
created: "2026-12-02"
updated: "2026-12-02"
description: "介绍如何使用官方多架构 OCI 镜像（ghcr.io/s-saens/mew），通过 Docker Compose、独立 Docker 或无根 Podman 部署 Mew，涵盖分离式 PostgreSQL、非 root 卷权限、首次所有者初始化、更新与远程访问。"
상위파일:
  - "_deployment.md"
---

# 容器部署（Docker 与 Podman）

Mew 会在每次统一的 `v<version>` GitHub Release 中，于 `ghcr.io/s-saens/mew` 发布官方多架构 OCI 镜像（`linux/amd64` 与 `linux/arm64`）。

该镜像以非 root 用户（`mew`，UID/GID 为 `1000`）运行，使用 `tini` 作为 PID 1，内置 Node.js 24、`git`、`openssh-client` 以及内置 `tmux`，并将持久化状态保存在容器层之外的 `/data` 与 `/workspace` 目录中。

> **发布说明：** 官方镜像会在打上统一的 `v<version>` 发布标签时推送至 GitHub Container Registry。在发布标签公开前，可在本地仓库检出目录中使用 [`Dockerfile`](../../../Dockerfile) 构建相同镜像。

<a id="1-docker-compose-recommended-for-servers"></a>

## 1. Docker Compose（推荐用于服务器）

仓库中的 [`compose.yaml`](../../../compose.yaml) 会将 Mew 与分离部署的 `postgres:16-alpine` 服务一同启动（供 `/db` 数据库视图使用），默认情况下两个服务均仅绑定至宿主机本地回环地址（`127.0.0.1`）。

下载 `compose.yaml`（或直接使用本地仓库检出目录中的副本）：

```bash
curl -fsSLO https://raw.githubusercontent.com/s-saens/mew/main/compose.yaml
mkdir -p ./workspace
docker compose up -d
```

从容器日志中查看首次管理员初始化链接：

```bash
docker compose logs mew
```

使用全新 `/data` 卷首次启动时，Mew 会输出一个有效期为 60 分钟的一次性私有初始化链接：

```text
[mew] First-time administrator setup required.
[mew] Open this private setup link in your browser (valid for 60 minutes):
[mew]   http://127.0.0.1:5000#setup=<token>
```

在浏览器中打开该 URL 即可创建安装所有者账号。所有者账号创建完成后，初始化令牌随即失效，后续重启将直接进入常规登录界面。

<a id="optional-compose-environment-variables"></a>

### 可选的 Compose 环境变量

在 `compose.yaml` 同级目录下创建 `.env` 文件即可自定义默认值：

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `MEW_IMAGE_TAG` | `latest` | OCI 镜像标签（`latest`、`0.2` 或 `0.2.0`） |
| `MEW_WORKSPACE_PATH` | `./workspace` | 挂载到 `/workspace` 的宿主机目录 |
| `MEW_HOST_BIND` | `127.0.0.1` | 映射端口绑定的宿主机网络接口 |
| `MEW_PORT` | `5000` | 映射到容器 `5000` 端口的宿主机端口 |
| `MEW_UID` / `MEW_GID` | `1000` / `1000` | 容器进程 UID/GID，用于匹配宿主机工作区目录归属 |
| `MEW_PG_PASSWORD` | `mew_dev_password` | 在共享宿主机上部署前请务必修改 |
| `MEW_DB_PORT` | `55432` | Postgres 使用的本地回环宿主机端口（`127.0.0.1:55432`） |
| `MEW_PUBLIC_URL` | *（空）* | 首次所有者初始化链接中输出的基础 URL（例如 `https://mew.example.com`） |
| `MEW_GIT_NAME` / `MEW_GIT_EMAIL` | `mew` / `mew@localhost` | 容器内默认的 Git 提交作者信息 |

<a id="2-standalone-docker-run-without-postgresql"></a>

## 2. 独立运行 `docker run`（不含 PostgreSQL）

PostgreSQL 为可选组件。使用独立 `docker run` 启动 Mew 时不依赖数据库容器，文档编辑、Git、终端与 AI 智能体均可正常使用；在配置 `DATABASE_URL` 之前，`/db` 相关功能会平滑降级。

```bash
docker run -d \
  --name mew \
  --restart unless-stopped \
  -p 127.0.0.1:5000:5000 \
  -v mew_data:/data \
  -v "$PWD:/workspace" \
  ghcr.io/s-saens/mew:latest
```

在全新 `/data` 卷上获取首次所有者初始化链接：

```bash
docker logs mew
```

<a id="3-rootless-podman"></a>

## 3. 无根 Podman

该镜像支持无根 Podman 与 `podman compose`。将宿主机目录绑定挂载至 `/workspace` 时，请添加 `--userns=keep-id`，使 Mew 内新建文件的归属与宿主机用户一致：

```bash
podman run -d \
  --name mew \
  --userns=keep-id \
  -p 127.0.0.1:5000:5000 \
  -v mew_data:/data:Z \
  -v "$PWD:/workspace:Z" \
  ghcr.io/s-saens/mew:latest
```

在未启用 SELinux 强制模式（enforcing）的宿主机上，可省略 `:Z` 后缀。

<a id="4-storage-layout-and-permissions"></a>

## 4. 存储布局与权限

所有可变状态均存放在以下两个容器卷中：

- **`/data`**（`MEW_DATA_DIR`）：所有者账号、登录会话、访客路径规则、Mewlink 设备注册信息、容器 `HOME`（`/data/home`）、XDG 配置/状态/缓存，以及用户自行安装的独立智能体 CLI。**执行大版本升级前请先备份 `/data`。**
- **`/workspace`**（`MEW_WORKSPACE`）：项目目录与文件。仅挂载计划对 Mew 及其终端开放的目录。

如果将宿主机目录绑定挂载至 `/data` 而非使用命名卷，请确保该目录对容器 UID（默认 `1000:1000`）可写：

```bash
mkdir -p ./data ./workspace
chown -R 1000:1000 ./data
```

也可以传入 `--user "$(id -u):$(id -g)"`（或在 Compose 中设置 `MEW_UID` / `MEW_GID`），让容器以宿主机当前用户的 UID/GID 运行。

<a id="5-updating-mew-in-a-container"></a>

## 5. 在容器中更新 Mew

容器环境采用不可变 OCI 镜像更新方式（`MEW_INSTALL_CHANNEL=container`）。在应用内打开 **菜单 → 更新** 时，系统会检查最新的统一 `v<version>` GitHub Release，并在 `!` 浮层中显示可用更新与镜像拉取指引。安装在 `/data` 下的智能体 CLI 会在重建容器镜像时保留，并可独立更新。

使用 Docker Compose 更新：

```bash
docker compose pull
docker compose up -d
```

使用独立 Docker 更新：

```bash
docker pull ghcr.io/s-saens/mew:latest
docker rm -f mew
# Re-run your `docker run` command with the same `mew_data` and `/workspace` volumes
```

<a id="6-account-management-and-recovery"></a>

## 6. 账号管理与恢复

在运行中的容器内执行宿主机账号 CLI：

```bash
# List the current installation owner
docker exec mew node /app/server/usersCli.js list

# Reset the owner password (prints a temporary password)
docker exec mew node /app/server/usersCli.js reset owner@example.com

# Recover a missing owner account
docker exec mew node /app/server/usersCli.js recover-owner
```

<a id="7-security-and-remote-access"></a>

## 7. 安全与远程访问

- 容器内部，Mew 监听 `0.0.0.0:5000`（`MEW_BIND=0.0.0.0`）以便 Docker/Podman 进行端口转发；同时 `compose.yaml` 与 `docker run` 示例在宿主机侧仅绑定 `127.0.0.1:5000`。
- 不要将 `5000` 端口直接暴露到公网网卡的 `0.0.0.0`。请通过 **Mewlink**（**菜单 → Mewlink**）、**Tailscale Serve**、**Cloudflare Tunnel**，或配置了 HTTPS 的反向代理对外提供访问；反向代理须在根路径 `/` 转发 `Host`、`X-Forwarded-Proto: https` 以及 WebSocket 升级请求。
- 有关反向代理与备份要求，请参阅[安全运维规范](../operations/security.md)与[部署运维手册](../operations/deployment.md)。

<a id="8-building-the-image-locally-from-source"></a>

## 8. 从源码在本地构建镜像

无需等待 GHCR 发布，直接从本地仓库检出目录构建镜像：

```bash
docker build -t ghcr.io/s-saens/mew:local .
MEW_IMAGE_TAG=local docker compose up -d
```
