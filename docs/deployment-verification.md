# 部署后自动验收

**简体中文** · [English](deployment-verification.en.md)

安装、接入或升级完成后，在对应机器保留的源码仓库中执行。命令读取已保存的部署配置，不使用旧终端继承的域名或模式；不会安装依赖、改配置、启动／重启服务、接管桌面或发送终端输入。

## 工作台节点

桌面与纯终端、独立域名与多节点入口使用同一条命令，以部署用户执行：

```sh
npm run verify:deployment
```

默认不登录。需要验证实际账号及已发布助手时，明确选择：

```sh
npm run verify:deployment -- --login --forward
```

`--login` 从本机私有密码文件读取密码，创建一个验收会话，检查后注销。它不会解锁屏幕或接管控制权。默认检查不创建会话。登录不自动重试，入口身份或中转检查未通过时不会发送凭据。

新版节点和自建中心只用空闲的管理员会话名额，8 个名额已满时返回 HTTP 429，保留所有已有登录。验收会话只存在于内存中，最长有效 5 分钟，重启服务后失效。名额紧张时普通登录优先替换验收会话。旧版服务可能仍将验收当作普通登录，沿用原有效期和替换规则。

需要助手时应显式传 `--forward`，避免“尚未构建”被当作未选择功能。已经发现本机助手发布记录时，即使未传此选项，也会检查现有包。

配置了 Windows 签名 Release 的节点还会核对已发布清单与持久配置中的 SHA256、完整源码提交及两个 Windows 文件摘要。目标电脑的发布者核验见 [Code signing policy](windows-signing.md)。

### Cloudflare 中转检查

节点使用 [自动容灾](cloudflare.md#自动容灾) 时，在“连接状态 → 服务器回连”核对当前协议。备用通道接管时也要验证 WebSocket 和登录后的双向交互。若 UDP 持续不稳定且原版 HTTP/2 出现下述 Host 错误，可按该指南构建容灾版。

对独立 Tunnel 和 CF 网关节点，`relay-upgrade` 会向当前入口的 `/session/connect` 发送一次匿名 WebSocket 升级请求。预期结果为 HTTP 401，并核对节点身份。请求不带登录凭据，不接管查看器。如果中转检查失败，验收命令会跳过后续登录。通过此项只能确认升级请求已到达认证入口。登录后的双向传输仍需用浏览器验证。

若 `/readyz` 正常而 `relay-upgrade` 返回 502，检查同一时刻的 Tunnel 日志。若使用私有 Unix 套接字和 HTTP/2 回连，且出现 `http: no Host in request URL`，先确认节点允许 Cloudflare Tunnel 的出站 UDP。保留原配置值，在本机 `.env` 中设置 `TUNNEL_PROTOCOL=quic`，然后执行以下命令。隧道重启会短暂中断公网连接，任务继续运行。

```sh
systemctl --user restart codex-cloud-tunnel.service
npm run verify:deployment -- --login
```

若 QUIC 无法注册，恢复原配置值并再次重启隧道，检查出站网络。保留私有套接字和 Host、Origin 检查。参见 [Cloudflare 的协议配置说明](https://developers.cloudflare.com/tunnel/advanced/run-parameters/#protocol)。

## 自建中心

中心与节点分别验收。在中心源码仓库使用已安装的固定 Node：

```sh
sudo /opt/codex-selfhost/bin/node \
  scripts/verify-deployment.mjs --role center
```

显式验证中心管理员登录时增加 `--login`。默认读取 `/etc/codex-selfhost/server.env`；自定义配置目录使用 `--config-dir /自己的配置目录`。该目录和管理员密码可能需要 root 读取权限。中心不检查节点的助手包，助手验收在每个工作台节点执行。

配置了 `SELFHOST_INTERNAL_PORT` 时，还会在中心本机检查独立回环端口的 `/internal/healthz`，要求返回 `ok` 与 `isolated` 均为 true；该项失败不能被公网 `/healthz` 成功替代。旧共享监听配置会列为待人工迁移，按原参数完整运行中心 `install` 以同步 Caddy/frps 后重验。

使用正式安装的 `/opt/codex-selfhost/bin/node`，不依赖 `bootstrap/node/bin/node`；安装器可能直接复用正式运行时，引导目录不保证存在。命令中的脚本路径相对保留的中心源码仓库，不是在任意目录运行。

私有 CA：节点自动沿用已保存的 `SELFHOST_CA_FILE`；也可增加 `--ca-file /path/to/ca.pem` 明确信任证书。中心使用私有证书时同样显式提供 CA。每次 HTTPS 请求保留证书链、有效期和主机名校验，不修改全局信任。

## 自动检查范围

| 检查 | 节点 | 中心 |
| --- | --- | --- |
| 部署配置 | 模式、固定身份、最终域名及完整节点路径、网关／中心配置一致性 | 中心角色、域名与配置一致性 |
| 服务与环境 | 对应模式的用户服务、适用的 Tunnel／frpc；复用 `deploy --check`，含 `native:doctor` 和适用的 WSL 检查；自建节点另复用 `server:doctor` | center、frps、Caddy、coturn 系统服务 |
| 真实入口 | 完整路径的 `/readyz`，核对身份、任务宿主及文件服务 | HTTPS `/healthz`、公开首页、`/admin/` 登录页、匿名节点列表 |
| Cloudflare 中转 | 匿名 WebSocket 升级请求返回 401，核对目标节点身份 | 不适用 |
| 界面 | `/ui-version` 与当前仓库生成的界面版本匹配 | 管理子路径可访问 |
| 可选登录 | 节点管理员登录、部署模式及验证会话注销 | 中心管理员登录及验证会话注销 |
| 后台版本（需 `--login`） | 面板、管理、文件服务；桌面模式另核对执行服务 | 中心服务 |
| 助手 | 四个平台包存在，最终入口正确，同一构建、本机完整 SHA256 匹配。选择登录后核对实际入口的四项下载元数据与路径，链接的 `generation` 必须与本机校验的发布批次一致。旧版无批次清单只接受无查询参数的链接。 | 不适用 |

普通 HTTP 仅允许回环地址。本机配置为 HTTPS 时仍检查实际 HTTPS 入口；自建节点使用完整 `/node/<slug>/`。CF 网关检查当前全局默认节点，默认节点不是本机时会报告身份不符，不切换路由。外层 Access 或管理网段白名单阻止命令访问时，从获准环境核对，不自动绕过限制。

独立节点配置 HTTPS 入口且 Tunnel token 文件有内容时，自动验收才检查该 Tunnel 服务。`setup` 创建的空占位文件适用于本机、SSH 或自管 HTTPS 部署。

源码提交标识只标识本机仓库，**不证明后台进程已加载该提交**。源码未提交、界面匹配、服务 active 和后台代码生效分别报告；后台更新范围按[维护指南](operations.md)核对。

`--login` 会读取实际节点的 `/api/backend-version`，中心则读取 `/admin/api/backend-version`。各 Node 服务的摘要涵盖从入口加载的模块、项目清单和生产依赖锁定信息。仅修改开发依赖声明和 npm v3 锁文件中标记为仅供开发的包，不会改变摘要。生产与开发共用的包、间接依赖和可选运行依赖仍计入摘要。面板摘要还涵盖网页终端的 Python 助手，文件服务使用自身的 Python 源码摘要。每个进程在启动时固定摘要、启动时间和 PID，界面热更新不会刷新这些记录。验收将它们与本机源码比较，`deployment.backend` 分组件报告 `match`、`mismatch` 或 `unavailable`。旧服务未提供版本接口时不会记为通过；按维护指南更新对应服务后重新核验，不需要为核验重启原桌面或终端任务。

首次切换到新版摘要算法时，仍在运行的旧版 Node 服务会显示版本不一致。桌面模式下请按照[维护指南](operations.md)单独安排更新 actions 服务。

后台摘要不包含界面专用资源、运行配置、凭据、工作区或助手包。真实设备输入、网络路径和已下载助手需要单独验收。

助手只要求四项使用同一构建，不要求其提交号等于本轮前端／文档提交。需要锁定特定构建时：

```sh
npm run verify:deployment -- --helper-build 0.9.0+abcdef0 --login
```

将示例值替换为自己实际要求的构建。此选项同时启用 `--forward`。本机哈希与公网元数据匹配，不代表已下载完整公网包或已在目标 Windows／Mac、串口硬件上运行；这些仍在人工项中。

## JSON 与退出码

供 AI 或自动流程读取：

```sh
npm run --silent verify:deployment -- --json
# 明确需要登录与助手时
npm run --silent verify:deployment -- --json --login --forward
```

JSON 含 `version`、`deployment`、`checks` 和 `summary`。每项状态为 `pass`、`fail`、`manual` 或 `skip`；报告不包含密码、Cookie、CSRF、助手 key、代理凭据或终端正文，不自动写入日志文件。

可识别的失败另带固定 `reason`，HTTP 失败带数字 `httpStatus`，区分超时、DNS、证书、错误节点和旧界面；不会复制服务器错误正文。网络失败按本次结果报告，不自动重试。

| 退出码／字段 | 含义 |
| --- | --- |
| `0` | 自动项通过；仍须查看人工项 |
| `1` | 自动检查失败或未完成 |
| `2` | 参数无效 |
| `summary.automatedOk` | 是否没有自动失败项 |
| `summary.manual` | 仍需人工核对的项目数 |
| `summary.acceptanceComplete` | 报告中是否已无失败或人工项；本命令保留实际交互项目，通常为 `false` |

不要只凭退出码 `0` 宣布部署完成。接下来按[共用检查清单](deployment-checklist.md#4-部署结束前逐项核对)验证真实桌面／终端、输入、文件、重连、所选网络路径与目标设备。开发中的模拟测试另见[测试与验证](verification.md)。

## 与其他命令的区别

| 命令 | 用途 |
| --- | --- |
| `npm run deploy -- --check` | 安装前或排障时检查环境，不验收公网和助手 |
| `npm run native:doctor` | 节点本机依赖检查 |
| `npm run server:doctor` | 自建节点的中继、CA、接入与恢复状态 |
| `npm run verify:deployment` | 部署后的综合自动报告，汇总上述适用检查与实际入口结果 |
| `npm test` 等开发规格 | 验证代码，不等于目标部署验收 |

实现限制：最多 64 个检查项；配置最多 64 KiB，密码文件最多 4 KiB、密码本身 16–512 个字符，CA 最多 256 KiB；网络响应最多 512 KiB，每请求最多 6 秒，不跟随重定向；子命令最多 12 秒、输出最多 16 KiB。助手沿用每包 32 MiB、清单 4 KiB 和四平台上限，逐包校验。没有新增持久队列、后台任务或自动重试。

后台版本核算最多 256 个源码文件、每文件 1 MiB、合计 8 MiB；依赖分析在不执行源码的独立解析进程中完成，期限 5 秒、响应最多 128 KiB。诊断接口每次只读固定本机服务，响应及等待时间有界，不改变服务或任务状态。

[文档目录](README.md) · [部署检查清单](deployment-checklist.md) · [日常维护](operations.md)
