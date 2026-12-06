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
  ashlar: { at: [pr], run: 'pnpm exec ashlar check --gate --since {base}' }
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
    permissions:
      { contents: write, pull-requests: write, actions: write, deployments: write, id-token: write }
    uses: kurvball/marquee/.github/workflows/marquee-release.yml@<sha> # v0.7.0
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
    uses: kurvball/marquee/.github/workflows/marquee-checks.yml@<sha> # v0.7.0
```

The repository needs **Allow GitHub Actions to create and approve pull requests** on, for the Version Packages pull
request.

## Publish to npm with no stored token

The release publishes to npm through npm's
[trusted publishing](https://docs.npmjs.com/trusted-publishers): the release workflow proves who it is with its own
GitHub identity, so no npm token is stored anywhere, and npm adds provenance to a package published from a public
repository.

1. On npmjs.com, open the package's **Settings**, then **Trusted publishing**, and add a GitHub Actions publisher:
   the repository, and `release.yml` as the workflow. npm names a trusted publisher only for a package it already
   holds: publish the first version with a token, as below, then name the publisher and drop the token.
2. Give the release job `id-token: write`, as the caller above does.
3. Set the repository variable `NPM_PUBLISH` to `true`.

The reusable workflow installs an npm recent enough for trusted publishing. Before anything is published, `marquee
release` refuses a job that has neither trusted publishing nor a token, or an npm older than 11.5.1. To publish with
a token instead, pass `npm-auth: token` and an `NPM_TOKEN` secret.

## What a release does

Merging the Version Packages pull request runs `marquee release --yes`: the release gates, the tarball and the docs
built for `/` and for `/v<major>/`, `manifest.json` and `SHA256SUMS`, the tag, the GitHub Release, npm while
`NPM_PUBLISH` is `true`, and a Deployment to `production`. A release that stopped halfway is finished by running the
workflow again.

## Changesets that announce

A changeset says what a change means to change, and its summary becomes the release's notes. Below the summary, it
may name the scenarios and roles the change means to change, for the family's tools, in a fenced `announce` block, as
[Rehearse's changeset reference](https://rehearse.kurvball.ca/reference/changesets/) defines:

````md title=".changeset/two-decimal-prices.md"
---
'@acme/shop': minor
---

Prices are sent and written with two decimals.

```announce
rehearse: packages/api/items.hurl#The owner sees every item
```
````

The block is for tools, not readers: `marquee version` leaves it out of the changelog, and the release notes leave it
out too. Rehearse reads the same changesets as its announced changes when a gate runs it with
`--announce-from changesets`:

```yaml title="marquee.yaml"
gates:
  rehearse:
    { at: [pr], run: 'pnpm exec rehearse compare --affected --base {base} --announce-from changesets --json' }
```
