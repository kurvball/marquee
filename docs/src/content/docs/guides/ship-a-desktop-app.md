---
title: Ship a desktop app
description: Release an Electron app through beta and stable channels, with each target built once on its own hosted runner at the tag, signed there, sealed into one release, and promoted by moving the update feed.
type: guides
---

This guide takes an Electron app built with electron-builder from a version commit to users on `beta`, then on
`latest`. Read [Desktop channels](/concepts/desktop-channels/) first for what a channel is.

## Describe the app

```yaml title="marquee.yaml"
units:
  app:
    kind: electron
    identities: [prod]
    targets: [linux-x64, linux-arm64, macos-arm64]
    build: node scripts/build.mjs {identity} {target}
    out: out/{identity}/{target}
    sign:
      run: node scripts/sign.mjs {identity} {target} {out}
      custody: release
      needs:
        macos: [CSC_LINK, CSC_KEY_PASSWORD, APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER]
targets:
  feed: { adapter: electron-feed, store: dir, path: feed }
rings:
  beta:
    hotfix: true
    desktop: { unit: app, identity: prod, channels: [beta], feed: feed }
  stable:
    after: beta
    approvers: [acme-owner]
    desktop: { unit: app, identity: prod, channels: [latest], feed: feed }
custody:
  release: { adapter: github-environment, environment: release }
```

- `build` runs once per identity and target, at the tag, and leaves electron-builder's files in `out`, its
  `latest*.yml` among them.
- `sign` runs after it with the secrets its custody holds; see
  [Sign without one machine](/guides/sign-without-one-machine/).
- `identities` are side-by-side builds, such as a dogfood build with its own app id. Most apps have one.

## Build each target on its own runner

Native modules and OS signing mean no cross-builds: each target builds on a runner of its own OS and architecture.
The reusable `marquee-desktop.yml` does that once the Version Packages pull request has merged, then seals one release
from every runner's files. `marquee-release.yml`, with `release: false`, keeps opening that pull request:

```yaml title=".github/workflows/release.yml"
name: Release

on:
  push:
    branches: [main, 'release/*']

jobs:
  version:
    permissions:
      contents: write
      pull-requests: write
      actions: write
      deployments: write
      id-token: write
    uses: kurvball/marquee/.github/workflows/marquee-release.yml@<sha> # v0.4.0
    with:
      release: false
  desktop:
    needs: version
    permissions:
      contents: write
      deployments: write
    uses: kurvball/marquee/.github/workflows/marquee-desktop.yml@<sha> # v0.4.0
    secrets: inherit
    with:
      unit: app
      targets: >-
        [{ "target": "linux-x64", "runs-on": "ubuntu-24.04" },
         { "target": "linux-arm64", "runs-on": "ubuntu-24.04-arm" },
         { "target": "macos-arm64", "runs-on": "macos-15" }]
```

Its first job plans the release: it stops when there is nothing to release, and fails when the plan is refused. Each
build job then runs `marquee build app --identity prod --target <target> --yes` in the `release` environment, the only
jobs that get its secrets, and keeps its files, stamped with the commit they were built at. The seal job brings them
together and runs `marquee release --yes`, which refuses files built at another commit, writes `manifest.json` and
`SHA256SUMS`, tags, and creates the Release as a draft until its last ring publishes it.

## Windows, without a certificate

A Windows target builds an NSIS installer on a Windows runner:

```yaml title=".github/workflows/release.yml"
targets: >-
  [{ "target": "linux-x64", "runs-on": "ubuntu-24.04" },
   { "target": "windows-x64", "runs-on": "windows-2025" }]
```

The build job runs every step in bash, from Git for Windows, as on the other runners, so `build` and `sign` are the
same commands everywhere.

Without an Authenticode certificate the installer is unsigned. Windows SmartScreen warns the first people who run it,
and electron-updater checks no publisher when it updates. The `sha512` in `latest.yml` guards each download against
damage; to guard it against a feed someone changed, `sign` can sign each installer with a key of the app's own, as
Marquee's fixture app does. The feed holds each file `latest.yml` names with the files beside it whose names extend
it, such as its `.sig` and `.blockmap`, so the app can check that signature before it installs, and electron-updater
can download only the blocks that changed.

electron-builder names the installer `${productName} Setup ${version}.exe` by default. GitHub renames a Release asset
whose name holds a space, or any character but a letter, a digit, `-`, `_`, `+`, `@` and single dots between them,
so `latest.yml` would name a file the Release doesn't hold. Marquee refuses such a name on every target, right after
the build and before anything signs it. Name the installer without spaces, and write the product's name out in
`artifactName` when it holds one:

```json title="package.json"
{
  "build": {
    "win": { "target": ["nsis"] },
    "nsis": { "artifactName": "${productName}-Setup-${version}.${ext}" }
  }
}
```

One Windows target per unit: `windows-x64` and `windows-arm64` would both write `latest.yml`.

## Promote

```console title="Terminal"
$ pnpm exec marquee promote v1.0.0 stable --rollout 20
stable runs v0.9.0 (Deployment 12).
The release: v1.0.0, from main.
Approval: @acme-owner, one of @acme-owner.

 1. Offer app 1.0.0 on latest for linux-x64, to 20% of users
    feed/latest-linux.yml: 0.9.0 → 1.0.0
 2. Offer app 1.0.0 on latest for linux-arm64, to 20% of users
    feed/latest-linux-arm64.yml: 0.9.0 → 1.0.0
 3. Offer app 1.0.0 on latest for macos-arm64, to 20% of users
    feed/latest-mac.yml: 0.9.0 → 1.0.0
 4. Write the range the servers accept beside the channels
    feed/range.json: minimum none
 5. Publish the GitHub Release v1.0.0, marked latest
 6. Record v1.0.0 in stable
```

`stable` comes after `beta`, so the release must run in `beta` first, and only one of its `approvers` may promote it.
In Actions, Marquee takes who started the run (`GITHUB_TRIGGERING_ACTOR`); on a machine, `GITHUB_ACTOR` or the `gh`
login. With neither, it refuses: an approval it can't name is no approval. On a machine, the variable is trusted, so
the record's Deployments are what to audit.
The reusable `marquee-promote.yml` runs the same command from a workflow; its `feed-pull` and `feed-push` commands
bring the published feed in before and send it back after, for a feed served from a bucket.

Promoting again without `--rollout` offers the release to everyone.
