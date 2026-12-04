---
title: A desktop app
description: The small Electron app in examples/desktop, which Marquee's tests release through beta and latest channels, and which a hosted workflow builds and signs on Linux runners with a throwaway key.
type: examples
---

`examples/desktop/` in Marquee's repository is a small Electron app with no servers. Its `marquee.yaml` has one
`electron` unit with three targets, a feed folder, `beta` and `stable` rings, and a custody for signing.

## Try it

From a copy of the folder, committed in a Git repository of its own:

```console title="Terminal"
$ echo '{ "v": 1, "releases": [], "deployments": [] }' > record.json
$ export MARQUEE_SECRETS='{ "FIXTURE_SIGNING_KEY": "<an Ed25519 private key in PEM>" }'
$ npx marquee release --record file:record.json --yes
$ npx marquee promote v1.0.0 beta --record file:record.json --yes
$ GITHUB_ACTOR=acme-owner npx marquee promote v1.0.0 stable --rollout 20 --record file:record.json --yes
$ GITHUB_ACTOR=acme-owner npx marquee rollback stable --record file:record.json
```

Its build script writes small stand-ins for the installers and electron-builder's `latest*.yml`, so this runs in
seconds on any machine. `feed/` then holds what an Electron app would read.

## On hosted runners

The `Fixture` workflow builds the same app with electron-builder on Linux x64 and arm64 runners, signs each build
with an Ed25519 key made for that run and thrown away, seals one release from both runners' files with
`marquee-desktop.yml`, and attaches its `manifest.json` and `SHA256SUMS` to the run. It records into a file, so it
tags and publishes nothing.
