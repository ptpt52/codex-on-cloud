#!/usr/bin/env bash
# Build a separate connector. Never replace the stock binary.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root=$PWD
[[ $(uname -s) == Linux && $EUID != 0 ]] || { echo '请用 Linux 普通用户构建' >&2; exit 1; }
commit=18cdfe0a6fc7b72a0702d255a1f984e776ce0498
digest=303c531b416b986bfcc2157c0a90556c94c519ec4d71e64d32abbe5c451f59ec
bin="$root/data/host-tools/usr/bin"
mkdir -p "$bin"
exec 9>"$bin/.cloudflared-failover.lock"
flock -n 9 || { echo '容灾版 Tunnel 正在构建' >&2; exit 1; }
work="$bin/.cloudflared-failover.build"
rm -rf -- "$work"
mkdir -m700 "$work"
trap 'rm -rf -- "$work"' EXIT
cd "$work"
curl -fsSL --connect-timeout 15 --proto '=https' --max-filesize 8388608 --max-time 180 \
  "https://codeload.github.com/cloudflare/cloudflared/tar.gz/$commit" -o source.tar.gz
echo "$digest  source.tar.gz" | sha256sum -c -
tar -xzf source.tar.gz --strip-components=1 --no-same-owner
patch -p1 --fuzz=0 < "$root/scripts/cloudflared/unix-websocket.patch"
cp "$root"/scripts/cloudflared/*_test.go ingress/
export GOWORK=off GOTOOLCHAIN=local CGO_ENABLED=0 GOEXPERIMENT=noboringcrypto
unset GOOS GOARCH GOFLAGS GOROOT
# A CF-only node need not have Go installed. Prefer a matching local toolchain.
# Otherwise use the pinned Go release in this build directory only.
if [[ $(go env GOVERSION 2>/dev/null || true) != go1.26.8 ]]; then
  cached=$(GOPROXY=off GOTOOLCHAIN=go1.26.8 go env GOROOT 2>/dev/null || true)
  if [[ -n "$cached" && -x "$cached/bin/go" ]]; then export PATH="$cached/bin:$PATH"; fi
fi
if [[ $(go env GOVERSION 2>/dev/null || true) != go1.26.8 ]]; then
  case $(uname -m) in
    x86_64) arch=amd64; go_sha=d0f743b33e8d8945e6b1f432edd15785c70507121d6e2a723b21285eddf8b57b ;;
    aarch64) arch=arm64; go_sha=211ffced9dcb9633a55eac6364816ec0ddd951389a740e88fa8b3337971bdda0 ;;
    *) echo '需要 Linux x86_64 或 ARM64' >&2; exit 1 ;;
  esac
  echo '本次构建临时使用 Go 1.26.8，退出后清理。'
  curl -fsSL --connect-timeout 15 --proto '=https' --max-filesize 83886080 --max-time 300 \
    "https://dl.google.com/go/go1.26.8.linux-$arch.tar.gz" -o go.tar.gz
  echo "$go_sha  go.tar.gz" | sha256sum -c -
  tar -xzf go.tar.gz --no-same-owner
  export PATH="$work/go/bin:$PATH"
fi
[[ $(go env GOVERSION) == go1.26.8 ]] || exit 1
go test -mod=readonly -count=1 -timeout 60s -run '^Test(WorkbenchUnix.*|ParseUnixSocket(TLS)?|HTTPServiceHostHeaderOverride|HTTPServiceUsesIngressRuleScheme)$' ./ingress
go build -mod=readonly -buildvcs=false -trimpath \
  -ldflags='-X main.Version=2026.10.0 -X main.BuildTime=codex-cloud-unix-ws.1' -o connector ./cmd/cloudflared
go mod verify
./connector --version
chmod 700 connector
mv -fT connector "$bin/cloudflared-failover"
echo '容灾版 Tunnel 已独立构建。现有服务和配置保持不变。'
