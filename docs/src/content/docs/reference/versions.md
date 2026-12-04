---
title: Versions
description: What Marquee's version numbers promise from 1.0.0 on, how the JSON contract grows, which Node it runs on, and how a release of Marquee is made.
type: reference
---

Marquee follows [semantic versioning](https://semver.org/spec/v2.0.0.html): `major.minor.patch`. From 1.0.0, the
number says what an upgrade can do to a project. A patch fixes, a minor adds, and only a major removes or changes what
a project relies on, with an upgrade guide that says what to do.

## What the version covers

Projects run Marquee in their release workflows and read what it records, so these are its public API:

- **The commands and their options**, and what `--yes` does for each: the [CLI reference](/reference/cli/).
- **The exit codes:** 0 when a command planned, did, or had nothing to do; 1 when it was refused or a step failed; 2
  when the command line, the config or the record is wrong.
- **The JSON outputs**, as the schemas in `schema/v1/` describe them: the [JSON contract](/reference/json/).
- **The config:** every key `marquee.yaml` takes, and what it means: the [config file reference](/reference/config/).
- **The record:** tag names, the manifest, the Deployment environments, tasks and payloads, which other projects and
  later versions of Marquee read: see [the record](/concepts/the-record/).
- **The reusable workflows' inputs and secrets.**

The text a command prints for a person isn't on this list. A script reads `--json`.

## What each part of the number may change

| Change                                                                                                                                              | Bump  |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| A command, option, config key, output field or workflow input removed or renamed; an exit code that means something else; a record read differently | major |
| A new command, option, config key, optional output field, adapter or gate                                                                           | minor |
| A fix that keeps every shape and meaning                                                                                                            | patch |

A major release comes with its [upgrade guide](/upgrade/): every change that breaks a config, a command or a JSON
answer, and what to do about each. The built-in `changeset` gate refuses a major changeset whose pull request leaves
that guide, named by `docs.upgrade`, unchanged.

## The JSON contract

Every `--json` output carries `"v": 1` and has a JSON Schema in `schema/v1/`, shipped in the package as
`@kurvball/marquee/schema/v1/<name>.schema.json`.

- **Version 1 only grows.** Adding an optional field is the only change a v1 schema takes.
- **A shape that changes is a new folder.** A field that changes or goes is a new schema in `schema/v2/`, in a major
  release. `schema/v1/` stays as it is.
- **Check output against the schema of the version that printed it.** Most objects Marquee prints list every field
  they may hold, so an older copy of a schema refuses a field added since.
- **The gate answer** is a contract of its own, with its own `v`: a reader ignores the fields it doesn't know, and
  version 1 only ever adds optional ones. See [the gate answer](/concepts/gates/#the-gate-answer).
- **`marquee.yaml`** has its schema too, `schema/v1/config.schema.json`. A new key is optional, so a config that works
  keeps working. An older Marquee refuses a key it doesn't know: upgrade Marquee before you use a newer key.

## Added in

Each part of the public API says the version that added it:

- **`x-added-in`** in a schema: on each schema, and on each field added after the schema itself. The JSON contract
  and the config file reference show it as an "Added in" badge.
- **`since`** in `src/usage.ts`: on each command and each option. The CLI reference shows it the same way.

A change that isn't released yet says `unreleased` there, and the reference shows "Added in: unreleased". The version
step writes the version in when it releases, in each file or folder `docs.since` lists. Marquee's own `marquee.yaml`
lists its command definitions, its schemas and its docs, and a project can keep its own docs the same way:

```yaml title="marquee.yaml"
docs:
  since: [src/usage.ts, schema/v1, docs/src/content/docs]
```

## Before 1.0.0

Before 1.0.0, a minor could still change a shape, and its changeset said so. [Upgrade to 1.0](/upgrade/v1/) lists
what changed across the 0.x releases, and what to do.

## Node and tools

- **Node 22.18 or later:** `engines` in `package.json` says `>=22.18`. CI runs every change on Node 22 and 24.
- **The reusable workflows** run Marquee on Node 24, unless their `node-version` input names another.
- **Git and the GitHub CLI**, `gh`, signed in to the repository Marquee reads.

## Security fixes

The latest minor version of the latest major version gets security fixes, released as a patch of that minor. When a
new minor version comes out, the one before it stops getting them. `SECURITY.md`, in Marquee's repository, says how
to report one.

## How Marquee is released

Marquee releases itself: its release workflow calls its own reusable workflow, `marquee-release.yml`, with
`marquee: node src/cli.ts`, so every release runs `marquee version` and `marquee release` from the source it releases.
Nobody edits the version in `package.json` or `CHANGELOG.md` by hand.

1. **Every pull request adds a changeset**, `patch`, `minor` or `major` as the table above says, or an empty one when
   no user would notice. CI fails a pull request with neither.
2. **Merging into `main`** opens, or updates, the **Version Packages (main)** pull request with
   `marquee version --yes`: it bumps `package.json`, writes and dates the changelog's section, and replaces
   `unreleased` with the version.
3. **Merging that pull request** runs `marquee release --yes`: the release gates, the tarball and the docs builds, the
   manifest, the tag, the GitHub Release, npm while its switch is on, and the `production` Deployment.
4. **A fix production needs** while `main` holds work that mustn't ship yet goes out from `release/<major>.x` as a
   patch, not marked latest, through [the hotfix lane](/guides/the-hotfix-lane/).

Each release is a tag `vX.Y.Z` and a GitHub Release whose notes are the version's section of `CHANGELOG.md`, with the
release built once at the tag attached: the package's tarball, `kurvball-marquee-X.Y.Z.tgz`, the docs site built for
`/` and for `/vX/`, `manifest.json` and `SHA256SUMS`. A Deployment to `production` records it. Install a version from
its tarball, as [Get started](/get-started/) says; publishing to npm is written into the workflow, and off for now.
