#!/usr/bin/env bash
# Explicit, offline-at-runtime alternative to the stock connector. Never replace it.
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
curl -fsSL --proto '=https' --max-filesize 8388608 --max-time 180 \
  "https://codeload.github.com/cloudflare/cloudflared/tar.gz/$commit" -o source.tar.gz
echo "$digest  source.tar.gz" | sha256sum -c -
tar -xzf source.tar.gz --strip-components=1 --no-same-owner
patch -p1 --fuzz=0 < "$root/scripts/cloudflared/unix-websocket.patch"
cp "$root"/scripts/cloudflared/*_test.go ingress/
export GOWORK=off GOTOOLCHAIN=go1.26.8 CGO_ENABLED=0 GOEXPERIMENT=noboringcrypto
unset GOOS GOARCH GOFLAGS
[[ $(go env GOVERSION) == go1.26.8 ]] || exit 1
go test -mod=readonly -count=1 -timeout 60s -run '^Test(WorkbenchUnix.*|ParseUnixSocket(TLS)?|HTTPServiceHostHeaderOverride|HTTPServiceUsesIngressRuleScheme)$' ./ingress
go build -mod=readonly -buildvcs=false -trimpath \
  -ldflags='-X main.Version=2026.10.0 -X main.BuildTime=codex-cloud-unix-ws.1' -o connector ./cmd/cloudflared
go mod verify
./connector --version
chmod 700 connector
mv -fT connector "$bin/cloudflared-failover"
echo '容灾版 Tunnel 已独立构建。现有服务和配置保持不变。'
