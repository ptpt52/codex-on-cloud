# 自动检查

**简体中文** · [English](ci.en.md)

[工作流](../.github/workflows/check.yml)在推送 master、Pull Request 和手动触发时运行；相同分支的新运行取消旧运行。结果属于具体提交，不从本地检查或历史部署推断当前 CI 已通过。

## 作业与范围

| 作业 | 主要检查 |
| --- | --- |
| backend | 脚本语法、ESLint、流控预算类型、版本和兼容清单、双语链接、Node、Python、Go race／vet／mod verify、actionlint |
| gateway | 固定 Wrangler／workerd、SQLite、HTTP／WSS 和路由持久化 |
| terminal | 最小生产依赖、隔离 tmux／PTY、终端生命周期 |
| selfhost | 真实 Caddy / coturn、TLS 与 Cookie 路由、强制 relay、真实 Go 助手的节点路径转发、隔离 Linux NAT 打洞 |
| browsers | Chromium 电脑／手机／平板，Firefox，WebKit 电脑／手机／平板的兼容规格 |
| chromium-regression | 独立运行完整手机／电脑 Chromium 回归 |
| native | 隔离 Xvfb、XFCE、tmux、noVNC、文件／指针／映射及助手构建 |

版本和时限以工作流与锁文件为准。失败产物由 Actions 保留，可能包含临时测试实例的截图与 trace，不使用生产账号或 Token。

浏览器系统依赖安装失败时，CI 会换到下一处通过 Ubuntu 签名验证的镜像，刷新索引后再安装。可选镜像最多三个。系统依赖装齐后才下载锁定版本的浏览器。

WebKit 平板配置使用三个分片。Chromium 的电脑、手机和平板，Firefox 电脑，以及 WebKit 的电脑和手机配置各使用两个分片。每个分片使用一个 worker。浏览器矩阵最多同时运行五项作业。仅修改文档的 PR 跳过这套矩阵与独立的 Chromium 回归，合并后的推送和手动触发仍运行两套检查。

## 本地执行

基础命令见[测试与验证](verification.md)，兼容环境准备见[浏览器矩阵](compatibility.md)。

原生检查需要对应系统依赖，在隔离开发环境按需执行：

```sh
npm run test:lifecycle
npm run test:supervision
npm run test:display
npm run test:viewport
npm run test:pointer
npm run test:terminal-only
npm run test:forward
npm run test:forward:agents
npm run test:serial
npm run test:forward:publication
npm run test:selfhost:edge
npm run test:turn
npm run test:rtc:nat
npm run test:forward:entry
```

`test:recovery` 和 `TERMINAL_TEST_SYSTEMD=1 npm run test:terminal-only` 还需要可用的 systemd 用户管理器，只操作唯一命名的临时服务。普通进程组检查不等同于 systemd cgroup 验收。

`test:display` 还需要 Playwright 对应的 Chromium，可用 `CHROME_PATH` 指定现有 Chrome。它使用真实浏览器、隔离 Xterm／PTY 和 `setsid` 测试程序，连续往返网页与桌面五轮，逐次核对程序实际收到的尺寸、进程和输入字节；认证与桌面像素使用 fixture，不操作生产 Codex。有 systemd 用户管理器时，可按实际服务启动方式补测：

```sh
TERMINAL_REDRAW_SYSTEMD=1 npm run test:display
TERMINAL_REDRAW_SYSTEMD=1 TERMINAL_ROUNDTRIP_DIRECT=1 npm run test:display
```

第二条通过 WebRTC 复测相同连续切换；默认使用中转。以上测试均不通过点击远端内容或发送翻页键触发重绘。

真实浏览器引擎、真实内核／网络和模拟上游分别计入验证范围；跨平台构建不代表 Windows／Mac 或 USB 硬件真机验收。完整历史记录见[归档](archive/README.md)。

## 失败时如何定位

1. 打开 Actions 中对应提交的运行记录，先看失败作业及具体步骤；被新提交取消的运行不视为失败。
2. 在日志中找到第一个失败断言或退出原因，再下载该作业的截图、trace 等产物。
3. 按上表选择本地命令，在隔离环境重现；区分依赖 / 网络准备失败、真实代码问题和已过时的行为断言。
4. 修复后先运行受影响规格，再完成对应检查；推送后核对新提交的 CI，不沿用上一提交的结论。

浏览器动画或异步状态使用有界条件轮询；涉及授权过期时使用可控时钟或明确时间推进。不要依赖极短的实际过期时间、无限等待、跳过断言或扩大重试次数掩盖失败。测试预期应与当前用户行为一致，例如查找工具条在程序翻页后继续保留。

验证空闲连接回退时，粘贴成功和输入回执不代表输出已消费：还需等待绘制回调、批量消费确认以及这些确认的流回执。连接切换规格用延迟绘制覆盖此边界；存在未确认输入时仍按原有安全规则新建逻辑会话，不自动重发。

[文档目录](README.md) · [部署选择](deployment.md) · [维护排障](operations.md)
