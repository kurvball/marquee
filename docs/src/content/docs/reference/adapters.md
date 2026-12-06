---
title: Adapters
description: Every adapter Marquee has in this version, from the record to npm, and whether --yes carries it out, only plans it, or acts on local files alone.
type: reference
---

An adapter is how Marquee reaches one thing outside the repository: the record, a unit's build, servers, a database,
an update feed, the secrets that sign, or npm. Each is in one of three states in this version.

| State         | What `--yes` does                                                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Live**      | What the plan says.                                                                                                                       |
| **Plan mode** | Nothing. The plan prints the exact commands and calls, and `--yes` refuses it with the gate `plan-mode`, so you carry it out by hand.     |
| **File-only** | What the plan says, but only in files on the machine that runs Marquee. Getting those files to where they are used is a command of yours. |

In `marquee promote`, `marquee rollback` and `marquee release`, a plan that holds a plan-mode step is refused whole,
before any step runs, and the refusal names what Marquee only plans, as in `This plan moves database and servers,
which Marquee only plans in this version`. Without `--yes`, the same plan prints as usual.

## At a glance

| Adapter                    | Where you choose it                          | State     | Guide                                                               |
| -------------------------- | -------------------------------------------- | --------- | ------------------------------------------------------------------- |
| The GitHub record          | `--record github`, the default               | Live      | [Read what runs where](/guides/read-what-runs/)                     |
| A file record              | `--record file:<path>`                       | File-only | [Read what runs where](/guides/read-what-runs/)                     |
| `npm` unit                 | `units.<name>.kind`                          | Live      | [Release a library](/guides/release-a-library/)                     |
| `pages` unit               | `units.<name>.kind`                          | Live      | [Docs with frozen majors](/guides/docs-with-frozen-majors/)         |
| `image` unit               | `units.<name>.kind`                          | Live      | [Ship servers and a database](/guides/ship-servers-and-a-database/) |
| `electron` and `tauri`     | `units.<name>.kind`                          | Live      | [Ship a desktop app](/guides/ship-a-desktop-app/)                   |
| `migrations` unit          | `units.<name>.kind`                          | Live      | [Ship servers and a database](/guides/ship-servers-and-a-database/) |
| `store` unit               | `units.<name>.kind`                          | Live      | [Migrations](/concepts/migrations/)                                 |
| `files` unit               | `units.<name>.kind`                          | Live      | None yet                                                            |
| Cloud Run                  | `targets.<name>.adapter: cloud-run`          | Plan mode | [Ship servers and a database](/guides/ship-servers-and-a-database/) |
| Postgres                   | `targets.<name>.adapter: postgres`           | Plan mode | [Ship servers and a database](/guides/ship-servers-and-a-database/) |
| Fly previews               | `targets.<name>.adapter: fly`                | Live      | [Preview each pull request](/guides/preview-each-pull-request/)     |
| The Electron feed          | `targets.<name>.adapter: electron-feed`      | File-only | [Ship a desktop app](/guides/ship-a-desktop-app/)                   |
| The Tauri feed             | `targets.<name>.adapter: tauri-feed`         | Plan mode | [Desktop channels](/concepts/desktop-channels/)                     |
| GitHub environment custody | `custody.<name>.adapter: github-environment` | Live      | [Sign without one machine](/guides/sign-without-one-machine/)       |
| Secret Manager custody     | `custody.<name>.adapter: secret-manager`     | Plan mode | [Sign without one machine](/guides/sign-without-one-machine/)       |
| Environment custody        | `custody.<name>.adapter: env`                | Live      | [Sign without one machine](/guides/sign-without-one-machine/)       |
| npm trusted publishing     | `npm-auth: trusted` in `marquee-release.yml` | Live      | [Release a library](/guides/release-a-library/)                     |
| An npm token               | `npm-auth: token` in `marquee-release.yml`   | Live      | [Release a library](/guides/release-a-library/)                     |

The keys each unit and target takes are in the [config file reference](/reference/config/).

## The record

The record is where Marquee reads and writes what runs where: tags, GitHub Releases with their files, and
Deployments. `--record`, or the `MARQUEE_RECORD` environment variable, chooses it for every command but
`marquee init`. See [The record](/concepts/the-record/) for what it holds.

### GitHub

Marquee reads and writes the repository's Releases, Deployments and their statuses, pull requests, comments and check
runs through the GitHub CLI: `gh api`, and `gh release create`, `edit` and `download`.

- **State:** live.
- **Needs:** `gh`, signed in with access to the repository (`gh auth login` on a machine, `GH_TOKEN` in Actions, which
  the reusable workflows set to the workflow's token). The repository comes from `repository` in `marquee.yaml`, then
  `GITHUB_REPOSITORY`, then the `origin` remote.
- **Guide:** [Read what runs where](/guides/read-what-runs/).

### A file

`--record file:<path>` keeps the same Releases and Deployments in one JSON file, checked against
`schema/v1/record.schema.json`. A Release's files are copied beside it, into `<path>.assets/<tag>/`. Start one empty:

```sh title="Terminal"
echo '{ "v": 1, "releases": [], "deployments": [] }' > record.json
pnpm exec marquee status --record file:record.json
```

- **State:** file-only. The record never reaches GitHub, but `marquee release --yes` still pushes its tag to `origin`
  when the clone has one, so a test or a proof pairs a file record with a local bare repository as `origin`.
- **Needs:** the file, which must exist before Marquee reads it.
- **Guide:** [Read what runs where](/guides/read-what-runs/#from-a-file).

## Units

A unit is what a release builds once, at its tag, with `marquee release`. A unit whose `paths` didn't change since the
release before is kept from that release, not built again.

### `npm`

`marquee release` packs the package at the tag, with `pnpm -C <dir> pack` when the project uses pnpm and
`npm pack <dir>` otherwise, and attaches the tarball to the Release. When the `NPM_PUBLISH` environment variable is
`true` and the project has no `rings`, it publishes that tarball with
`npm publish <tarball> --tag <dist-tag> --access public`: the dist-tag is `latest` from `main`, and the line's own
name from a line, such as `release-1.x`. A run that finds the Release already made downloads the tarball from it,
and checks it against `SHA256SUMS` before publishing. `marquee rollback` points the dist-tag back with
`npm dist-tag add`, under the same switch, in a project without rings.

- **State:** live. In a project without rings, `marquee release` publishes. In a project with rings,
  `marquee promote` into the last ring downloads the tarball from the release's GitHub Release, checks it against
  `SHA256SUMS`, and publishes it, with the same credentials. It skips a version npm already holds, and refuses up
  front a job with no credentials or a private package. Moving a dist-tag back needs a token: trusted publishing covers
  only publishing.
- **Needs:** the package's `package.json` in `dir`. To publish: `NPM_PUBLISH` set to `true`, no `"private": true`,
  and one of the two [npm auth adapters](#npm-auth).
- **Guide:** [Release a library](/guides/release-a-library/).

### `pages`

`marquee release` runs `build` with `DOCS_SITE` set to `https://` and the `domain` (or empty) and `DOCS_BASE` empty,
then attaches `out` as `docs-site.tar.gz`. While `frozen` is on, the default, it builds again with
`DOCS_BASE=/v<major>` and attaches `docs-site-v<major>.tar.gz`. `marquee docs --yes` builds nothing: it downloads
those files from the Releases and puts the site together in a folder, production's release at `/` and each older
major's last release at `/v<major>/`. With `DOCS_PAGES` set to `true`, it also sets the Pages domain:
`PUT repos/<repository>/pages`.

- **State:** live. Deploying the folder to GitHub Pages is the job of
  [`marquee-docs.yml`](/reference/workflows/#docs-marquee-docsyml). The Pages step `marquee promote` lists at the last
  ring is skipped, and says to call that workflow with the release's tag.
- **Needs:** `build` and `out`; the repository variable `DOCS_PAGES` set to `true` to deploy.
- **Guide:** [Docs with frozen majors](/guides/docs-with-frozen-majors/).

### `image`

`marquee release` runs `build` once, at the tag, with `{tag}` and `{version}` filled in. The command builds and
pushes the image, then prints `{"image": "<name>", "digest": "sha256:<hex>"}` on stdout, as the whole of stdout or
as its last line. The manifest records the image by name and digest, and every ring deploys that same digest.

- **State:** live. Deploying the image is the job of the [Cloud Run](#cloud-run) target, in plan mode.
- **Needs:** a `build` command, and whatever registry login it uses.
- **Guide:** [Ship servers and a database](/guides/ship-servers-and-a-database/).

### `electron` and `tauri`

`marquee build <unit> --identity <identity> --target <target> --yes` builds one identity for one target with
`build`, signs it with `sign.run` when the unit has `sign`, and keeps the files in
`.marquee/parts/<unit>/<identity>/<target>/`, stamped with the commit it built. `marquee release` takes those parts,
refuses parts built at another commit, builds any identity and target that has none, and attaches every file to the
Release as `<unit>-<identity>-<target>-<file>`.

- **State:** live, for both kinds. What moves the app to users is its feed: the
  [Electron feed](#the-electron-feed) is file-only, the [Tauri feed](#the-tauri-feed) plan mode.
- **Needs:** `identities`, `targets`, `build` and `out`; a runner of each target's OS and architecture; `sign` and a
  [custody](#custody) to sign. Two targets that would share a channel file, such as `macos-arm64` and `macos-x64`,
  are refused: build one of them, or one app for both. The Electron feed reads electron-builder's `latest*.yml` from
  the built files.
- **Guides:** [Ship a desktop app](/guides/ship-a-desktop-app/) and
  [Sign without one machine](/guides/sign-without-one-machine/).

### `migrations`

`marquee release` runs `order-check`, then `previous-check` with `{previous}` and `{head}` filled in when there is a
release before. It reads every migration by name, with its checksum and its kind, from the `.sql` files in `dir` or
from the `manifest` JSON, and writes them into the release's manifest. A new migration whose kind it can't tell is
refused until `kinds` or a `-- marquee:` header declares it. `marquee promote` and `marquee rollback` check kinds and
`needs` against the releases that run.

- **State:** live. Applying migrations is the job of the [Postgres](#postgres) target, in plan mode.
- **Needs:** exactly one of `dir` and `manifest`.
- **Guides:** [Migrations](/concepts/migrations/) and
  [Ship servers and a database](/guides/ship-servers-and-a-database/).

### `store`

`marquee release` attaches `sample` to the Release as `<unit>-sample<extension>`, downloads the release before's
sample, and runs `check` with `{previous}` set to that file and `{current}` to `sample`. A check that fails stops the
release. The first release that keeps a sample has nothing to open, and says so.

- **State:** live.
- **Needs:** `sample` and `check`. Fetching the release before's build is the check command's job.
- **Guide:** [A desktop app's local store](/concepts/migrations/#a-desktop-apps-local-store).

### `files`

`marquee release` runs `build`, when the unit has one, then attaches `out` to the Release: a folder as
`<unit>.tar.gz`, a file as it is.

- **State:** live.
- **Needs:** `out`.
- **Guide:** none yet.

## Servers

A target named by a ring's `servers` runs that ring's servers.

### Cloud Run

`marquee promote` plans, from the image digests in the release's manifest: `gcloud run services describe` for each
service, so the ring can be rolled back to what it serves now; `gcloud run deploy` of each service with
`--no-traffic`, its revision named after the release and the ring's input, each service but the worker tagged as
the candidate; the `smoke` command at `https://<candidate>---<url>/`; the `jobs` command; the candidate tag removed;
then `gcloud run services update-traffic` with all traffic on the new revisions, the worker first. A revision an
earlier promotion deployed is kept, not deployed again. `marquee rollback` plans each service's traffic back to the
revisions the release before recorded.

- **State:** plan mode.
- **Needs:** `project`, `region`, and `services`, which maps each `image` unit to the service it runs as; `worker`,
  `candidate`, `smoke`, `jobs` and `url` as the ring needs them. A revision name must start with a letter and hold at
  most 63 characters.
- **Guide:** [Ship servers and a database](/guides/ship-servers-and-a-database/).

## The database

A target named by a ring's `database` holds that ring's database.

### Postgres

`marquee promote` plans the project's own `apply` command, with `{names}` filled in with quoted migration names: the
migrations that only expand, before the servers move; the ones that contract, after; then the ring's own environment
migrations, the `.sql` files in `environment` at the release's tag that the ring's Deployment doesn't record as
applied. `marquee rollback` leaves the database as it is.

- **State:** plan mode.
- **Needs:** `apply`, and `environment` for environment migrations; a `migrations` unit.
- **Guide:** [Ship servers and a database](/guides/ship-servers-and-a-database/).

## Previews

A target named by a ring's `previews` runs each pull request's preview.

### Fly

`marquee preview <n>` plans pull request `<n>`'s preview: `fly apps create` of the app the target names for `<n>`
when the organization doesn't hold it, `fly secrets import --stage` of the custody's `secrets` on stdin,
`fly deploy --remote-only --ha=false` from this checkout with `fly.toml`, the `smoke` command at
`https://<app>.fly.dev/`, then a Deployment of the commit in `<ring>/<app>`, task `marquee:preview`, whose status
gives the address. The Deployment of an earlier commit is marked inactive before the deploy, so a deploy or smoke
that fails leaves none live. `marquee preview <n> --down` plans `fly apps destroy` and marks the Deployment inactive.
With `answers`, it also keeps the answers relay, the app `answers` names, at Marquee's own version, and gives each
preview `MARQUEE_ANSWERS`, the address of the bar its pages load. With `folder` in place of `config`, it writes
`.marquee/site/<app>/`, the folder with a Dockerfile, a `fly.toml` and Marquee's static server, and deploys that, so
the preview serves the folder's files with the answers bar in each page.

- **State:** live once `FLY_API_TOKEN` is set. Without it, Marquee plans the app as new, and `--yes` refuses with the
  gate `fly` before anything runs. With it, the plan asks Fly which apps the organization holds, and a token Fly turns
  away is refused there. Marquee's tests run every step against a fake Fly.
- **Needs:** `fly` on the `PATH`, the name flyctl's installer also gives it, which
  [`marquee-preview.yml`](/reference/workflows/#preview-marquee-previewyml) installs; `org` and `app`, with `{number}`
  in it; `FLY_API_TOKEN`, an org token for `org`; `custody` when the target names `secrets`, none of them a token
  Marquee withholds, such as `GH_TOKEN` or `FLY_API_TOKEN`; `MARQUEE_ANSWERS_TOKEN` and `repository` when it names
  `answers`. One ring at most has `previews`, and the job doesn't run in a ring's own GitHub environment.
- **Guide:** [Preview each pull request](/guides/preview-each-pull-request/).

## Update feeds

A target named by a ring's `desktop.feed` holds the channels a desktop app updates from.

### The Electron feed

`marquee promote` downloads the ring's identity of the app from the Release, copies the installers that
electron-builder's `latest*.yml` names into the feed, and writes each of the ring's channel files from it, with
`stagingPercentage` when `--rollout` is given. It then writes `range.json` beside them. `marquee rollback` pauses each
channel that offers the release, with `stagingPercentage: 0`.

- **State:** file-only. The feed is a folder, `path`, relative to `marquee.yaml`. Serving it, or syncing it with a
  bucket, is yours: [`marquee-promote.yml`](/reference/workflows/#promote-marquee-promoteyml) and
  [`marquee-rollback.yml`](/reference/workflows/#rollback-marquee-rollbackyml) run your `feed-pull` command before
  Marquee moves it and your `feed-push` command after.
- **Needs:** `store: dir`, the only store this adapter takes, and `path`.
- **Guides:** [Ship a desktop app](/guides/ship-a-desktop-app/) and
  [Desktop channels](/concepts/desktop-channels/).

### The Tauri feed

`marquee promote` plans one `latest.json` per channel, in `<path>/<channel>/`, with each target's platform
(`darwin-aarch64`, `darwin-x86_64`, `linux-x86_64`, `linux-aarch64`, `windows-x86_64` or `windows-aarch64`) moved to
the release and signed with the updater key. `marquee rollback` plans a pause per channel.

- **State:** plan mode: `--yes` refuses a promotion or a rollback that moves it.
- **Needs:** `store`, `dir` or `bucket`, and `path`.
- **Guide:** [Desktop channels](/concepts/desktop-channels/).

## Custody

A custody holds the secrets a desktop unit's `sign.run` needs. Marquee reads their names from `sign.needs`, hands the
signing command only those secrets, and prints no value. Each secret comes from `MARQUEE_SECRETS`, a JSON object of
the job's secrets that `marquee-desktop.yml` sets, or else from the environment variable of the same name. With
`github-environment` and `env`, a target whose signing needs a secret the job doesn't hold is refused before anything
runs.

### `github-environment`

The secrets of a GitHub environment.

- **State:** live.
- **Needs:** `environment`. In Actions, the job runs in that environment and says so in `MARQUEE_ENVIRONMENT`, which
  `marquee-desktop.yml` sets from its `environment` input; a job that names another environment, or none, is refused.
- **Guide:** [Sign without one machine](/guides/sign-without-one-machine/).

### `secret-manager`

Google Secret Manager, read with the job's own identity. The signing step's plan says which secrets it would read,
and from which project.

- **State:** plan mode. `marquee release --yes` refuses a plan that signs with it; `marquee build --yes` builds,
  then stops at the signing step.
- **Needs:** `project`.
- **Guide:** [Sign without one machine](/guides/sign-without-one-machine/).

### `env`

The environment variables of whatever runs Marquee, with no environment checked: for a maintainer's own machine, or
a proof with a throwaway key.

- **State:** live.
- **Needs:** nothing more.
- **Guide:** [Sign without one machine](/guides/sign-without-one-machine/).

## npm auth

How `marquee release` proves who it is to npm when it publishes. `marquee-release.yml` takes it as its `npm-auth`
input. With neither, a release with `NPM_PUBLISH` on is refused before anything is published.

### `trusted`

npm's trusted publishing: the release job proves who it is with its own GitHub identity, so no npm token is stored
anywhere, and npm adds provenance when the repository is public. It is the default.

- **State:** live.
- **Needs:** `id-token: write` on the release job, and npm 11.5.1 or later: `marquee-release.yml` installs npm
  11.21.3 when `NPM_PUBLISH` is `true`. On npmjs.com, the package names the repository and the workflow as its
  trusted publisher.
- **Guide:** [Publish to npm with no stored token](/guides/release-a-library/#publish-to-npm-with-no-stored-token).

### `token`

A token in `NODE_AUTH_TOKEN`. When that variable is set, Marquee takes it as the way to publish, and checks nothing
else. With `npm-auth: token`, `marquee-release.yml` points npm at `https://registry.npmjs.org` and sets
`NODE_AUTH_TOKEN` from the `NPM_TOKEN` secret.

- **State:** live.
- **Needs:** the `NPM_TOKEN` secret, passed to the workflow.
- **Guide:** [Release a library](/guides/release-a-library/#publish-to-npm-with-no-stored-token).
