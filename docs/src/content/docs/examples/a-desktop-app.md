---
title: A desktop app
description: The small Electron app in examples/desktop, which Marquee's tests release through beta and latest channels, a hosted workflow builds and signs on Linux runners with a throwaway key, and each pull request that changes previews brings up on Fly.
type: examples
---

`examples/desktop/` in Marquee's repository is a small Electron app with no servers. Its `marquee.yaml` has one
`electron` unit with four targets, a feed folder, a `fly` target that previews pull requests, `beta` and `stable`
rings, and a custody for signing.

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

## A preview of each pull request

The `previews` target serves `site/`, the page the app opens, with Marquee's static server, one Fly app per pull
request in the `personal` organization. The `beta` ring names it in `previews`:

```yaml title="examples/desktop/marquee.yaml"
targets:
  previews: { adapter: fly, org: personal, app: 'marquee-fixture-pr-{number}', folder: site }
rings:
  beta: { previews: previews }
```

The `Fixture preview` workflow calls `marquee-preview.yml` on each pull request that changes the fixture or the
code that runs previews: each push brings the pull request's preview up at
`https://marquee-fixture-pr-<number>.fly.dev/`, recorded on it as a Deployment in `beta/marquee-fixture-pr-<number>`.
The job runs in the `previews` environment with the repository's `FLY_API_TOKEN`. Without the token, Marquee plans
the preview and refuses it before anything runs.

`Fixture preview down` takes it down when the pull request closes, merged or not. It runs for every pull request,
since GitHub filters the `closed` event by `paths` too: a pull request whose last push no longer changes the fixture
would otherwise keep its preview. When there is no preview to take down, it has nothing to do.
