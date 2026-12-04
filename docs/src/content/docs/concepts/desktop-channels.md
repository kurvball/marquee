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

A Tauri app's feed is one `latest.json` per channel, keyed by platform (`darwin-aarch64`, `windows-x86_64`); Marquee
plans it, in a folder or a bucket, and `--yes` refuses it in this version.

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

## Channels only go up

- **A channel never goes down.** When a channel already offers a newer version, it keeps it, and the plan says so.
- **No channel falls behind a later ring's.** An app on `beta` should never be offered something older than `latest`:
  a promotion that would leave `beta` below `latest` is refused, and one that moves `latest` past `beta` raises
  `beta` with it, in the same plan.
- **A ring never goes back by promotion.** A release older than what a ring runs is refused there: going back is a
  rollback. A fix from `release/1.0` passes over a ring that already runs `1.1.0`, and goes on to the rings that still
  run its line.

## Staged rollout and pause

`marquee promote v1.1.0 stable --rollout 20` offers the release to 20% of installs: the channel file gets
`stagingPercentage: 20`, and each install's updater decides by its own id. Promoting the same release again without
`--rollout` offers it to everyone. A promotion is done only when the record and the feed both say so: when either
differs, running it again finishes it, so a retried workflow repairs a feed it didn't publish.

A rollback can't take a desktop app back: installed copies stay on what they have. So `marquee rollback stable`
**pauses** each channel that offers the release (`stagingPercentage: 0`), so nobody new updates to it, and the fix
ships forward as the next release. Promoting that release again resumes the channel, and the plan says so.

## The range the servers accept

A desktop app that talks to servers works only with servers that accept its version. `desktop-minimum` in
`marquee.yaml` names the oldest desktop a release's servers accept, and each promotion writes it beside the ring's
channels in `range.json`, one minimum per channel. Marquee refuses:

- a promotion whose channels would offer a desktop older than that minimum;
- a rollback to a release whose servers need a newer desktop than a channel offers.

The range is a minimum: older servers are trusted with newer desktops, so the API must keep accepting what it once
served. A project without servers leaves `desktop-minimum` out, and neither check applies.
