---
title: A library
description: The marquee.yaml of a library that publishes to npm and GitHub Pages, keeps a release/1.x line for patches, and holds every change to Ashlar.
type: examples
---

A library ships a package and its docs. It has no servers and no desktop, so it needs no rings: a release is
published when it is made, and patches to an older major go on a `release/<major>.x` line.

```yaml title="marquee.yaml"
lines:
  release: release/{major}.x
units:
  package: { kind: npm }
  docs: { kind: pages, build: pnpm docs:build, out: docs/dist, domain: lib.acme.dev }
gates:
  ashlar: { at: [pr], run: 'pnpm exec ashlar check --gate --since {base}' }
forbid:
  - path: ashlar.baseline.json
    why: The library passes every Ashlar rule with no baseline. Fix the breaks, and remove the file.
```

Marquee's own `marquee.yaml`, at the root of its repository, starts from this file, and adds its reserved names, its
changelog's format command and the folders whose "Added in" a release fills in.
