---
title: Ship servers and a database
description: Plan how a release reaches Cloud Run and a Postgres database ring by ring, from images built once at the tag, with the ring's input recorded, expanding migrations before the servers and contracting ones after, and traffic back to recorded revisions on rollback. Plan mode in this version.
type: guides
---

An app with servers moves three things into a ring: its database, its servers, and the configuration they run with.
Marquee plans all three from the release's manifest, in an order that keeps the release before working. In this
version servers and databases are in **plan mode**: Marquee prints the exact commands, and `--yes` refuses the whole
plan before anything runs, so you carry it out by hand.

## Build each image once

An `image` unit's `build` command builds and pushes the image at the tag, and answers on the last line of stdout with
what it pushed (logs belong on stderr, but lines above the answer are tolerated):

```yaml title="marquee.yaml"
units:
  api: { kind: image, paths: [apps/api, packages], build: 'pnpm build:image api {version}' }
  worker: { kind: image, paths: [apps/worker, packages], build: 'pnpm build:image worker {version}' }
```

```json title="stdout"
{ "image": "europe-docker.pkg.dev/acme/app/api", "digest": "sha256:9c1f…" }
```

The manifest records the image by digest. A release whose `paths` didn't change keeps the image an earlier release
built, and every ring deploys that same digest: nothing is rebuilt for production.

## Describe the rings

```yaml title="marquee.yaml"
targets:
  prod-run:
    adapter: cloud-run
    project: acme-prod
    region: europe-west1
    services: { api: acme-api, worker: acme-worker }
    worker: worker
    smoke: 'curl -fsS {url}livez'
    url: acme-api-abc123-ew.a.run.app
  prod-db: { adapter: postgres, apply: 'pnpm db:apply {names}', environment: db/environments/prod }
rings:
  production:
    approvers: [acme-owner]
    servers: prod-run
    database: prod-db
    input: infra/prod.json
```

## What a promotion plans

`marquee promote v0.5.0 production` plans, in order:

1. The migrations that only expand, through `apply`, before anything else moves.
2. The revisions each service serves now, recorded so the ring can be rolled back to them.
3. Each service deployed from its image with no traffic, its revision named after the release and the input; the
   front service tagged as a candidate. A revision an earlier promotion already deployed is kept, not deployed again.
   Its settings are the project's own deploy flags, taken from the input: Marquee only names the revision after it.
4. The `smoke` command against the candidate at `https://<candidate>---<url>/`, then the `jobs` check, then the
   candidate tag removed.
5. All traffic moved, the worker first.
6. The migrations that contract, once the servers moved, then the database's own environment migrations.
7. A Deployment recording the revisions, the input commit and every migration applied.

## The input

`input` names the configuration a ring deploys with. A release from `main` takes the newest commit on `main` that
touches it. A line's release takes the commit the ring already runs with, so a fix doesn't carry a setting that waits
on `main`. `--input-commit <sha>` picks another, and promoting the release a ring runs with a new input deploys it
again, with no rebuild.

## Roll back

`marquee rollback production` moves each service's traffic back to the revisions the release before recorded, the
worker first, and refuses when it recorded no revision of a service. A release that ran with another input counts as
the one before, so a bad setting can be rolled back too. The database stays as it is: data never goes back, the
rollback's Deployment keeps the migrations that were applied, and a rollback over a migration that contracted is
refused.
