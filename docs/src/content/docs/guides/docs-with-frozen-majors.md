---
title: Docs with frozen majors
description: Keep the docs of every older major at /v<major>/ beside the live docs, built once at each release's tag and put together from Release assets.
type: guides
---

When 2.0 ships, people on 1.x still need 1.x's docs. A `pages` unit keeps them: each release builds its docs twice at
its tag, for `/` and for `/v<major>/`, and attaches both to its GitHub Release as `docs-site.tar.gz` and
`docs-site-v<major>.tar.gz`.

```yaml title="marquee.yaml"
units:
  docs: { kind: pages, build: pnpm docs:build, out: docs/dist, domain: lib.acme.dev }
```

The build command runs with `DOCS_SITE` (`https://` and the domain) and `DOCS_BASE` (empty, then `/v<major>`), so the
site's own config reads both.

## Putting the site together

`marquee docs` builds nothing. It reads the Releases and serves production's release at `/`, and the last release of
each older major at `/v<major>/`:

```console title="Terminal"
$ pnpm exec marquee docs --out _site
 2. Serve v2.1.0's docs-site.tar.gz at /
 3. Serve v1.4.0's docs-site-v1.tar.gz at /v1/
```

A patch on `release/1.x` replaces what `/v1/` serves and nothing else. A release made before Marquee has no docs
assets, so its mount is skipped, and the plan says so. Set `frozen: false` to keep only the live docs.
