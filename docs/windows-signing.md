# Windows 助手代码签名政策

**简体中文** · [English](windows-signing.en.md)

此政策适用于 Codex Cloud Forward 的 Windows x64 和 ARM64 端口映射助手。带公开签名的版本通过本仓库的 `forward-windows-<完整 Git 提交>` Release 分发。只有出现对应 Release 且文件验签通过，才能把该版本视为项目签名版。节点本地编译的 EXE 默认没有公开签名。[项目 Releases](https://github.com/ptpt52/codex-on-cloud/releases)

## 下载者如何核对

在工作台的“端口映射 → 下载助手”选择对应架构。Windows 文件属性的“数字签名 → 详细信息”应显示签名有效。也可以在下载目录运行 PowerShell（ARM64 将文件名中的 `amd64` 换为 `arm64`）。

```powershell
$file = '.\codex-cloud-forward-windows-amd64.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $file
$signature | Select-Object Status, SignatureType,
    @{ Name = 'Publisher'; Expression = { $_.SignerCertificate.Subject } },
    TimeStamperCertificate
Get-FileHash -Algorithm SHA256 -LiteralPath $file
```

项目签名版应显示 `Valid`、`Authenticode` 和时间戳证书。文件摘要应与节点下载页及对应 Release 的 `windows-release.json` 一致。若节点标为项目签名包而结果为 `NotSigned` 或 `HashMismatch`，请联系节点管理员。SmartScreen 也会检查下载信誉，刚发布的有效签名文件仍可能收到提示。[微软的 SmartScreen 说明](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)

## 维护者如何开通并发布

1. 本项目公开发布，采用 MIT 许可证。仓库所有者是 [ptpt52](https://github.com/ptpt52)。申请范围为本项目从源码构建的两个 Windows 助手。申请人需提供项目、许可证、下载说明及代表项目的联系人，确认实际作者、代码审查人和签名审批人，以及这些成员在 GitHub 和 SignPath 的多因素认证。由所有者提交申请并确认条款。基金会证书显示的发布者为 SignPath Foundation。获批后在本政策列出实际团队成员及资助声明。[项目许可证](../LICENSE) · [申请表](https://signpath.org/apply) · [基金会条件](https://signpath.org/terms)
2. 在 SignPath 关联本仓库的 GitHub Trusted Build System 和 GitHub App。为正式发布策略设置人工审批、可信仓库、`master` 分支和本仓库的发布工作流。建立名为 `windows-helpers` 的 artifact configuration，导入仓库中的 XML。配置使用 SHA256 Authenticode 和可信时间戳，只签署产品名与版本匹配的两个指定 EXE。[签名范围配置](../.github/signpath/windows-helpers.xml) · [SignPath GitHub 集成](https://docs.signpath.io/trusted-build-systems/github)
3. 在 GitHub 建立限制到 `master` 的 `windows-signing` Environment。Secret `SIGNPATH_API_TOKEN` 使用仅可提交该策略签名请求的凭据。Environment variables 填写 `SIGNPATH_ORGANIZATION_ID`、`SIGNPATH_PROJECT_SLUG`、`SIGNPATH_SIGNING_POLICY_SLUG`、`WINDOWS_SIGNER_SHA256`。最后一项是从签名服务证书信息核对的**发布者叶证书 SHA256 指纹**，为 64 位十六进制，不是 Windows 常见的 SHA1 指纹。证书轮换时先核对并更新指纹。
4. 在 GitHub Actions 选择 **Windows forwarding helpers → Run workflow → master**。默认只构建并验证两个 EXE，可在申请期间复跑并下载构建样品。正式发布时勾选 **Request production signing and publish the verified release**。请求引用本次构建的 GitHub artifact ID，由审批人核对提交与产物。Windows 使用系统信任链、发布者指纹和时间戳验签，并核对两个 EXE 的架构与产品版本。两个文件都通过后才计算分发摘要、创建 Release。发布页面和对应 Actions 摘要提供 `FORWARD_WINDOWS_RELEASE`。[发布工作流](../.github/workflows/windows-helpers.yml)

## 申请表填写参考

以下英文可用于基金会申请表。个人姓名、联系邮箱、维护类型和条款同意由申请人按实际情况填写。[SignPath Foundation 申请表](https://signpath.org/apply)

| 表单字段 | 建议填写 |
| --- | --- |
| Project Name | Codex on Cloud – Windows Forwarding Helper |
| Repository URL / Homepage URL | [ptpt52/codex-on-cloud](https://github.com/ptpt52/codex-on-cloud) |
| Download URL | [Helper downloads and usage](https://github.com/ptpt52/codex-on-cloud/blob/master/docs/forward.md)。最终用户从自己的已认证工作台下载。可附 [Windows build samples](https://github.com/ptpt52/codex-on-cloud/actions/workflows/windows-helpers.yml) 的成功运行链接。GitHub 构建样品保留七天，下载需要登录 GitHub。 |
| Privacy Policy URL | [Helper privacy policy](https://github.com/ptpt52/codex-on-cloud/blob/master/docs/windows-signing.md#privacy-policy) |
| Category / Build System | Developer Tools / GitHub Actions |
| Tagline | A self-hosted browser workstation with a Windows helper for authorized TCP and serial connections. |
| Description | Codex on Cloud lets developers use a terminal and desktop on their own Linux workstation from a browser. A user runs the forwarding helper on a Windows computer and authorizes it with a key from their workstation to access configured TCP services or serial devices. We request signing for the project's x64 and ARM64 Windows helper executables. |
| Reputation | Public maintenance history and automated integration tests can be reviewed in the [commit history](https://github.com/ptpt52/codex-on-cloud/commits/master/) and [CI runs](https://github.com/ptpt52/codex-on-cloud/actions/workflows/check.yml). 申请人可补充真实的第三方使用记录或统计。 |

## 节点如何采用签名包

先完成节点接入，从工作台仓库目录运行下面的命令。对应提交必须已有签名 Release。在浏览器中下载 Release 的三份文件并放入同一目录，也可完成这一步。

```sh
repo=ptpt52/codex-on-cloud
tag="forward-windows-$(git rev-parse HEAD)"
inbox=data/forward-client/windows-signed
gh release view "$tag" --repo "$repo" --json body --jq .body
install -d -m 700 "$inbox"
gh release download "$tag" --repo "$repo" --dir "$inbox" --clobber \
  --pattern 'codex-cloud-forward-windows-*.exe' --pattern 'windows-release.json'
```

将**官方 Release 说明或对应 Actions 摘要**中的 `FORWARD_WINDOWS_RELEASE=<64 位摘要>` 写入节点持久的 `.env`，然后构建并验收四个平台的下载。

```sh
npm run build:forward
npm run verify:deployment -- --forward
```

节点核对清单摘要、完整 Git 提交、两个文件的架构及签名后字节，再将它们与本节点的两个 Mac 包一同发布。验收命令核对已发布的 EXE 与随包保存的签名发布清单。漏配摘要、文件损坏或新提交尚无签名包时，当前发布仍可下载。更新时替换暂存目录中的三份文件并更新摘要。管理员确实需要恢复本地无签名构建时，可显式设置 `FORWARD_WINDOWS_RELEASE=local` 并重新构建。不同节点可复用同一份 Windows EXE，各节点继续使用自己的授权 key。请从实际节点下载并在 Windows 核对发布者。

<a id="privacy-policy"></a>

## 隐私政策

用户主动输入工作台签发的授权 key 后，助手连接其中指定的节点，报告网卡及本机串口清单，按该节点下发的授权规则传输 TCP 或串口数据。启用直连探测时会向节点配置的 STUN 服务发送地址探测。退出进程会结束映射，助手不保存授权 key 或转发内容日志。Windows 助手是独立 EXE，退出后可直接删除。[端口映射使用说明](forward.md)

When the user enters a workstation-issued key, the helper connects to the node identified by that key. It reports network interfaces and available serial ports to the node and forwards traffic according to the authorized rules. When configured, it contacts the node's STUN server for address discovery. The helper does not persist the authorization key or log forwarded payloads. Quitting the helper ends its mappings.
