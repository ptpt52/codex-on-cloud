param(
    [Parameter(Mandatory)][string]$Directory,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Revision,
    [Parameter(Mandatory)][string]$Build,
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-fA-F]{64}$')][string]$SignerSHA256
)
$ErrorActionPreference = 'Stop'
$Directory = (Get-Item -LiteralPath $Directory).FullName
Add-Type -AssemblyName System.Reflection.Metadata
$kit = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits/10/bin'
$signTool = Get-ChildItem -Path "$kit/*/x64/signtool.exe" -File |
    Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
if (!$signTool) { throw 'Windows SDK SignTool is required.' }
if (!$Build.EndsWith('+' + $Revision.Substring(0, 12))) { throw 'Build and Git revision disagree.' }
$hashes = [ordered]@{}
foreach ($cpu in 'amd64', 'arm64') {
    $file = Get-Item -LiteralPath (Join-Path $Directory "codex-cloud-forward-windows-$cpu.exe")
    if ($file.Length -gt 32MB -or $file.VersionInfo.ProductName -cne 'Codex Cloud Forward' -or
        $file.VersionInfo.ProductVersion -cne $Build) { throw "Unexpected Windows helper or version: $cpu" }
    $stream = $file.OpenRead()
    try {
        $pe = [System.Reflection.PortableExecutable.PEReader]::new($stream)
        try {
            if ($pe.PEHeaders.CoffHeader.Machine.ToString() -ine $cpu) { throw "Wrong PE architecture: $cpu" }
        } finally { $pe.Dispose() }
    } finally { $stream.Dispose() }
    $sig = Get-AuthenticodeSignature -LiteralPath $file.FullName
    if ($sig.Status -ne 'Valid' -or $sig.SignatureType -ne 'Authenticode' -or !$sig.TimeStamperCertificate -or
        $sig.SignerCertificate.GetCertHashString([System.Security.Cryptography.HashAlgorithmName]::SHA256) -ine $SignerSHA256) {
        throw "Expected a trusted, timestamped signature from the configured publisher: $cpu"
    }
    & $signTool.FullName verify /pa /all /tw $file.FullName
    if ($LASTEXITCODE -ne 0) { throw "SignTool verification failed or returned a warning: $cpu" }
    $hashes["windows-$cpu"] = (Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash.ToLowerInvariant()
}
$manifest = [ordered]@{ version = 1; revision = $Revision; files = $hashes } | ConvertTo-Json -Depth 3 -Compress
$path = Join-Path $Directory 'windows-release.json'
[IO.File]::WriteAllText($path, $manifest + "`n", [Text.UTF8Encoding]::new($false))
$digest = (Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()
if ($env:GITHUB_OUTPUT) { "manifest-sha256=$digest" >> $env:GITHUB_OUTPUT }
Write-Output "FORWARD_WINDOWS_RELEASE=$digest"
