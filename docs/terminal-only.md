# 纯网页终端模式

**简体中文** · [English](terminal-only.en.md)

`--mode terminal` 在新部署中省去图形栈，保留网页终端、多终端、历史、文件中转和 TCP 映射。它可组合本机／SSH、单节点 Tunnel、Cloudflare 网关或自建中心入口，见[部署组合](deployment.md)。

## 安装

准备普通 Linux 用户、systemd 用户服务和 Node.js 22+：

```sh
npm run deploy -- --mode terminal --install-deps --enable-linger
```

依赖已齐时省略 `--install-deps`。系统包为 tmux、Python 和 util-linux，npm 安装使用锁文件并省略开发依赖与 noVNC。Codex CLI 可选，安装器不安装或登录 Codex。

源码、Node/npm 和 Python 的准备见[工具说明](node-prerequisites.md)；希望拆开执行初始化及服务启动时使用[手动部署指南](manual-deployment.md#纯网页终端)。

本机访问 `http://localhost:36080`，登录信息位于 `secrets/credentials.txt`。域名参数和 Token 准备见[Cloudflare](cloudflare.md)，网页多节点入口见[Cloudflare 网关](gateway.md)或[自建节点接入](selfhost-node.md)，Windows 主机见[WSL](wsl.md)。

## 与桌面模式的区别

| 内容 | 桌面 | 纯终端 |
| --- | --- | --- |
| XFCE／Xvfb／x11vnc／Xterm | 安装并运行 | 不安装、不启动 |
| 网页终端、终端管理、历史 | 支持 | 支持 |
| 文件、网络直连／回退、TCP 映射 | 支持 | 支持 |
| 远程桌面剪贴板、桌面分辨率 | 支持 | 不适用 |
| 任务宿主 | `codex-cloud-desktop.service` | `codex-cloud-terminal.service` |
| 其余核心服务 | actions、manager、files、panel | manager、files、panel |

登录直接进入终端，不读取旧浏览器的桌面模式选择。原终端 shell 由私有 tmux 持有，网页和面板只提供观看、输入及管理。

### 验证 Codex 滚轮

纯终端的私有 tmux 默认开启鼠标，`npm run deploy` 也会将这一默认值应用到已有私有 tmux。既有 Codex 进程可能已经读取旧设置。当前任务结束后，可以用 `/tui` 选择 Fullscreen，退出 CLI 后用 `codex resume` 进入同一会话。工具中将“程序翻页时的滚轮”设为“自动”，打开一段可滚动的对话并滚动终端正文。工具栏应显示“滚轮按程序原生方式滚动”，对话随滚轮移动。前台程序未启用可用鼠标模式时，自动策略会提示使用 PageUp / PageDown。

## 生命周期

关闭网页、重连或更新 panel／manager 不主动结束原 shell。明确结束终端、停止／重启 terminal 宿主或重启主机会影响任务。所有用户终端关闭后，宿主仍保留；只有明确新开才创建新 shell，不自动重新提交旧工作。

模式在首次部署时确定，已有桌面不能在线转换成纯终端。终端数默认 4、最多 8，调整方法见[配置参考](deployment-config.md#终端数量)。恢复、锁和服务关系见[生命周期](reliability.md)，隔离测试见[验证说明](verification.md)。

[文档目录](README.md) · [部署选择](deployment.md) · [维护排障](operations.md)
