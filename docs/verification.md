# 测试与验证

**简体中文** · [English](verification.en.md)

本页说明如何验证自己的代码和部署，不提供跨环境通用的“已通过”结论。测试结果以当前提交、实际环境和 [CI 配置](../.github/workflows/check.yml)为准；历次结果在[历史记录](archive/verification.md)。

## 开发检查

在隔离开发目录安装锁定依赖，再执行：

```sh
npm ci
npm run test:env
npm run check
npm test
npm run test:desktop
```

`npm run test:env` 只报告本机环境。它对照 CI 版本检查 Node.js 和 Go，查找 tmux、script、Xvfb 和 x11vnc，并探测网卡枚举、IPv4 / IPv6 回环监听以及 Chromium 的本地 WebRTC 候选地址。警告不跳过测试，也不改变测试结果。该命令不安装工具，不连接外部 STUN 服务。

后端变更至少完成上述三类检查；浏览器行为变更增加浏览器测试。不要为运行测试在活动纯终端部署中补装整套开发依赖。

```sh
# 使用自己已安装的 Chrome，或安装锁定 Playwright 对应的浏览器
CHROME_PATH=/usr/bin/google-chrome npm run test:browser -- --workers=2
npm run test:compat
```

兼容矩阵、系统库要求及真机边界见[浏览器兼容性](compatibility.md)。

## 桌面中文输入与焦点

```sh
CHROME_PATH=/usr/bin/google-chrome npm run test:browser -- test/browser/desktop-input.spec.mjs
npm run test:browser -- test/browser/desktop-touch-input.spec.mjs
npm run test:browser -- test/browser/ios-dictation.spec.mjs
npm run test:desktop-input
DESKTOP_IME_TEST_DIRECT=1 npm run test:desktop-input
DESKTOP_IME_TEST_STANDBY=1 npm run test:desktop-input
DESKTOP_IME_TEST_CACHE=1 DESKTOP_IME_TEST_DIRECT=1 npm run test:desktop-input
DESKTOP_IME_TEST_IOS=1 npm run test:desktop-input
DESKTOP_IME_TEST_IOS=1 DESKTOP_IME_TEST_DIRECT=1 npm run test:desktop-input
```

浏览器规格验证中文提交一次、选字 Enter 隔离、按键顺序、焦点恢复、偏好、缓冲上限和结果未知后不重发；输入回执必须来自父页面，子页面自发的成功消息不能释放等待队列。WebKit 需特别回归异步回执来源。面板规格也检查选字期间 Escape 保留草稿，以及普通 Escape 关闭后回到入口按钮。原生规格使用隔离 Xvfb、x11vnc、noVNC 和项目同款粘贴绑定的 xterm，检查实际收到的中文 / emoji 字节、英文按键及独立 Enter；桌面管理与认证使用 fixture，不操作生产任务。

输入专项也覆盖合成结束后再次插入相同文字、迟到的合成回声、死键 / 未识别输入法按键及在途请求未完成时返回输入。X11 焦点检查保留实际子窗口 ID，仅在查找窗口类型时向父窗口遍历，最多 16 层、每次检查 1.5 秒；读取命令单次最多 500 毫秒和 16 KiB 输出。

触屏规格覆盖一键聚焦、带输入锚点的中英文提交、无键盘事件时的软键盘退格、选字及软键盘回车隔离、快捷键与粘贴的顺序、长文本草稿、当前焦点 Ctrl+C 确认，以及 320–1024px 布局和模拟可见区域变化期间不改远程尺寸。浏览器模拟不能唤起真实系统键盘；Android 中文输入法、iPhone / iPad 软键盘、语音输入和实体键盘仍需真机核对。

听写规格将完整 DOM 值作为原生编辑结果，覆盖累计识别、实际重复、长停顿后继续、改词、补回前面的逗号、纯删除，以及 `keyCode 229` 与组合事件的单次转发。还检查等待回执期间的连续更新合并和 WebRTC 控制通道不转 HTTP 重发。`DESKTOP_IME_TEST_IOS=1` 在隔离 X11 环境验证实际增量字节与退格；这些事件由测试注入，尚不能替代真实 iPad 系统听写的事件记录和验收。

待命规格验证增量请求和 ContinuousUpdates 两种协议在隐藏时停止画面更新、恢复完整绘制前禁止输入、连续切换不增加连接。原生 `STANDBY` 选项使用隔离 Xvfb/x11vnc/noVNC 验证同一查看连接；`CACHE` 选项向真实查看器注入缓存生命周期事件，验证只重建查看器、Xterm 不重启、输入不重发。浏览器规格另测实际后退导航；浏览器是否真的使用 BFCache 取决于其缓存策略，注入事件测试不能代替真实缓存命中的设备验收。

可将 `DESKTOP_IME_TEST_TK_PYTHON` 指向已安装 Tk 的 Python，再运行原生规格，验证真实普通应用的 Ctrl+V 及剪贴板准备期间换窗拒绝；未设置时会明确跳过此部分。所有组合事件由测试注入，不代表真实系统输入法候选窗、手机系统键盘或生产 Codex 已验收。

中文与数字、空格的顺序、全角标点、输入框清理和点击位置附近的候选窗处理，参考了 [WechatOnCloud 的输入法实现](https://github.com/Gloridust/WechatOnCloud/blob/86d82519c5e6b28aae7ef3caa279086afa244d4d/panel/web/src/pages/Desktop.tsx#L27)。本项目的等待缓冲限制为 64 项、待发送文字合计 32 KiB；iOS 每段的前后编辑快照也各限 32 KiB，最多 64 项，快照文字合计不超过 4 MiB。结果未知时清理后续输入，原有远程剪贴板按键路径保留。改写动作独立于粘贴，旧后台不支持时会拒绝，不会忽略删除而直接追加；部署须更新面板和桌面管理进程。公共模块登记到 UI 资源白名单后，由面板生成对应的离线缓存清单。

触屏功能也对照同一版本的功能键及输入条（`Desktop.tsx` 的 `FUNC_KEYS`、`sendImeText`）：采用明确的“退格”文字，输入助手粘贴后保留本地焦点，补测中文后连续数字、空格和全角标点的顺序。实现使用本项目独立输入框和有界队列，不依赖 KasmVNC 私有输入框；粘贴与 Enter 分开，未知结果不继续发送后续按键。

## 端口映射的重点回归

只定位助手管理离线时的规则撤销问题，可先执行：

```sh
node --test test/forward-agent-policy.test.mjs
```

此规格使用真实面板 HTTP / WebSocket 和 TCP 回显，覆盖两种方向的编辑、停用、删除、旧授权拒绝及其他规则不受影响；桌面管理是 fixture。真实 Go 助手与直连网络另用 `npm run test:forward:agents`，不能由这项 Node 回归代替。后者还以注入满额预算模拟慢端，验证真实 Pion / werift 准入拒绝、新连接 WSS 回退、目标仅打开一次及原直连小消息继续；预算注入不等于物理慢网测试。

吞吐与交互延迟可单独测量，避免同时运行其他重负载测试：

```sh
npm run test:forward:bench
FORWARD_BENCH_WINDOW=4 npm run test:forward:bench
FORWARD_BENCH_WINDOW=16 npm run test:forward:bench
```

基准使用隔离面板、真实 Go/Pion 和 werift，分别跑 1 / 4 / 8 条 8 MiB TCP 回显流，同时测另一条流的小包 P95、CPU 和总吞吐；校验摘要并确认全部走 RTC。默认八块窗口，可比较 4 / 8 / 16；一次运行不代表稳定性能结论。它测量本机回环，未模拟公网 RTT 或物理局域网。网络、CPU 与 SCTP 拥塞控制均会影响结果，窗口扩大不保证吞吐按比例提升；需要用目标设备和实际网络另行验收。测试不连接生产桌面或 CF。

## 直连地址提示与重新探测

```sh
node --test test/rtc-hints.test.mjs test/rtc-network.test.mjs test/service-rtc.test.mjs
npm run test:browser -- test/browser/rtc-hints.spec.mjs test/browser/rtc-recheck.spec.mjs test/browser/forward-hints.spec.mjs
```

重点核对同源不同节点的隔离、旧提示手动导入、多个地址公平取得候选名额、助手网卡选择，以及探测失败继续使用可用通道。浏览器回归检查健康桌面 / 终端重新探测时复用渲染器和统一上游、按键未释放时等待、文件上传未确认时保留原服务 peer。TURN 路径分类由浏览器统计替身覆盖，真实 TURN 数据通道另运行 `npm run test:turn`。

VPN 用例默认跳过，实际 ICE / DTLS / 心跳验证须在空白网络 namespace 内分配测试地址：

```sh
unshare --user --map-root-user --net -- sh -ec '
  ip link set lo up
  for test_address in 100.64.0.2/32 100.64.0.3/32 fd00::2/128 fd00::3/128
  do
    ip addr add "$test_address" dev lo nodad
  done
  RTC_VPN_TEST=1 node --test --test-name-pattern="assigned VPN hints" test/rtc-hints.test.mjs
'
```

此拓扑只有隔离回环和合成测试地址；上游仍为 fixture，不替代用户 VPN、路由、防火墙、手机或映射助手目标电脑的实际验收。

## 验证环境的区别

| 检查 | 实际运行 | 不代表什么 |
| --- | --- | --- |
| Node／Python 单元检查 | 业务逻辑、临时文件、部分真实网络与锁 | 不代表生产 Cloudflare 或桌面验收 |
| 浏览器规格 | 实际引擎和协议，许多上游由 fixture 模拟 | 不代表手机系统键盘或真实 Codex 操作 |
| `test:gateway:worker` | 真实 workerd／SQLite、HTTP／WSS 与私有面板入口 | 终端／文件宿主仍为夹具，不连接生产 CF |
| `test:terminal-only` | 隔离 tmux／PTY、最小依赖、任务生命周期 | 不代表生产终端或所有发行版 |
| `test:selfhost:edge` | 真实 Caddy、本地 TLS、HTTP-01 路由及 Cookie 过滤 | 续期命令为夹具，不代表公网 ACME 或正式 systemd 部署 |
| `test:turn` | 真实 coturn，UDP / TCP / TLS 控制与强制 relay 数据往返 | 不代表真实云安全组、运营商及节点网络已打通 |
| `test:forward:entry` | 真实 Go 助手通过完整节点路径传输 TCP | 桌面管理为夹具，不代表真实 FRP 和生产中心验收 |
| `test:forward:agents` | 两个真实 Linux 助手、TCP、回环 WS、Pion / werift 直连、规则隔离及面板重启恢复 | 桌面管理为夹具，不代表真实 USB 串口、Windows / Mac 或公网验收 |
| `test:rtc:nat` | 隔离 Linux SNAT、防火墙、STUN、Chrome / werift 与真实 Go / Pion。覆盖两个局域网中仅次网卡可解析 mDNS、双向候选延迟两秒、加密字节往返、UDP 封锁及两个目的地址的映射诊断 | 物理路由器、运营商网络和生产入口需单独验收 |
| 原生显示、指针与恢复检查 | 隔离 Xvfb／x11vnc／noVNC；部分测试需 systemd | 不应对生产桌面注入故障 |

真实 Worker 检查：

```sh
npm install --prefix /tmp/codex-worker-tools --no-save --ignore-scripts \
  --no-audit --no-fund wrangler@4.158.0
WORKER_TOOLS=/tmp/codex-worker-tools npm run test:gateway:worker
```

此命令从构建产物读取兼容日期和开关，另用真实 workerd 的直接 socket 注入 TCP RST：覆盖控制与路由的响应头/正文等待、节点下载的响应头等待和流式正文取消、完整上传后等待响应及部分上传中断，检查上游释放、无重放及后续正常访问。分别移除 `enable_request_signal`、`request_signal_passthrough` 的对照用例必须复现缺失行为。断线用例使用隔离 HTTP 夹具替代 DO 等待及节点上游，并通过测试专用 `waitUntil` 保持观察窗口；其他用例运行真实 SQLite DO 与私有面板入口。测试不修改生产 Worker，也不代表真实 Cloudflare 链路或手机/VPN 断线验收。

`npm run test:rtc:nat` 需要 Linux 的 `iproute2`、`nftables`、固定 Go 和 Playwright 对应的 Chromium（`npx playwright install chromium`），也可用 `CHROME_PATH` 指定自己的 Chrome。缺少网络隔离条件时明确跳过，其他缺失依赖报错。`NAT_TEST_REQUIRED=1` 将缺少隔离条件也视为失败；CI 使用 `NAT_TEST_ROOT=1` 在 sudo 下只创建隔离网络，不修改主机网络。浏览器路径在提权前解析并显式传入，不依赖 root 的缓存或系统浏览器版本。

每个成功的场景必须在一次信令协商内收到 256 KiB 的加密回显，并校验内容和实际选中的路径。输出中的 `ice`、`dtls`、`sctp` 和 `firstEcho` 分别表示从发起连接到客户端首次观察到对应状态或收到首块回显的毫秒数。浏览器使用事件，原生助手在等待业务通道时采样。比较同一拓扑的多次结果时可区分地址发现、握手和应用可用的延迟。

`blocked` 和 `tcp-pilot` 同样封锁两端之间的 UDP。后者额外给隔离的节点配置一个可达的 TCP 入口，使用固定版本的 werift 和真实 Chromium 验证被动 ICE-TCP。面板实际运行的信令和入站保护只接纳已支持的传输。要对外提供 ICE-TCP，还需给这个入口加上与 UDP 相应的会话校验、接受连接数和握手超时限制，并在选定的部署环境单独验收。

原生检查命令及依赖见[CI 说明](ci.md)。`test:native` 会操作目标桌面、发送测试文字并重载面板，只能在专用验收实例使用。

## 自己部署后的验收

部署步骤与完成标准统一使用[人工 / AI 检查清单](deployment-checklist.md)。先按[部署后自动验收](deployment-verification.md)运行综合命令，检查角色、最终入口、身份、界面和所需助手；再完成交互、重连及目标设备验证。本节补充健康地址和测试范围，不重复命令选项。

1. 按下表选择真正的工作台入口，确认节点 `/readyz` 的 `ok`、`host`、`files` 均为 true，并核对节点身份。
2. 使用自己的账号登录，确认终端或桌面可用；明确区分粘贴与 Enter。
3. 关闭并重开浏览器，确认原任务保留，没有重复输入；验证另一页面接管。
4. 验证文件、所选网络路径及自己启用的可选功能。使用 TCP / 串口助手时，必须另核对最终入口下的四个平台下载、构建版本，并记录实际使用平台的助手接入及规则结果；节点在线不等于助手已发布。
5. 网关部署还需验证每个真实节点的登记、目标就绪和切换，确认原节点任务保留。

| 入口 | 检查地址 |
| --- | --- |
| 本机 / SSH | `http://localhost:36080/healthz`、`http://localhost:36080/readyz` |
| CF 单节点 | `https://desk.example.com/healthz`、`https://desk.example.com/readyz` |
| CF 网关 | 固定入口的 `/readyz` 对应当前全局默认节点；另在 `/__nodes/` 验证目录和切换 |
| 自建中心 | 根路径 `/healthz` 只证明中心存活；节点就绪检查使用 `https://desk.example.com/node/node-a/readyz` |

HTTPS 已配置后，不以明文 localhost 登录代替真实入口验证。使用私有 CA 时让检测客户端信任该 CA，不通过跳过证书校验来判定 HTTPS 正常。

手机键盘、剪贴板、后台恢复和真实跨机器网络应单独验收。不能用 fixture 通过代替这些结果，也不要为验收中断正在执行的生产任务。

[文档目录](README.md) · [部署选择](deployment.md) · [维护排障](operations.md)
