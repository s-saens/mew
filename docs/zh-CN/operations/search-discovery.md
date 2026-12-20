---
title: "公开介绍页与工作区的搜索策略"
description: "说明已安装 Mew 工作区的 noindex 与 robots 响应及其在直连、开发与 P2P 访问中的适用范围，并另行关联产品站点可见性计划与按日期记录的评估报告。"
created: 2026-10-23
updated: "2026-10-29"
---

# 公开介绍页与工作区的搜索策略

Mew 宿主机是用于文档、代码与智能体的工作区。请将旨在获取搜索流量的公开产品介绍页与已安装的工作区区分开来。产品当前的公开一手来源是[官方仓库 README](https://github.com/s-saens/mew#readme)，Mewlink 的定位遵循[项目介绍](../../../README.zh-CN.md#open-it-from-another-device)与域名决策（私有文档 `mew-link/docs/decisions/0005-mewlink-domain-and-private-dashboard.md`）。

<a id="current-workspace-policy"></a>

## 当前工作区策略

依据[索引边界决策](../../../.mew/docs/decisions/0057-workspace-search-indexing.md)，宿主机的直接 HTTP 响应与 Vite 开发响应均返回 `X-Robots-Tag: noindex, nofollow`。HTML 入口页也包含相同的 robots 元数据，并提供说明产品定位的标题与描述。P2P 访问沿用相同的宿主机 HTTP 处理逻辑，并在转发请求/响应头列表中保留 `X-Robots-Tag`。用户必须重新构建并应用新版前端界面，已安装的 HTML 中才会包含该 robots 元数据。

`GET /robots.txt` 与 `HEAD /robots.txt` 返回状态码 200、`text/plain` 与 `Cache-Control: no-cache`，响应内容如下：

```text
User-agent: *
Allow: /
```

允许抓取请求本身是为了让爬虫能够读取页面的 `noindex` 指令。如果同时使用 `Disallow: /` 与 `noindex`，可能导致爬虫无法看到 `noindex`。该做法依据 [Google 关于屏蔽编入索引的指南](https://developers.google.com/search/docs/crawling-indexing/block-indexing)。robots 与 noindex 属于供搜索引擎爬虫遵守的搜索策略，真正的访问控制由既有的[身份认证与文件权限](security.md)强制执行。

面向访客开放的文档与文件以及未知的 SPA 路径同样遵循宿主机响应策略；为保持路由兼容性，SPA 的 200 回退响应继续保留。浏览器演示版的既有 `noindex` 设置亦保持不变。独立中心服务的公开介绍页、控制台、设备连接页以及 `app.mew.run` 的响应均不在本宿主机中间件的管辖范围内，须另行检查。

产品介绍站点的可见性计划维护在[业务运营文档](../../../.mew/docs/business/search-discovery.md)中，当时的评估记录维护在[调研记录](../../../.mew/docs/research/search-discovery-baseline.md)中。
