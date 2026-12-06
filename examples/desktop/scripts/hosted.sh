#!/usr/bin/env bash
set -euo pipefail
dir="$1"
rm -rf "$dir" "$dir.git"
cp -r examples/desktop "$dir"
cd "$dir"
sed -i 's/targets: \[linux-x64, linux-arm64, macos-arm64, windows-x64\]/targets: [linux-x64, linux-arm64, windows-x64]/' marquee.yaml
sed -i 's/{ adapter: github-environment, environment: release }/{ adapter: env }/' marquee.yaml
export GIT_AUTHOR_NAME=fixture GIT_AUTHOR_EMAIL=fixture@example.com GIT_AUTHOR_DATE=2026-12-03T12:00:00Z
export GIT_COMMITTER_NAME=fixture GIT_COMMITTER_EMAIL=fixture@example.com GIT_COMMITTER_DATE=2026-12-03T12:00:00Z
git init -q -b main
git config core.fileMode false
git add -A
git -c core.hooksPath=/dev/null commit -qm "The fixture app"
git clone -q --bare . "../$(basename "$dir").git"
git remote add origin "../$(basename "$dir").git"
git fetch -q origin
printf '{ "v": 1, "releases": [], "deployments": [] }\n' > record.json
npm ci --no-audit --no-fund
key="$(openssl genpkey -algorithm ed25519 | tr -d '\r')"
while IFS= read -r line; do echo "::add-mask::$line"; done <<< "$key"
{
  echo 'FIXTURE_SIGNING_KEY<<FIXTURE_KEY'
  echo "$key"
  echo 'FIXTURE_KEY'
  echo 'FIXTURE_BUILD=electron-builder'
} >> "${GITHUB_ENV:-/dev/null}"
