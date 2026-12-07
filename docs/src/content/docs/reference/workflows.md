---
title: Reusable workflows
description: Every reusable workflow in Marquee's .github/workflows/marquee-*.yml, with what it runs, when to call it, its inputs, secrets and outputs, the permissions its caller grants, and a caller for each.
type: reference
---

Marquee ships nine reusable workflows. Each is a `workflow_call` that checks out your repository with every tag
(`fetch-depth: 0`), sets up pnpm and Node, and runs Marquee in your checkout with the command its `marquee` input
names, so the version that runs is the one your lockfile pins.

| Workflow                                                | Runs                                                   | Call it                                          |
| ------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------ |
| [`marquee-checks.yml`](#checks-marquee-checksyml)       | `marquee check --at pr`                                | On each pull request, and each push to a line    |
| [`marquee-report.yml`](#report-marquee-reportyml)       | `marquee report --yes`                                 | On each pull request                             |
| [`marquee-release.yml`](#release-marquee-releaseyml)    | `marquee version --yes`, then `marquee release --yes`  | On each push to `main` and to each release line  |
| [`marquee-docs.yml`](#docs-marquee-docsyml)             | `marquee docs --yes`, then the GitHub Pages deploy     | After a release is published from `main`         |
| [`marquee-hotfix.yml`](#hotfix-marquee-hotfixyml)       | `marquee hotfix --pr` or `marquee hotfix --forward`    | When a labelled fix merges, and on a line's push |
| [`marquee-desktop.yml`](#desktop-marquee-desktopyml)    | `marquee build` on a runner per target, then `release` | After the release workflow, for a desktop app    |
| [`marquee-promote.yml`](#promote-marquee-promoteyml)    | `marquee promote <release> <ring> --yes`               | By hand, to move a release into a ring           |
| [`marquee-rollback.yml`](#rollback-marquee-rollbackyml) | `marquee rollback <ring> --yes`                        | By hand, to take a ring back                     |
| [`marquee-preview.yml`](#preview-marquee-previewyml)    | `marquee preview <n> --yes`, or `--down --yes`         | On each pull request, and when it closes         |

## Calling one

A caller is a job with `uses:`. Pin it to a commit of Marquee, with its version in a comment, as each caller below
does with `@<sha> # v0.9.1`. Give the job the permissions the workflow lists: a called workflow's jobs never get more
than the calling job grants. Marquee's own callers, `gates.yml`, `release.yml`, `docs.yml`, `hotfix.yml`,
`fixture.yml`, `fixture-preview.yml` and `fixture-preview-down.yml` in its `.github/workflows/`, call these same
workflows by path.

### Inputs every workflow takes

| Input          | Type   | Default             | What it does                                                                                                                                                                                                                                |
| -------------- | ------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `marquee`      | string | `pnpm exec marquee` | The command that runs Marquee in your checkout. The default needs `@kurvball/marquee` among your dev dependencies. Marquee's own callers pass `node src/cli.ts`, so each of its releases runs the source it releases.                       |
| `node-version` | string | `'24'`              | The Node version it runs on.                                                                                                                                                                                                                |
| `runs-on`      | string | `ubuntu-latest`     | The runner its jobs run on: a label, or a JSON list of labels or a runner group, such as `'["self-hosted", "linux"]'`. Every workflow but `marquee-desktop.yml` takes it, which builds each target on the runner its `targets` input names. |

The checks, release, docs and hotfix workflows install with `pnpm install --frozen-lockfile`. The others take that
command as their `install` input.

### Where the jobs run

`runs-on` is new in 1.2.0. A value that starts with `[` or `{` is read as JSON, so it can name several labels or a
runner group, and anything else as one label. Without it, or with an empty one, the jobs run on `ubuntu-latest`, as
they always have. Run the checks, the report, the previews, the docs and a release that doesn't publish through npm's trusted
publishing on a self-hosted Linux runner of a private repository. Keep on GitHub's hosted runners, which are thrown
away after each job, every `marquee-desktop.yml` target, which builds and signs with the custody's secrets, and a
release with `npm-auth: trusted`: npm's trusted publishing and provenance work only there, and `marquee release` and
`marquee promote` refuse trusted publishing on a self-hosted runner before anything is done.
[Run the jobs on your own runners](/guides/run-on-your-own-runners/) says why, and what the runner needs.

```yaml title=".github/workflows/gates.yml"
jobs:
  gates:
    permissions: { contents: read }
    uses: kurvball/marquee/.github/workflows/marquee-checks.yml@<sha> # v1.2.0
    with:
      runs-on: '["self-hosted", "linux"]'
```

## Checks: `marquee-checks.yml`

Runs `marquee check --at pr --base origin/<base>`: the built-in gates (`names` when `names.reserved` lists a hash,
`changeset` when `.changeset/` exists, `forbid` when `forbid` lists a path) and every gate whose `at` lists `pr`. On a
pull request, the base is its base branch, and the `names` gate reads the event: the title, the body, the branch name
and every commit. On a push, the base is the branch pushed, and `names` reads the pushed commits. Its job is named
`Gates at the pull request`, and fails when a gate fails.

Call it on every pull request, and on every push to `main` and to each release line. Listen for `edited` too, so a
new title or body is checked again.

- **Inputs:** only the three [every workflow takes](#inputs-every-workflow-takes).
- **Secrets:** none. **Outputs:** none.
- **Permissions:** `contents: read`.

```yaml title=".github/workflows/gates.yml"
on:
  pull_request:
    types: [opened, edited, synchronize, reopened]
  push:
    branches: [main, 'release/*']
jobs:
  gates:
    permissions: { contents: read }
    uses: kurvball/marquee/.github/workflows/marquee-checks.yml@<sha> # v0.9.1
```

## Report: `marquee-report.yml`

Runs `marquee report --pr <number> --sha <head> --base origin/<base> --name <name> --yes`: the gates at `pr`, composed
into one comment on the pull request, updated in place, and one check run. It skips a pull request from a fork, whose
token can't write. The job passes whenever it wrote the report: the check run carries the verdict. See
[The family report](/guides/the-family-report/).

Call it on every pull request.

| Input     | Type   | Default                          | What it does                                                                      |
| --------- | ------ | -------------------------------- | --------------------------------------------------------------------------------- |
| `install` | string | `pnpm install --frozen-lockfile` | The command that installs your dependencies, the tools your gates run among them. |
| `name`    | string | `Marquee`                        | The check run's name, which a branch rule can require.                            |

- **Secrets:** none. **Outputs:** none.
- **Permissions:** `contents: read`, `pull-requests: write`, `checks: write`.

```yaml title=".github/workflows/report.yml"
on:
  pull_request:
jobs:
  report:
    permissions: { contents: read, pull-requests: write, checks: write }
    uses: kurvball/marquee/.github/workflows/marquee-report.yml@<sha> # v0.9.1
```

## Release: `marquee-release.yml`

Runs Changesets' action with `marquee version --yes` as its version script and, while `release` is true,
`marquee release --yes` as its publish script. On a push with changesets waiting, it opens or updates the pull request
`Version Packages (<branch>)`, and merging that pull request runs `marquee release --yes`. The action's own tags and
GitHub Releases are off: `marquee release` makes both. When it opened or updated the pull request, it starts each
workflow `checks` names on `changeset-release/<branch>`, since a pull request a workflow opens starts no workflow by
itself.

With the repository variable `NPM_PUBLISH` set to `true`, `marquee release` publishes an `npm` unit, in a project
without rings. For that, `npm-auth: trusted` installs npm 11.21.3, recent enough for trusted publishing, and
`npm-auth: token` points npm at `https://registry.npmjs.org` and sets `NODE_AUTH_TOKEN` from `NPM_TOKEN`. See
[npm auth](/reference/adapters/#npm-auth).

Call it on every push to `main` and to each release line. The repository needs **Allow GitHub Actions to create and
approve pull requests** on, for the Version Packages pull request.

| Input      | Type    | Default   | What it does                                                                                                                                  |
| ---------- | ------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `checks`   | string  | `ci.yml`  | Your workflows to start on the Version Packages pull request, separated by spaces. Each must take `workflow_dispatch`.                        |
| `release`  | boolean | `true`    | Whether to release what the Version Packages pull request merged; `false` when another workflow, such as `marquee-desktop.yml`, releases it.  |
| `npm-auth` | string  | `trusted` | How npm publishing proves who it is: `trusted`, npm's trusted publishing through the workflow's identity, or `token`, the `NPM_TOKEN` secret. |

| Secret      | Required | What it does                                                                               |
| ----------- | -------- | ------------------------------------------------------------------------------------------ |
| `NPM_TOKEN` | No       | An npm token, read only with `npm-auth: token` while the `NPM_PUBLISH` variable is `true`. |

| Output      | What it holds                                               |
| ----------- | ----------------------------------------------------------- |
| `published` | Whether this run made a release.                            |
| `version`   | The version the released commit holds, from `package.json`. |

- **Permissions:** `contents: write`, `pull-requests: write`, `actions: write`, `deployments: write`,
  `id-token: write`.

```yaml title=".github/workflows/release.yml"
on:
  push:
    branches: [main, 'release/*']
jobs:
  release:
    permissions:
      contents: write
      pull-requests: write
      actions: write
      deployments: write
      id-token: write
    uses: kurvball/marquee/.github/workflows/marquee-release.yml@<sha> # v0.9.1
    with:
      checks: ci.yml gates.yml
```

To publish with a token, add `npm-auth: token` under `with`, and give the job `secrets: inherit`, or
`NPM_TOKEN: ${{ secrets.NPM_TOKEN }}` under `secrets`.

## Docs: `marquee-docs.yml`

Runs `marquee docs --out _site --yes`, which puts the site together from Release assets and, with the repository
variable `DOCS_PAGES` set to `true`, sets the Pages domain. It uploads `_site` as the Pages artifact, then a second
job deploys it in the `github-pages` environment, in the concurrency group `pages`. See
[Docs with frozen majors](/guides/docs-with-frozen-majors/).

Call it after the release workflow published a release from `main`, and by hand to deploy again.

- **Inputs:** only the three [every workflow takes](#inputs-every-workflow-takes).
- **Secrets:** none. **Outputs:** none.
- **Permissions:** `contents: read`, `pages: write`, `id-token: write`.

```yaml title=".github/workflows/release.yml"
on:
  push:
    branches: [main, 'release/*']
jobs:
  release:
    permissions:
      contents: write
      pull-requests: write
      actions: write
      deployments: write
      id-token: write
    uses: kurvball/marquee/.github/workflows/marquee-release.yml@<sha> # v0.9.1
  docs:
    needs: release
    if: needs.release.outputs.published == 'true' && github.ref_name == github.event.repository.default_branch && vars.DOCS_PAGES == 'true'
    permissions: { contents: read, pages: write, id-token: write }
    uses: kurvball/marquee/.github/workflows/marquee-docs.yml@<sha> # v0.9.1
```

## Hotfix: `marquee-hotfix.yml`

On a pull request into the default branch that merged with the `label`, whether it was closed with the label or
labelled after it merged, it runs `marquee hotfix --pr <number> --yes`: it cuts the line from production's tag, picks
the fix onto it, and opens the pull request into the line. On a push, it runs `marquee hotfix --forward --yes`, which
opens the pull request that brings a line's fixes to `main`. When either had work to do, it starts each workflow
`checks` names on the branch it pushed. See [The hotfix lane](/guides/the-hotfix-lane/).

Call it when a pull request closes or is labelled, and on every push to a release line. It opens pull requests with
the workflow's token, as the release workflow does, so the repository needs the same setting on.

| Input    | Type   | Default  | What it does                                                                                                   |
| -------- | ------ | -------- | -------------------------------------------------------------------------------------------------------------- |
| `label`  | string | `hotfix` | The label that sends a merged pull request into `main` on to the release line.                                 |
| `checks` | string | `ci.yml` | Your workflows to start on the pull request it opens, separated by spaces. Each must take `workflow_dispatch`. |

- **Secrets:** none. **Outputs:** none.
- **Permissions:** `contents: write`, `pull-requests: write`, `actions: write`.

```yaml title=".github/workflows/hotfix.yml"
on:
  pull_request:
    types: [closed, labeled]
  push:
    branches: ['release/*']
jobs:
  hotfix:
    permissions: { contents: write, pull-requests: write, actions: write }
    uses: kurvball/marquee/.github/workflows/marquee-hotfix.yml@<sha> # v0.9.1
    with:
      checks: ci.yml gates.yml
```

## Desktop: `marquee-desktop.yml`

Builds a desktop unit once per target, each on a runner of its own, and seals one release from them, in three jobs:

1. **Plan:** `marquee release --json`. It fails when the plan is refused for any reason but `custody`, since this job
   holds no secrets, and stops the run when there is nothing to release.
2. **Build:** one job per entry of `targets`, on its `runs-on`, in the `environment`:
   `marquee build <unit> --identity <identity> --target <target> --yes`, with `MARQUEE_ENVIRONMENT` set to the
   environment and the job's secrets passed as `MARQUEE_SECRETS`. It uploads `.marquee/parts` as an artifact kept
   one day.
3. **Seal:** downloads every target's parts, runs `marquee release --yes`, runs `after`, and uploads `manifest.json`,
   `SHA256SUMS` and `notes.md` as the artifact `marquee-release`.

Call it after `marquee-release.yml` with `release: false`, which keeps opening the Version Packages pull request. See
[Ship a desktop app](/guides/ship-a-desktop-app/).

| Input               | Type   | Default                          | What it does                                                                                                                                                                                                              |
| ------------------- | ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unit`              | string | Required                         | The desktop unit to build, from `marquee.yaml`.                                                                                                                                                                           |
| `identity`          | string | `prod`                           | The identity to build.                                                                                                                                                                                                    |
| `targets`           | string | Required                         | The targets as a JSON list, one runner each: `[{ "target": "linux-x64", "runs-on": "ubuntu-24.04" }, …]`.                                                                                                                 |
| `environment`       | string | `release`                        | The GitHub environment whose secrets sign the builds, which `marquee.yaml`'s custody names.                                                                                                                               |
| `install`           | string | `pnpm install --frozen-lockfile` | The command that installs your dependencies.                                                                                                                                                                              |
| `prepare`           | string | `''`                             | A command run after the install, from the checkout's root, before Marquee runs.                                                                                                                                           |
| `working-directory` | string | `.`                              | The folder that holds `marquee.yaml`.                                                                                                                                                                                     |
| `record`            | string | `''`                             | Marquee's `--record`, such as `file:record.json` for a proof; empty for the repository's GitHub record.                                                                                                                   |
| `after`             | string | `''`                             | A command the seal job runs after the release, from the working directory, for a proof only. It runs outside the feed's concurrency group and gets no GitHub token, so a real promotion belongs in `marquee-promote.yml`. |

- **Secrets:** none declared. Pass `secrets: inherit`, as [Ship a desktop app](/guides/ship-a-desktop-app/) does:
  the build jobs hand their secrets to Marquee as `MARQUEE_SECRETS`.
- **Outputs:** none.
- **Permissions:** `contents: write`, `deployments: write`.

```yaml title=".github/workflows/release.yml"
on:
  push:
    branches: [main, 'release/*']
jobs:
  version:
    permissions:
      contents: write
      pull-requests: write
      actions: write
      deployments: write
      id-token: write
    uses: kurvball/marquee/.github/workflows/marquee-release.yml@<sha> # v0.9.1
    with:
      release: false
  desktop:
    needs: version
    permissions: { contents: write, deployments: write }
    uses: kurvball/marquee/.github/workflows/marquee-desktop.yml@<sha> # v0.9.1
    secrets: inherit
    with:
      unit: app
      targets: >-
        [{ "target": "linux-x64", "runs-on": "ubuntu-24.04" },
         { "target": "macos-arm64", "runs-on": "macos-15" }]
```

## Promote: `marquee-promote.yml`

Runs `feed-pull`, then `marquee promote <release> <ring> --yes`, with `--rollout` when `rollout` is given, then
`feed-push`. The job runs in `environment`, and sets `MARQUEE_ENVIRONMENT` to it. Marquee checks the ring's
`approvers` against who started the run. It passes the `NPM_PUBLISH` variable and the `NPM_TOKEN` secret, so the
last ring publishes an `npm` unit with that token; a project that publishes with trusted publishing instead runs
`marquee promote` into its last ring in its own job, which grants `id-token: write`. It passes no `DOCS_PAGES`: call
`marquee-docs.yml` for the docs. Promotions and rollbacks share the concurrency group `marquee-feed-<repository>`, and
never cancel one in progress.

Call it by hand, from a `workflow_dispatch` that asks for the release and the ring.

| Input         | Type   | Default                          | What it does                                                                                                   |
| ------------- | ------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `release`     | string | Required                         | The release to move, by its tag.                                                                               |
| `ring`        | string | Required                         | The ring to move it into.                                                                                      |
| `rollout`     | string | `''`                             | The share of installs, from 1 to 100, a desktop channel offers it to; empty for all.                           |
| `environment` | string | `''`                             | The GitHub environment the job runs in, whose secrets the ring's custody names; empty for none.                |
| `install`     | string | `pnpm install --frozen-lockfile` | The command that installs your dependencies.                                                                   |
| `feed-pull`   | string | `''`                             | A command that brings the published update feed into the folder `marquee.yaml` names, before Marquee moves it. |
| `feed-push`   | string | `''`                             | A command that publishes that folder again, after Marquee moved it.                                            |

- **Secrets:** `NPM_TOKEN`, optional, read while `NPM_PUBLISH` is `true`. **Outputs:** none.
- **Permissions:** `contents: write`, `deployments: write`.

```yaml title=".github/workflows/promote.yml"
on:
  workflow_dispatch:
    inputs:
      release:
        description: The release to move, by its tag
        required: true
      ring:
        description: The ring to move it into
        required: true
      rollout:
        description: The share of installs a desktop channel offers it to, from 1 to 100
        default: ''
jobs:
  promote:
    permissions: { contents: write, deployments: write }
    uses: kurvball/marquee/.github/workflows/marquee-promote.yml@<sha> # v0.9.1
    with:
      release: ${{ inputs.release }}
      ring: ${{ inputs.ring }}
      rollout: ${{ inputs.rollout }}
      feed-pull: pnpm feed:pull
      feed-push: pnpm feed:push
```

## Rollback: `marquee-rollback.yml`

Runs `feed-pull`, then `marquee rollback <ring> --yes`, then `feed-push`. The job runs in `environment`, and sets
`MARQUEE_ENVIRONMENT` to it. It passes the `NPM_PUBLISH` variable and the `NPM_TOKEN` secret, which moving npm's
dist-tag back needs. It shares the
concurrency group `marquee-feed-<repository>` with promotions. See [Roll back](/guides/roll-back/).

Call it by hand, from a `workflow_dispatch` that asks for the ring.

| Input         | Type   | Default                          | What it does                                                                                                   |
| ------------- | ------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `ring`        | string | Required                         | The ring to take back to the release that ran there before.                                                    |
| `environment` | string | `''`                             | The GitHub environment the job runs in, whose secrets the ring's custody names; empty for none.                |
| `install`     | string | `pnpm install --frozen-lockfile` | The command that installs your dependencies.                                                                   |
| `feed-pull`   | string | `''`                             | A command that brings the published update feed into the folder `marquee.yaml` names, before Marquee moves it. |
| `feed-push`   | string | `''`                             | A command that publishes that folder again, after Marquee moved it.                                            |

- **Secrets:** `NPM_TOKEN`, optional, read while `NPM_PUBLISH` is `true`. **Outputs:** none.
- **Permissions:** `contents: write`, `deployments: write`.

```yaml title=".github/workflows/rollback.yml"
on:
  workflow_dispatch:
    inputs:
      ring:
        description: The ring to take back
        required: true
jobs:
  rollback:
    permissions: { contents: write, deployments: write }
    uses: kurvball/marquee/.github/workflows/marquee-rollback.yml@<sha> # v0.9.1
    with:
      ring: ${{ inputs.ring }}
```

## Preview: `marquee-preview.yml`

Installs `flyctl` and links `fly` to it, then runs `marquee preview <number> --yes` on each push to a pull request,
and `marquee preview <number> --down --yes` when it closes, merged or not. It checks out the pull request's head, runs
in `environment`, and sets `MARQUEE_ENVIRONMENT` to it and `MARQUEE_SECRETS` to the job's secrets, so the preview
target's custody can give the app its secrets. Runs for one pull request share the concurrency group
`marquee-preview-<repository>-<number>`, so a take-down waits for the preview that is going up. It skips a pull
request from a fork or from Dependabot, which runs with no secrets. See
[Preview each pull request](/guides/preview-each-pull-request/).

Call it on `pull_request` with the types `opened`, `synchronize`, `reopened` and `closed`.

| Input               | Type   | Default                          | What it does                                                                                                                                                                                                                                                        |
| ------------------- | ------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `environment`       | string | `''`                             | The GitHub environment the job runs in, whose secrets the preview target's custody names; empty for none.                                                                                                                                                           |
| `install`           | string | `pnpm install --frozen-lockfile` | The command that installs your dependencies.                                                                                                                                                                                                                        |
| `prepare`           | string | `''`                             | A command run after the install, from the checkout's root, before Marquee runs, such as one that puts a folder the preview serves in place. It doesn't run when the pull request closes.                                                                            |
| `artifact`          | string | `''`                             | An artifact of this workflow run to download before Marquee runs, such as Rehearse's `rehearse-stage`; empty for none. It isn't downloaded when the pull request closes, and a run without it goes on: `marquee preview` skips the target whose folder isn't there. |
| `artifact-path`     | string | `stage`                          | The folder the artifact goes into, relative to `working-directory`: the `folder` of the target that serves it.                                                                                                                                                      |
| `working-directory` | string | `.`                              | The folder that holds `marquee.yaml`.                                                                                                                                                                                                                               |
| `flyctl-version`    | string | `latest`                         | The `flyctl` version to install.                                                                                                                                                                                                                                    |

- **Secrets:** `FLY_API_TOKEN`, an org token for the organization the `fly` target names. Without it, the job is
  refused before anything runs. `MARQUEE_ANSWERS_TOKEN`, when the target names an `answers` app: a fine-grained token
  on the repository with Pull requests: read and write, and Deployments: read. **Outputs:** none.
- **Permissions:** `contents: read`, `deployments: write`, `pull-requests: read`.

```yaml title=".github/workflows/preview.yml"
on:
  pull_request:
    types: [opened, synchronize, reopened, closed]
jobs:
  preview:
    permissions: { contents: read, deployments: write, pull-requests: read }
    uses: kurvball/marquee/.github/workflows/marquee-preview.yml@<sha> # v1.1.0
    with:
      environment: previews
    secrets: inherit
```
