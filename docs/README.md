# 文档目录

**简体中文** · [English](README.en.md)

部署时先选工作区模式，再选访问入口和需要的功能。完整桌面和纯网页终端都支持本机、Cloudflare 或自建中转入口。部署者使用自己的账户、配置和凭据。

## 按任务找入口

| 当前任务 | 阅读顺序 |
| --- | --- |
| 第一次安装自己的工作台 | [选择组合](deployment.md) → [执行与验收清单](deployment-checklist.md) → [准备工具](node-prerequisites.md) → 执行对应安装指南 |
| 希望逐步执行安装命令 | [手动部署节点](manual-deployment.md)，再完成所选公网 / 多节点入口 |
| 交给 AI 部署，或人工检查是否遗漏 | [共用检查清单](deployment-checklist.md) → [部署后自动验收](deployment-verification.md)，提供自己的模式、入口和助手需求；AI 先读 [AGENTS.md](../AGENTS.md) |
| 接入管理员已建好的中转中心 | [节点接入与恢复](selfhost-node.md)，无需先安装中心 |
| 用自己的公网服务器统一接入节点 | [中心部署](selfhost-server.md) → [中心管理](selfhost-admin.md) → [节点接入](selfhost-node.md) |
| 用自己的 Cloudflare 域名 | [单节点接入](cloudflare.md)；多节点继续看[网关部署](gateway.md) |
| 维护已有部署 | [更新与排障](operations.md)，按改动范围加载所需服务 |
| 忘记登录或屏幕锁密码 | [凭据对照与密码重置](access.md)，先确认要维护哪一类账号 |
| 发现连接或传输异常 | [维护排障表](operations.md#常见故障) → 对应功能指南 → [实际入口验收](verification.md#自己部署后的验收) |

工作台节点的命令使用部署时的普通 Linux 用户；自建中心安装使用 sudo。当前指南中的域名、IP、用户名和文件路径都是示例，替换后再执行。

## 安装与接入

| 文档 | 内容 |
| --- | --- |
| [部署组合](deployment.md) | 工作区、入口的区别，常用组合及安装命令 |
| [手动部署节点](manual-deployment.md) | 两种模式的系统包、npm 依赖、初始化、用户服务和验收顺序 |
| [部署检查清单](deployment-checklist.md) | 人工 / AI 共用流程、最终入口、助手四平台构建和完成标准 |
| [部署后自动验收](deployment-verification.md) | 综合检查命令、节点／中心、可选登录、四平台助手及 JSON 报告 |
| [节点工具与依赖](node-prerequisites.md) | 固定版本、PATH、Node / Go 与系统依赖的职责 |
| [纯终端模式](terminal-only.md) | 不使用图形栈的节点安装与生命周期 |
| [Windows WSL](wsl.md) | systemd、发行版启动与镜像网络 |
| [Cloudflare 接入](cloudflare.md) | 自己的域名、Token 权限、自动 / 手动 Tunnel |
| [Cloudflare 网关](gateway.md) | Worker / DO、节点登记、网页切换全局默认节点 |
| [独立域名迁入网关](gateway-migration.md) | 保留旧入口、增加私有后端、验收和回滚 |
| [自建中心部署](selfhost-server.md) | Ubuntu 公网服务器、DNS、TLS、端口、更新与恢复 |
| [自建中心管理](selfhost-admin.md) | 公开首页、管理员登录、授权和节点操作 |
| [自建中心节点](selfhost-node.md) | 本机部署、接入 key、重新授权、退出和故障恢复 |

## 日常使用与维护

| 文档 | 内容 |
| --- | --- |
| [使用工作台](usage.md) | 终端标签、重命名、手机输入、显示与节点入口 |
| [浏览器偏好](browser-preferences.md) | 当前设备的显示设置与共享服务器设置 |
| [文件中转](files.md) | 上传下载、同名替换、临时配额、HTTPS / 直连 |
| [屏幕锁与临时访问](access.md) | 权限、密码保存提示、映射保留和后台重置 |
| [终端快捷键](shortcuts.md) | 输入助手的固定按键与程序翻页 |
| [共享 Bash 开发环境](shell-environment.md) | 系统／网页终端的工具、PATH、语言、用户设置与生效范围 |
| [TCP 端口映射](forward.md) | 双向映射、AI 提示词、Windows / Mac 助手与构建发布 |
| [串口接入](serial.md) | 助手授权、通信参数、设备权限与硬件边界 |
| [直连与中转](lan.md) | IPv4 / IPv6、TURN、端口和网络诊断 |
| [维护指南](operations.md) | 更新、状态、日志、备份与故障排查 |
| [配置参考](deployment-config.md) | 配置项、持久化位置与生效服务 |
| [服务恢复](reliability.md) | 浏览器、面板与任务宿主的生命周期 |
| [前端更新](ui-updates.md) | 热发布、版本配套和旧文件助手迁移 |
| [Windows 助手签名](windows-signing.md) | 发布者、签名、文件摘要与签名包分发 |

## 开发与进阶参考

- [架构与安全边界](architecture.md)
- [WebRTC 协议与恢复](network-protocol.md)、[网络可靠性](network-reliability.md)、[映射协议与发布](forward-protocol.md)
- [测试与验证](verification.md)、[CI](ci.md)、[浏览器兼容性](compatibility.md)
- [旧 DNS 接管](dns-switch.md)：已有单节点入口维护；网页切换优先看对应网关或中心说明。
- [CF IP 延迟排序](cf-latency.md)：独立的路由器工具，与工作台部署无关。
- [许可证与第三方声明](licenses.md)
- [历史归档](archive/README.md)：旧测试、特定环境和设计记录，不作为当前安装步骤。

## 文档维护约定

用户操作放在功能指南，协议参数和资源上限放在开发参考。中文是默认入口，每篇文档都链接到对应译本。命令、功能或限制有变更时，同步更新两种语言；正文中的相对链接指向同语言页面。版本和命令以锁文件、脚本及当前 CLI 为准，测试结果注明适用环境。部署现场域名、凭据、绝对路径和临时产物保存在仓库外，示例统一使用占位值。

部署选择以 [deployment.md](deployment.md) 为入口，完成标准以[共用检查清单](deployment-checklist.md)为准；[自动验收](deployment-verification.md)解释命令与报告，[测试与验证](verification.md)解释开发规格和真机边界。配置默认值以[配置清单](deployment-config.md)为参考，更新与重启范围以[维护指南](operations.md)为参考。
