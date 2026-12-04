# Windows helper code signing policy

[简体中文](windows-signing.md) · **English**

This policy covers the Windows x64 and ARM64 executables for Codex Cloud Forward. Publicly signed builds are distributed through a repository release named `forward-windows-<full Git commit>`. Check that the release exists and verify the signature on the downloaded file. Locally compiled node executables are unsigned by default. [Project releases](https://github.com/ptpt52/codex-on-cloud/releases)

## Verify a download

In the workstation, open **Port forwarding → Download helper** and choose your architecture. In Windows, open the file's **Properties → Digital Signatures → Details** and check that the signature is valid. You can also use PowerShell in the download directory. For ARM64, replace `amd64` with `arm64` in the filename.

```powershell
$file = '.\codex-cloud-forward-windows-amd64.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $file
$signature | Select-Object Status, SignatureType,
    @{ Name = 'Publisher'; Expression = { $_.SignerCertificate.Subject } },
    TimeStamperCertificate
Get-FileHash -Algorithm SHA256 -LiteralPath $file
```

A project-signed release must report `Valid`, `Authenticode` and a timestamp certificate. Compare the file hash with the node download page and with `windows-release.json` in the corresponding release. If a download labeled as project-signed reports `NotSigned` or `HashMismatch`, contact the node administrator. SmartScreen also evaluates download reputation, so even a newly signed release may initially show a warning. [Microsoft's SmartScreen documentation](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation)

## Configure signing and publish a release

1. The public project uses the MIT License and is maintained by [ptpt52](https://github.com/ptpt52). The application covers the two Windows helper executables built from this project's source. Supply the project and license, download instructions and an authorized contact. Identify the actual authors, code reviewers and signing approvers, and confirm their use of multifactor authentication on GitHub and SignPath. The owner submits the application and agrees to the terms. A Foundation certificate identifies **SignPath Foundation** as the publisher. On approval, list the actual team members and sponsorship acknowledgment in this policy. [Project license](../LICENSE) · [Application](https://signpath.org/apply) · [Foundation terms](https://signpath.org/terms)
2. Link this repository to the GitHub Trusted Build System and the GitHub App in SignPath. Set the production signing policy to require human approval and to trust this repository, its `master` branch and its release workflow. Create an artifact configuration named `windows-helpers` and import the repository's XML. The configuration uses SHA256 Authenticode and a trusted timestamp. It signs only the two specified executables with matching product names and versions. [Artifact configuration](../.github/signpath/windows-helpers.xml) · [SignPath GitHub integration](https://docs.signpath.io/trusted-build-systems/github)
3. Create a GitHub environment named `windows-signing` and restrict it to `master`. For the `SIGNPATH_API_TOKEN` secret, use a credential limited to submitting requests against this policy. Set the environment variables `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_SIGNING_POLICY_SLUG` and `WINDOWS_SIGNER_SHA256`. Verify the last value against the signing service's **publisher leaf certificate SHA256 fingerprint**, a 64-character hexadecimal value. Windows often displays a SHA1 fingerprint instead. Recheck and update the value when rotating certificates.
4. In GitHub Actions, select **Windows forwarding helpers → Run workflow → master**. The default run builds and verifies both executables and provides samples during the application process. For a production release, select **Request production signing and publish the verified release**. The signing request refers to the GitHub artifact ID from that run. The approver checks both the commit and the artifact. Windows verifies the system trust chain, publisher fingerprint and timestamp, and checks both binaries' architecture and product version. Only after both pass does the workflow hash the distribution files and create a release. The release notes and Actions summary contain `FORWARD_WINDOWS_RELEASE`. [Release workflow](../.github/workflows/windows-helpers.yml)

## Reference for the application

The following project details can be used on the Foundation's application form. The applicant supplies their own name, contact email, maintainer status and consent. [SignPath Foundation application](https://signpath.org/apply)

| Field | Suggested entry |
| --- | --- |
| Project Name | Codex on Cloud – Windows Forwarding Helper |
| Repository URL / Homepage URL | [ptpt52/codex-on-cloud](https://github.com/ptpt52/codex-on-cloud) |
| Download URL | [Helper downloads and usage](https://github.com/ptpt52/codex-on-cloud/blob/master/docs/forward.en.md). End users download from their authenticated workstation. You can also link a successful [Windows sample build](https://github.com/ptpt52/codex-on-cloud/actions/workflows/windows-helpers.yml). GitHub retains build samples for seven days and requires sign-in to download them. |
| Privacy Policy URL | [Helper privacy policy](https://github.com/ptpt52/codex-on-cloud/blob/master/docs/windows-signing.md#privacy-policy) |
| Category / Build System | Developer Tools / GitHub Actions |
| Tagline | A self-hosted browser workstation with a Windows helper for authorized TCP and serial connections. |
| Description | Codex on Cloud lets developers use a terminal and desktop on their own Linux workstation from a browser. A user runs the forwarding helper on a Windows computer and authorizes it with a key from their workstation to access configured TCP services or serial devices. We request signing for the project's x64 and ARM64 Windows helper executables. |
| Reputation | The [commit history](https://github.com/ptpt52/codex-on-cloud/commits/master/) and [CI runs](https://github.com/ptpt52/codex-on-cloud/actions/workflows/check.yml) document public maintenance and automated integration tests. Include independently verifiable usage examples or statistics if available. |

## Publish signed packages on a node

Finish registering the node first. From its workstation checkout, run the following commands for a commit that already has a signed release. Alternatively, download the three release files in a browser and place them in the same directory.

```sh
repo=ptpt52/codex-on-cloud
tag="forward-windows-$(git rev-parse HEAD)"
inbox=data/forward-client/windows-signed
gh release view "$tag" --repo "$repo" --json body --jq .body
install -d -m 700 "$inbox"
gh release download "$tag" --repo "$repo" --dir "$inbox" --clobber \
  --pattern 'codex-cloud-forward-windows-*.exe' --pattern 'windows-release.json'
```

Copy `FORWARD_WINDOWS_RELEASE=<64-character digest>` from the **official release notes or the corresponding Actions summary** into the node's persistent `.env`. Then build and verify the downloads for all four platforms.

```sh
npm run build:forward
npm run verify:deployment -- --forward
```

The node checks the manifest digest, full Git commit, both architectures and the bytes of the signed executables before publishing them alongside its two Mac packages. The verifier checks the published EXEs against the signed release manifest stored with them. If the configured digest is missing, a file is corrupt or there is no signed release for a new commit, the current publication remains available. To update, replace the three staged files and update the digest. To explicitly return to locally built unsigned executables, set `FORWARD_WINDOWS_RELEASE=local` and rebuild. Several nodes can use the same Windows executable and retain their separate authorization keys. Download from the actual node and verify the publisher on Windows.

## Privacy policy

When you enter a workstation-issued key, the helper connects to the node identified by that key. It reports network interfaces and available local serial ports to the node and forwards TCP or serial traffic according to the authorized rules. When direct probing is enabled, it contacts the node's configured STUN server for address discovery. The helper does not persist your authorization key or log forwarded payloads. Quitting the helper ends its mappings. On Windows the helper is a standalone executable you can delete after quitting. [Forwarding helper guide](forward.en.md)
