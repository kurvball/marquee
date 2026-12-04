---
title: Read what runs where
description: Read a repository's record with marquee status, on your machine or in a workflow, and choose where Marquee reads it from.
type: guides
---

`marquee status` reads the record and changes nothing. It needs to know the repository, and `gh` signed in with
access to it.

## On your machine

Run it from anywhere inside the repository. Marquee finds `marquee.yaml` in the folder you run it from or the nearest
one above it, and reads the repository from the `origin` remote:

```sh title="Terminal"
gh auth status
pnpm exec marquee status
```

To name the repository yourself, set `repository: owner/name` in `marquee.yaml`.

## In a workflow

In GitHub Actions, `GITHUB_REPOSITORY` names the repository, and `gh` uses `GH_TOKEN`. Check out with every tag, so
Marquee can tell which line a Release is on:

```yaml title=".github/workflows/status.yml"
- uses: actions/checkout@v7
  with:
    fetch-depth: 0
- run: pnpm exec marquee status
  env:
    GH_TOKEN: ${{ github.token }}
```

Without the tags, Marquee refuses to guess, and says to fetch them.

## From a file

`--record file:<path>`, or `MARQUEE_RECORD=file:<path>`, reads one JSON file instead of GitHub, which is how a test
or a proof runs without the network.
