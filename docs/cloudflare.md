# 使用自己的 Cloudflare 接入

**简体中文** · [English](cloudflare.en.md)

两种工作区模式都能使用本页流程。示例采用 `desk.example.com` 和区域 `example.com`，请替换为自己账户内的域名。需要网页切换多节点时，先为每台机器使用独立的 `node-a.example.com` 等后端域名，再配置[固定网关](gateway.md)。已有独立 Cloudflare 入口要并入现有网关时，按[独立域名迁移 SOP](gateway-migration.md)操作，不要直接改写固定入口的 DNS。

## 凭据与权限

| 凭据 | 保存位置 | 用途 |
| --- | --- | --- |
| CF API Token | `secrets/cf_token`，或 `--api-token-file` 指定文件 | 自动创建／维护 Tunnel、DNS；不用于 Tunnel 常驻连接 |
| Tunnel token | 每台机器的 `secrets/tunnel_token` | cloudflared 连接该节点自己的 Tunnel |
| 网关接入码 | 节点的 `secrets/gateway_code` | 只有使用固定网关时才需要，用来登记新节点 |

自动配置单节点所需权限：账户 **Cloudflare Tunnel 编辑**、目标区域 **Zone 读取**和 **DNS 编辑**。资源范围选择自己的账户与区域。发布网关另外需要目标账户的 **Workers Scripts 编辑**和目标区域的 **Workers Routes 编辑**，或使用有相应权限的 Wrangler 登录。

API Token 文件只含一行 Token，属于部署用户、权限 0600、最多 4 KiB。不要把 Token 写进命令参数、文档或 Git：

```sh
mkdir -p secrets
chmod 700 secrets
# 用自己的私有编辑器创建 secrets/cf_token 并保存 Token
chmod 600 secrets/cf_token
```

权限名称以 Cloudflare 控制台为准。403 时核对账户、区域和读／写范围；能列出资源不代表能创建或修改资源。[Tunnel API 官方流程](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel-api/)

## 自动配置单节点

新部署选择一种工作区模式，例如纯终端：

```sh
npm run deploy -- --mode terminal --install-deps --enable-linger \
  --domain desk.example.com --zone example.com
```

桌面模式使用 `--mode desktop`。已有部署保留原模式，可省略 `--mode`、系统依赖和 linger 选项：

```sh
npm run deploy -- --domain desk.example.com --zone example.com
```

命令安装固定版本 cloudflared，准备专用 Tunnel 和本机配置，确认面板、宿主及文件服务就绪后再发布 DNS。已有无关 DNS 或 Tunnel 会被拒绝，不自动覆盖。API Token 默认从 `secrets/cf_token` 读取，可追加 `--api-token-file /自己的私有文件`。

同时使用 `--build-forward` 时，先构建四个助手包，公网入口提交成功后再切换下载版本。若提交失败且配置已回退，原下载版本保持可用。部署脚本会用原配置重启此前运行的面板并检查就绪状态，原本停止的面板会恢复停止状态。若公网入口已提交而助手发布未确认，先核对入口，再运行 `npm run build:forward` 和 `npm run verify:deployment -- --forward`。

完成后通过 `https://desk.example.com` 登录，账号密码位于本机 `secrets/credentials.txt`。本机配置为 HTTPS 后，登录也应使用 HTTPS 域名；不要用 localhost 的明文页面代替公网验收。

## 手动接入已有 Tunnel

如果希望通过 Cloudflare 控制台创建资源，可不在节点保存 API Token。本节适用于未加入网关 / 自建中心的独立节点；已有多节点入口使用对应的迁移或退出流程，不只修改 `.env`。

1. 先按[工具说明](node-prerequisites.md)准备源码、Node/npm、Python 和 systemd 用户服务。新目录例如执行 `npm run deploy -- --mode terminal --install-deps --enable-linger --origin https://desk.example.com`；桌面改为 `desktop` 并先准备 Codex CLI。也可按[手动部署](manual-deployment.md)逐步完成，在首次 `setup` 时填写同一 `--origin`。
2. 在自己的账户创建或选择该节点专用的远程管理 Tunnel，为 `desk.example.com` 配置公开主机名。
3. 将 Tunnel 上游设置为面板的私有 Unix socket。下面命令会打印本机实际上游，不需要照抄其他人的 UID 或运行路径。
4. 将该 Tunnel 的运行 token 用私有编辑器保存为 `secrets/tunnel_token`，权限设为 0600，然后运行下方启动命令。

已有独立部署先在私有编辑器中将 `.env` 的 `PUBLIC_ORIGIN` 改为同一 HTTPS 根地址。`setup --origin` 保留已有 `.env`，不能用来改绑。HTTPS 配置生效后再通过最终域名登录；尚未完成 Tunnel 时公网暂不可访问是本流程的中间状态。

打印该节点的私有上游：

```sh
node --input-type=module -e 'import {maintenanceSettings} from "./native/config.mjs"; console.log("unix:" + maintenanceSettings().tunnelSocket)'
```

使用与 systemd 用户服务一致的 `XDG_RUNTIME_DIR`。不要为 VNC 开放公网端口，也不要将 Tunnel 指向不可信的本地代理。

公开主机名的 service 使用命令输出的完整 `unix:/…/tunnel.sock`，不是 VNC socket，也不是 `http://localhost:36080`。保持原请求 Host，不把 HTTP Host Header 覆盖成 localhost。Cloudflare 的 [Unix socket 服务说明](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/protocols/)列出了该服务类型。

```sh
chmod 600 secrets/tunnel_token
npm run native:cloudflared
systemctl --user restart codex-cloud-panel.service
npm run native:tunnel
```

面板和 helper 仍保持回环监听，Tunnel 经私有 socket 接入。手动方式与 API 自动方式选择其一管理同一入口，避免相互覆盖配置。

`secrets/credentials.txt` 在初始化后不会自动跟随手工修改的域名更新；可用私有编辑器只修正其中“工作台”地址行，保留原账号密码。实际入口始终以 `.env` 和 Tunnel 配置为准。需要助手时再按最终 HTTPS 入口构建，最后执行本页验收及 `npm run verify:deployment`。

## 自动容灾

Cloudflare 单节点和网关成员首次部署及更新默认启用 `failover`。部署会保留已有的显式协议选择。本机和自建中心部署不启用此功能。它优先使用 QUIC（UDP）。主通道的回环 `/ready` 连续 30 秒未就绪时，节点再启动 HTTP/2（TCP），同时保留 QUIC 重连。QUIC 连续就绪 120 秒后，HTTP/2 停止接受新连接。旧的长连接可能需要浏览器或助手重连。桌面和终端任务继续运行。

显式指定 `auto` 时由 cloudflared 选择协议，`quic` 和 `http2` 仍固定协议。仅 `failover` 使用独立构建的 `cloudflared-failover`。它在固定版本 2026.10.0 上修复 HTTP/2 转发 WebSocket 到私有 Unix 套接字时 URL 缺少主机名的问题。原始 Host、Origin 和认证检查保持不变。

首次部署自动构建，后续部署直接复用已校验的版本。需要 curl、tar、patch、flock 和 sha256sum，可在部署时加 `--install-deps`。构建使用 Go 1.26.8，优先复用本机版本或缓存，否则临时下载并核对 [Go 官方校验值](https://go.dev/dl/)，构建结束后清理。运行时切换协议不会下载程序。更新会重启隧道并等待主、备任一通道就绪，最多约 75 秒。

已有明确协议的节点改用容灾模式时，可先单独构建并测试，再修改配置。

```sh
npm run build:tunnel
```

记录本机 `.env` 原值，确认没有覆盖协议的 systemd 临时设置。保留原有入口、凭据和主诊断端口，选择一个未占用且没有映射的备用端口。在 `.env` 设置以下两项。

```dotenv
TUNNEL_PROTOCOL=failover
TUNNEL_FALLBACK_METRICS_PORT=36905
```

在维护窗口按顺序执行。面板重启会断开查看器。使用端口映射助手的节点在验收命令末尾追加 `--forward`。

```sh
npm run deploy -- --check
systemctl --user restart codex-cloud-panel.service
systemctl --user restart codex-cloud-tunnel.service
npm run verify:deployment -- --login
```

从实际入口打开“连接状态 → 服务器回连”，核对协议和容灾状态，再测试终端或桌面交互。主、备进程各最多一个，诊断端口默认分别为 36903 和 36905，均只监听回环。若需回退，恢复原配置，依次重启 panel 和 tunnel，再执行相同验收。不要将回连目标改为公网 TCP。

## 可选的 Access 与直连

- **Access**：可在自己的 Cloudflare One 中配置 Self-hosted 应用，仅允许指定身份。它增加外层登录，工作台自身认证仍保留。固定网关的后端不能被交互式 Access 登录页截住，详见[网关限制](gateway.md#与-access-组合)。
- **WebRTC**：默认尝试直连，失败回退 HTTPS／WSS；也可在 `.env` 设置 `WEBRTC_ENABLED=0` 后重载面板。浏览器到 Cloudflare 的 IPv4／IPv6，与主机到 Cloudflare、浏览器到节点的直连路径分别判断，见[网络说明](lan.md)。
- **HTTPS**：在 Cloudflare 开启 Always Use HTTPS。项目的 HTTPS 响应发送 HSTS，私有入口保留 Host、Origin、CSRF 与身份检查。

## 验收与排查

```sh
curl -fsS --max-time 15 https://desk.example.com/healthz
curl -fsS --max-time 15 https://desk.example.com/readyz
npm run native:status
journalctl --user -u codex-cloud-tunnel.service -n 50 --no-pager
```

`/readyz` 应返回 `ok`、`host`、`files` 均为 true。再从另一网络登录，确认终端／桌面和文件功能。进程显示 active 不能代替公网验收。

| 现象 | 优先检查 |
| --- | --- |
| Host／Origin 错误 | 浏览器地址与 `PUBLIC_ORIGIN` 是否完全一致 |
| 1033 或 Tunnel 未注册连接 | Tunnel token、DNS 解析、出站网络及近期连接日志 |
| 页面可用、画面或终端不通 | WebSocket、Access 策略、宿主是否就绪 |
| 直连不可用、中转可用 | [UDP 与网络诊断](lan.md)，无需因此重装桌面 |
| 准备或发布中断 | [域名维护与恢复](dns-switch.md)，先核对记录再继续 |

DNS、Tunnel 地址族和协议选项见[配置参考](deployment-config.md)。

[文档目录](README.md) · [部署选择](deployment.md) · [维护排障](operations.md)
