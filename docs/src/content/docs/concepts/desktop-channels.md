---
title: Desktop channels
description: How Marquee moves one desktop build from a beta channel to the channel everyone gets, as the update feed Electron apps read, with staged rollouts, a pause for rollback, and the range of versions the servers accept.
type: concepts
---

A desktop app updates itself from a feed: a folder of channel files, one per channel and platform, that its updater
reads. Marquee builds the app once at the tag, then **promoting a release into a ring moves that ring's channels** to
it. The bytes users download from `latest` are the bytes `beta` tried.

## Channels are files in the feed

An Electron app built with electron-builder reads `latest` unless it is told otherwise; an app set to `beta` reads
`beta`. Each channel is one file per platform:

| Target        | Channel file                |
| ------------- | --------------------------- |
| `windows-x64` | `<channel>.yml`             |
| `macos-arm64` | `<channel>-mac.yml`         |
| `linux-x64`   | `<channel>-linux.yml`       |
| `linux-arm64` | `<channel>-linux-arm64.yml` |

electron-builder writes `latest*.yml` beside each build. Marquee keeps those files with the release, and at the
promotion copies the installers into the feed and writes the ring's channel files from them, so their checksums are
the release's own. Marquee's tests run electron-updater's own code against the feed it writes: the update check, the
download, and the checksum.

A ring names its channels as the updater does:

```yaml title="marquee.yaml"
units:
  app:
    kind: electron
    identities: [prod]
    targets: [linux-x64, macos-arm64]
    build: node scripts/build.mjs {identity} {target}
    out: out/{identity}/{target}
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
```

## No channel falls behind the one after it

An app on `beta` should never be offered something older than `latest`. When a promotion moves `latest` past what
`beta` offers, Marquee moves `beta` with it, in the same plan.

## Staged rollout and pause

`marquee promote v1.1.0 stable --rollout 20` offers the release to 20% of installs: the channel file gets
`stagingPercentage: 20`, and each install's updater decides by its own id. Promoting again without `--rollout` offers
it to everyone.

A rollback can't take a desktop app back: installed copies stay on what they have. So `marquee rollback stable`
**pauses** the channel instead (`stagingPercentage: 0`), so nobody new updates to the bad release, and the fix ships
forward as the next release.

## The range the servers accept

A desktop app that talks to servers works only with servers that accept its version. `desktop-minimum` in
`marquee.yaml` names the oldest desktop a release's servers accept, and each promotion writes it beside the channels
as `range.json`. Marquee refuses:

- a promotion whose channels would offer a desktop older than that minimum;
- a rollback whose older servers wouldn't accept a desktop a channel already offers: those servers take their own
  `desktop-minimum` up to their own version.

A project without servers leaves `desktop-minimum` out, and neither check applies.
