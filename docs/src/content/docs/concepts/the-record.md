---
title: The record
description: Where Marquee keeps what runs where (tags, GitHub Releases with a manifest, and Deployments), how it reads production's tag, and why a library keeps one production per line.
type: concepts
---

Marquee keeps no database and runs no service. Everything it knows sits on GitHub, where anyone with access to the
repository can read it:

- **a tag** for each release, `v1.2.0`;
- **a GitHub Release** for each tag, with the changelog section as its notes and the release's files attached;
- **a GitHub Deployment** for each move of a release into a ring, whose environment is the ring.

`marquee release` writes this record: it makes the tag, attaches the release's files to the GitHub Release with
`manifest.json` and `SHA256SUMS`, and records a Deployment. Marquee reads only Deployments it made itself (the tasks `marquee:promote` and
`marquee:rollback`, on a release tag), so a workflow's own `environment:` Deployments never read as a release.

## Production's tag

Production's tag is the release on the newest successful Deployment to the last ring. Marquee reads it from there,
never from a branch name. When no Deployment records one yet, it falls back to the newest GitHub Release whose tag is
on `main`, then to the highest version tag on `main`, and `marquee status` says which it used.

## One production per line, for a library

An app's rings replace each other: a hotfix release from `release/0.4` replaces what production ran. A library's lines
sit side by side instead, as npm's dist-tags do: `1.4.1` on `release/1.x` doesn't replace `2.1.0`. So a project
without rings records `main`'s releases in the environment `production` and each line's in its own, such as
`production/release-1.x`, and production's tag stays `main`'s.

## A pull request's preview

A preview is a commit, not a release, so it never reads as what a ring runs. `marquee preview` records it as a
transient Deployment of the pull request's head commit, task `marquee:preview`, in an environment of its own,
`<ring>/<app>` such as `staging/acme-pr-12`, with the preview's address on its status. Its payload holds the pull
request's number, the app, the address and the target. Taking the preview down marks it inactive. See
[Preview each pull request](/guides/preview-each-pull-request/).

## A file record

The same Releases and Deployments can live in one JSON file, with `--record file:<path>`. Tests use it, and so does
a proof that must not reach GitHub.
