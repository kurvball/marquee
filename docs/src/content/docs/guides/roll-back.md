---
title: Roll back
description: Take a ring back to the release that ran there before, pausing its desktop channels and moving npm's dist-tag back, unless a migration or the servers' range makes going back unsafe.
type: guides
---

`marquee rollback <ring>` takes a ring back to the release that ran there before, as its Deployments record it.

```console title="Terminal"
$ pnpm exec marquee rollback stable
stable runs v1.1.0 (Deployment 31).
It goes back to v1.0.0, which ran there before.
Approval: @acme-owner, one of @acme-owner.

 1. Pause latest on linux-x64: nobody new updates to 1.1.0; installed copies stay, and the fix ships forward
    feed/latest-linux.yml: stagingPercentage 0
 2. Pause latest on macos-arm64: nobody new updates to 1.1.0; installed copies stay, and the fix ships forward
    feed/latest-mac.yml: stagingPercentage 0
 3. Record v1.0.0 in stable, as a rollback from v1.1.0
```

## What it does

- **Desktop channels** that offer the release pause: installed copies keep what they have, and nobody new updates to
  it.
- **npm** moves the line's dist-tag back to the release before, when publishing is on.
- **The record** gets a Deployment of the release before, with the task `marquee:rollback`, so `status`, the
  flow-back gate and the next promotion all see what runs.

Running it twice doesn't go back twice: a release a rollback left is never the one it returns to.

## When it refuses

- A migration between the two releases contracts, or its kind is unknown: the older release may not run on today's
  schema. Ship a fix forward instead; see [Migrations](/concepts/migrations/).
- The older release's servers need a newer desktop than a channel offers; see
  [Desktop channels](/concepts/desktop-channels/).
- A project with migrations can't read a manifest for one of the two releases, so it can't tell what lies between.
- The person running it isn't one of the ring's approvers.

A ring that moves servers or a database rolls back from 0.5.0, and `rollback` takes `main`'s releases back: a line's
production is taken back by promoting its release before. The reusable `marquee-rollback.yml` runs the same
command from a workflow.
