---
title: Release a library
description: Adopt Marquee in a library that releases with Changesets, so each release is built once at its tag, recorded on GitHub, and its docs kept for every major.
type: guides
---

A library adopts four of Marquee's pieces: checks, versioning, the release record with its notes, and docs. This guide
takes a repository that already uses Changesets.

## The config

Name the package, the docs and the gates the library already runs:

```yaml title="marquee.yaml"
lines:
  release: release/{major}.x
units:
  package: { kind: npm }
  docs: { kind: pages, build: pnpm docs:build, out: docs/dist, domain: lib.acme.dev }
gates:
  ashlar: { at: [pr], run: pnpm exec ashlar check --json }
changelog:
  format: prettier --write CHANGELOG.md package.json
docs:
  upgrade: docs/src/content/docs/upgrade/v{major}.mdx
  since: [src/usage.ts, schema/v1, docs/src/content/docs]
```

Changesets 3 skips a private package unless `.changeset/config.json` says
`"privatePackages": { "version": true, "tag": true }`.

## The workflows

Three short callers replace a release workflow, a docs workflow and a names workflow. Pin each to a commit of
Marquee, with its version in a comment:

```yaml title=".github/workflows/release.yml"
on:
  push:
    branches: [main, 'release/*']
jobs:
  release:
    permissions: { contents: write, pull-requests: write, actions: write, deployments: write }
    uses: kurvball/marquee/.github/workflows/marquee-release.yml@<sha> # v0.2.0
    with:
      checks: ci.yml gates.yml
    secrets: inherit
```

```yaml title=".github/workflows/gates.yml"
on:
  pull_request:
    types: [opened, edited, synchronize, reopened]
jobs:
  gates:
    uses: kurvball/marquee/.github/workflows/marquee-checks.yml@<sha> # v0.2.0
```

The repository needs **Allow GitHub Actions to create and approve pull requests** on, for the Version Packages pull
request.

## What a release does

Merging the Version Packages pull request runs `marquee release --yes`: the release gates, the tarball and the docs
built for `/` and for `/v<major>/`, `manifest.json` and `SHA256SUMS`, the tag, the GitHub Release, npm while
`NPM_PUBLISH` is `true`, and a Deployment to `production`. A release that stopped halfway is finished by running the
workflow again.
