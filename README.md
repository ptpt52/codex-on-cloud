# Codex on Cloud

**简体中文** · [English](README.en.md)

把自己的 Linux 主机变成浏览器工作台，在电脑、平板或手机上使用终端、图形桌面和 Codex。关闭网页或网络断开时，任务仍在主机上运行。重新连接后可以接着工作，之前的提示词和审批决定也不会重复提交。

项目以普通 Linux 用户运行，无需 Docker，每套工作台面向一位管理员。每位部署者使用自己的主机、域名、账户和凭据，部署不依赖作者的服务。

## 先选择模式和入口

先选工作区模式，再选访问入口。两种模式都自带文件中转，屏幕锁、临时账号、TCP／串口映射和 WebRTC 可按需启用。

| 工作区模式 | 提供的能力 |
| --- | --- |
| `desktop`，默认 | XFCE 桌面、网页终端、多终端、文件中转；安装检查需要 Codex CLI |
| `terminal` | 纯网页终端、多终端、文件中转；不安装图形组件，Codex CLI 可选 |

两种模式都支持以下入口，多节点可混合接入不同模式：

| 访问入口 | 准备什么 | 浏览器访问 |
| --- | --- | --- |
| 本机 / SSH 转发 | Linux 节点，远程时需 SSH | `http://localhost:36080` |
| [Cloudflare 单节点](docs/cloudflare.md) | 自己的 CF 账户、域名、Tunnel | 节点的独立 HTTPS 域名 |
| [Cloudflare 网关](docs/gateway.md) | Worker / DO、固定域名、每节点独立后端与 Tunnel | `/__nodes/` 选择全局默认节点 |
| [自建中转中心](docs/selfhost-server.md) | 一台 Ubuntu 24.04 公网服务器和一个域名 | 首页列出节点，按 `/node/<slug>/` 分别访问 |

只用一台机器，可先选本机 / SSH 或独立域名；需要多个节点，再选 CF 网关或自建中心。Cloudflare 网关切换全局默认节点；自建中心为各节点保留固定路径，可分别打开。两种方案都不迁移任务或文件。

完整组合与命令见[部署选择](docs/deployment.md)，执行时按[部署检查清单](docs/deployment-checklist.md)逐项验收。中心服务器的安装命令与工作台节点不同；接入已有中心只需按[节点接入](docs/selfhost-node.md)操作。

## 快速安装一个节点

准备支持 systemd 用户服务的 Linux、Node.js 22+ / npm 和 Python 3.8+。工具版本及 PATH 见[节点工具与依赖](docs/node-prerequisites.md)。桌面模式需先安装自己的 Codex CLI；实际使用 Codex 时自行完成登录，安装器不代为安装或修改 Codex 配置。

```sh
git clone https://github.com/ptpt52/codex-on-cloud.git
cd codex-on-cloud
```

以普通用户选择一条命令：

```sh
# 完整桌面，包含网页终端
npm run deploy -- --mode desktop --install-deps --enable-linger

# 或：纯网页终端
npm run deploy -- --mode terminal --install-deps --enable-linger
```

系统依赖已齐可省略 `--install-deps`；不需要无人登录运行时可省略 `--enable-linger`。仅这两项按需使用 sudo；它们不安装 Node、Go 或 Codex。**以上命令不构建端口映射助手**：需要助手下载时，还须在最终入口确定后完成[助手构建与四平台验收](docs/deployment-checklist.md#3-需要助手时完成构建与发布)。

希望逐步安装、核对每一步结果时，使用[手动部署指南](docs/manual-deployment.md)，包含依赖、初始化、服务安装与启动、SSH 和最终入口验收。它与上面的一键部署选择一种起步方式；已有部署按[维护指南](docs/operations.md)更新。

访问 `http://localhost:36080`，在部署主机的私有文件 `secrets/credentials.txt` 查看账号密码。远程主机可先在自己的电脑运行：

```sh
ssh -N -L 36080:127.0.0.1:36080 user@your-server
```

面板和 helper 保持回环监听，VNC 使用私有 Unix socket，无需向公网开放 36080 或 VNC 端口。

安装、完成最终入口接入或更新后，执行 `npm run verify:deployment` 获取自动验收报告；需要助手时增加 `-- --forward`，明确验证账号时增加 `--login`。自动通过后继续完成报告中的人工项，详见[部署后验收](docs/deployment-verification.md)。

## 接入自己的域名

按实际需要选择一种主入口：

- **Cloudflare 单节点**：将自己的 API Token 私有保存到 `secrets/cf_token`（0600），执行 `npm run deploy -- --domain desk.example.com --zone example.com`。权限与无 API Token 的手动方式见[Cloudflare 接入](docs/cloudflare.md)。
- **Cloudflare 多节点**：按[网关部署](docs/gateway.md)建立固定入口，再登记各节点；日常网页切换不使用 CF 管理 Token。已有独立域名按[迁移流程](docs/gateway-migration.md)接入。
- **已有自建中心**：节点按[接入说明](docs/selfhost-node.md)领取 key、运行 `server:join`，不需要 CF 账户或每节点独立证书。需要自己提供中心时，先看[中心部署](docs/selfhost-server.md)。

所有示例域名、IP 和用户名都需替换。TCP / 串口助手在最终入口接入后构建，构建需固定 Go 1.26.4，见[助手发布](docs/forward.md#构建与全新替换)。中心 / 网关接入凭据、工作台密码、助手 key 各有用途，见[凭据对照](docs/access.md#凭据对照)。

## 使用与维护

[使用工作台](docs/usage.md) · [文件中转](docs/files.md) · [访问权限](docs/access.md) · [端口映射](docs/forward.md) · [日常维护](docs/operations.md)

Windows 助手的[代码签名政策](docs/windows-signing.md)说明了如何核对发布者和数字签名，以及怎样在自己的节点上分发签名包。

粘贴与 Enter 分开操作，终端粘贴使用 Ctrl+Shift+V。普通更新保留任务宿主；面板重启后，助手按已保存规则重建映射，旧 TCP 由客户端重连。仅前端资源更新可热发布，文档变更无需重启服务。

已有部署不能通过重复安装在线转换工作区模式。工作台拥有部署用户的本机权限，不提供文件系统沙箱；同一域名下的多节点必须相互信任。真实凭据、工作区和运行状态不进入 Git。

## 交给 AI 部署

支持 `AGENTS.md` 的编码助手可读取仓库部署指引；其他 AI 请明确要求先读该文件和[共用检查清单](docs/deployment-checklist.md)。可复制下面的请求，填写自己的选择：

```text
请先阅读 AGENTS.md 和 docs/deployment-checklist.md，再部署本仓库。
工作区（部署节点时）：desktop / terminal（选一项）
入口：本机或 SSH / CF 单节点 / CF 网关 / 已有自建中心 / 新建自建中心（选一项）
端口映射助手：需要 / 不需要（选一项）
域名、节点 slug 等：填写自己的信息；已有部署优先读取现有配置。
凭据通过私有文件或交互输入提供，不打印到聊天或日志。
请按清单验证实际入口和所选功能；需要助手时必须构建并核对四个平台下载。
请运行 verify:deployment 并读取人工项；JSON 使用 npm run --silent verify:deployment -- --json，明确需要时增加 --login 和 --forward。
未完成、无法验证或需要我操作的步骤请明确列出，不以进程启动成功代替部署完成。
```

人工执行使用同一份清单。仓库指引能减少遗漏，但不能保证所有 AI 都会自动读取，也不能代替目标设备和实际网络验收。

[完整文档目录](docs/README.md) · [配置参考](docs/deployment-config.md) · [架构与安全边界](docs/architecture.md) · [测试与验证](docs/verification.md) · [许可证](docs/licenses.md)
