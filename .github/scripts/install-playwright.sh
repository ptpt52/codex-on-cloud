#!/usr/bin/env bash
set -euo pipefail

if [[ ${GITHUB_ACTIONS:-} != true ]]; then
  echo 'This script only installs browser dependencies on GitHub Actions runners' >&2
  exit 1
fi
case "${1:-}" in
  chromium|firefox|webkit) engine=$1 ;;
  *) echo 'Expected a pinned Playwright browser engine' >&2; exit 2 ;;
esac

# Each dependency install refreshes indexes. Rotate only after a failing APT
# step, since a successful index update can still refer to a retired .deb.
for attempt in 1 2 3; do
  if npx --no-install playwright install-deps "$engine"; then
    exec npx --no-install playwright install "$engine"
  fi
  if (( attempt == 3 )); then exit 1; fi
  echo 'Browser system dependencies failed to install. Trying the next verified Ubuntu archive.' >&2
  sudo --preserve-env=GITHUB_ACTIONS python3 .github/scripts/prepare-apt.py --next-archive
done
