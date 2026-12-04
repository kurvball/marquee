---
title: An app with servers
description: The marquee.yaml of an app with two container images on Cloud Run, a Postgres database with its migrations, a production input file, and staging then production rings, with what each command plans for it.
type: examples
---

An app runs two images on Cloud Run, an API and a worker, and keeps its data in Postgres. Each release goes to
staging first, then to production, which only `acme-owner` may promote. Production's settings live in
`infra/prod.json`, and fixes for production go on a `release/<major>.<minor>` line.

```yaml title="marquee.yaml"
lines:
  release: release/{major}.{minor}
units:
  api: { kind: image, paths: [apps/api, packages], build: 'pnpm build:image api {version}' }
  worker: { kind: image, paths: [apps/worker, packages], build: 'pnpm build:image worker {version}' }
  db: { kind: migrations, dir: db/migrations }
targets:
  staging-run:
    adapter: cloud-run
    project: acme-staging
    region: europe-west1
    services: { api: acme-api, worker: acme-worker }
    worker: worker
    smoke: 'curl -fsS {url}livez'
    url: acme-api-def456-ew.a.run.app
  prod-run:
    adapter: cloud-run
    project: acme-prod
    region: europe-west1
    services: { api: acme-api, worker: acme-worker }
    worker: worker
    smoke: 'curl -fsS {url}livez'
    url: acme-api-abc123-ew.a.run.app
  staging-db: { adapter: postgres, apply: 'pnpm db:apply staging {names}' }
  prod-db: { adapter: postgres, apply: 'pnpm db:apply prod {names}', environment: db/environments/prod }
rings:
  staging:
    servers: staging-run
    database: staging-db
  production:
    after: staging
    approvers: [acme-owner]
    hotfix: true
    servers: prod-run
    database: prod-db
    input: infra/prod.json
```

`build:image` and `db:apply` are the project's own scripts. The first builds and pushes an image, then prints its
name and digest as JSON on its last line; the second applies the migrations it is given by name.
[Ship servers and a database](/guides/ship-servers-and-a-database/) says what each one answers.

## What `marquee release` does

It builds each image once, at the tag, with `build:image`, and records it in the release's manifest by digest. An
image whose `paths` didn't change since the release before is kept from that release: a release that only touches
`apps/api` builds `api` and keeps `worker`. It reads `db`'s migrations by name, with their checksums and kinds, and
refuses a new one whose kind it can't tell. Then it tags the release and creates its GitHub Release as a draft.

A project with rings records no Deployment when it releases: the release runs nowhere until it is promoted, and
production, the last ring, publishes the draft.

## What `marquee promote` does

`marquee promote v1.1.0 staging` plans, in order:

1. `pnpm db:apply staging` with the new migrations that only expand, before anything else moves.
2. `gcloud run services describe` for each service, so staging can be rolled back to what it serves now.
3. `acme-api` and `acme-worker` deployed from the digests in the manifest, with no traffic, as revisions named after
   the release, such as `acme-api-v1-1-0`. `acme-api` is tagged `candidate`.
4. The smoke, `curl -fsS https://candidate---acme-api-def456-ew.a.run.app/livez`, then the `candidate` tag taken off.
5. All traffic moved to the new revisions, `acme-worker` first.
6. `pnpm db:apply staging` with the new migrations that contract, once the servers moved.
7. A Deployment of `v1.1.0` to staging, with the revisions and the migrations it applied.

A migration that contracts and has no `needs` is refused before any step: see [Migrations](/concepts/migrations/).

## What `marquee plan production` does

It prints the same plan for production's own target and database, for the release the version file names, and
changes nothing. Production adds four things:

- **The approval:** the plan names who runs it, from `GITHUB_TRIGGERING_ACTOR` or `GITHUB_ACTOR`, or from `gh`, and
  refuses anyone but `@acme-owner`. Where it can't name anyone, it says
  `Approval: one of @acme-owner, checked when this runs.`, and `marquee promote --yes` refuses.
- **The input:** `infra/prod.json` at the newest commit on `main` that touches it. Each revision is named after the
  release and that commit, such as `acme-api-v1-1-0-00e82f6`, so a new setting deploys the same images again.
- **The environment's migrations:** the `.sql` files in `db/environments/prod` that production hasn't applied, after
  the application's.
- **The Release:** the draft published, and marked latest.

The plan is refused while staging doesn't run the release yet, since production comes `after: staging`. A release
from a line skips staging: with `hotfix: true`, it enters production directly, with the input production already
runs with, so a fix doesn't carry a setting that waits on `main`.

## What runs in plan mode

In this version, the Cloud Run and Postgres targets are in plan mode:

- `marquee release --yes` does everything it plans: the images built and pushed, the migrations read, the tag
  pushed, and the draft Release made.
- `marquee promote --yes` refuses a plan that holds a server or database step, whole, before any step runs, with the
  gate `plan-mode`. Run it without `--yes`, and carry out its steps by hand, in their order.
- The Deployment is one of those steps, so nothing records a promotion carried out by hand until you record it, and
  production's plan is refused until a Deployment records the release in staging.
