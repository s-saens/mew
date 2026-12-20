---
title: "部署"
created: "2026-09-11"
updated: "2026-10-29"
description: "汇集面向自托管服务器运维人员的源码安装、HTTPS、更新、备份与恢复指南。项目发布与中心服务运维流程另行维护在独立的维护文档中。"
상위파일: "../README.md"
---
# 部署

如需在个人计算机上首次安装，请参阅[安装指南](../guides/getting-started.md)。本文档汇集面向自托管服务器运维人员的安装、HTTPS、更新与恢复指南。

- [容器部署（Docker 与 Podman）](container.md)：多架构 `ghcr.io/s-saens/mew` 镜像、分离式 Postgres 的 Compose 部署与无根 Podman
- [原生服务器安装](native.md)：专用操作系统用户、HTTPS、systemd 与备份
- [部署前后检查](../operations/deployment.md)
- [访问、安全与恢复](../operations/MOC.md)

<a id="project-maintenance-procedures"></a>

## 项目维护流程

面向 Mew 项目发布者的 [CLI 发布流程](../../../.mew/docs/operations/cli-release.md)，以及面向中心服务运维人员的 Mewlink 部署（私有文档 `mew-link/docs/operations/remote-central.md`）和邮箱登录部署（私有文档 `mew-link/docs/operations/email-login.md`）均在项目文档中维护。普通宿主机安装与中心服务属于不同的部署目标，执行前请核对各文档的实际发布、应用与验证状态。
