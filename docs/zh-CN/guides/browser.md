---
title: "在新标签页中打开项目应用"
description: "介绍如何通过端口号或命令输出的链接打开正在运行的应用，如何为每个应用使用独立地址，如何使用隧道或 Mewlink，以及如何处理 localhost OAuth 回调。"
created: "2026-09-04"
updated: "2027-01-01"
---

<a id="open-host-localhost-apps"></a>
<a id="find-running-localhost-apps"></a>
<a id="browse-with-host-chrome"></a>
<a id="open-a-running-project"></a>

## 打开正在运行的项目

如果知道端口号，请在 Mew 地址末尾加上 `/p:4321`。例如，打开 `https://mew.example/p:4321` 即可访问 Mew 宿主机上的 `http://localhost:4321/`。请将 `4321` 换成应用的 HTTP 端口号。你也可以将 `/p:4321/docs` 等特定页面加入书签。

如果尚未登录，Mew 会先显示登录页面。登录后，浏览器会在同一标签页中自动打开指定的页面。访问应用需要终端权限。退出登录后就无法继续访问应用。

使用 Mewlink 时，请在设备地址末尾加上相同的路径。如果启动器不支持这种地址格式，请使用 **找到的服务器**。

打开项目的 **▶ 命令按钮**，在 **找到的服务器** 下选择正在运行的命令所输出的地址。例如，如果命令输出了 `http://localhost:5173`，应用会在当前设备的新浏览器标签页中打开。你也可以从 **构建**、**部署** 或 **结果与发布** 打开已配置的结果，或在终端中点击本地应用链接。[命令按钮与结果](commands.md)。

无论你是直连宿主机、通过单端口隧道访问 Mew，还是通过 Mewlink 连接，操作方式完全相同。Mew 会将请求转发到宿主机上正在运行的应用。使用预览标签页期间，请保持开发服务器运行；如果预览已过期，从工作区重新打开即可。外部结果链接会直接在对应网站打开。

<a id="give-each-app-its-own-address"></a>

## 为每个应用使用独立地址

通过直连或隧道访问时，应用默认在 Mew 地址下的隔离框架中打开。部分应用无法在这种方式下运行，例如需要读取自身内嵌页面的编辑器。如果你有自己管理的域名，可以为每个端口分配独立地址。这样，应用的运行效果与在 `localhost` 上打开时一致，内嵌页面、存储和 Service Worker 均可正常使用。

1. 将 `*.example.com` 指向提供 Mew 服务的隧道或 HTTPS 代理。代理必须保留原始 `Host` 请求头，并支持 WebSocket。
2. 在[服务器配置](../configuration/environment.md#server-settings)中添加 `MEW_PREVIEW_ORIGIN=https://p{port}.example.com`，然后重启 Mew。`{port}` 需原样保留。
3. 像以前一样，在 Mew 地址后打开 `/p:4321`。Mew 确认登录后，会将标签页转到 `https://p4321.example.com`。

使用 Cloudflare Tunnel 时，请为 `*.example.com` 添加已发布应用路由，服务与 Mew 路由相同，并将该路由放在特定主机名的路由之后。在 **DNS Records** 中，检查是否存在名称为 `*`、目标与 Mew 记录相同且已启用代理的 `CNAME` 记录；如果没有，请添加。Cloudflare 默认证书仅覆盖一级子域名，因此请使用 `p{port}.example.com`，而不是 `p{port}.mew.example.com`。

访问任何应用地址都需要登录 Mew。登录失效后，再次打开该地址会转到 Mew 登录页面，登录后返回应用。在尚未打开过该应用的浏览器中，请从 `/p:4321` 开始访问。如果应用通过 `http://localhost:3000` 等固定地址调用其他端口，仍会在当前浏览设备上查找该地址。在这些地址上运行的应用可以为上级域名设置 Cookie，因此运行不受信任的应用时，请使用单独的域名。Mewlink 使用自己的应用地址，不受此设置影响。

<a id="login-screen"></a>

## 登录页面

智能体、GitHub 与 MCP 登录均会在你的浏览器中打开对应服务商的授权页面，按 Mew 中的提示操作即可。部分服务商会要求输入设备码、返回授权码或粘贴回调地址。若某个项目会将自身的 OAuth 回调发送至 `localhost`，该回调地址必须是当前浏览设备可访问的地址。打开项目预览并不会将你本地设备的 localhost 映射到 Mew 宿主机。[智能体登录方式](../configuration/agent-runtimes.md#model-and-permission-defaults-and-runtime-selection)。
