# Changelog

Every version of Marquee, newest first. Each section is written by the release from its changesets.

## 1.2.0

_Released 2026-12-07._

### Minor Changes

- Every reusable workflow but `marquee-desktop.yml` takes `runs-on`, the runner its jobs run on: a label, or a JSON list of labels or a runner group, such as a self-hosted Linux runner's. It stays `ubuntu-latest` when a caller passes none or an empty one. npm's trusted publishing works only on GitHub-hosted runners, so `marquee release` and `marquee promote` refuse it on a self-hosted runner before anything is done. A publish to npm now prints npm's own output, so a staged version and its provenance show in the log.

## 1.1.2

_Released 2026-12-06._

### Patch Changes

- Marquee is published on npm as `@kurvball/marquee`: install it with `pnpm add -D @kurvball/marquee`. Nothing else changes.

## 1.1.1

_Released 2026-12-06._

### Patch Changes

- `marquee-preview.yml` links `fly` to the `flyctl` that setup-flyctl installs, so a preview with `FLY_API_TOKEN` no longer stops at `spawnSync fly ENOENT`.

## 1.1.0

_Released 2026-12-06._

### Minor Changes

- `marquee preview <n>` gives each pull request its own preview on Fly, at `https://<app>.fly.dev/`, until it merges or closes. A `fly` target names the organization, each pull request's app (`acme-pr-{number}`), the `fly.toml` Fly builds from, and the secrets the app gets from a custody; the ring that previews names the target in `previews`. Each preview is recorded as a Deployment in `<ring>/<app>`, task `marquee:preview`, with its address, and `--down` destroys the app and marks the Deployment inactive. `marquee-preview.yml` runs both on a pull request's pushes and when it closes, with `FLY_API_TOKEN`, an org token; without that token Marquee plans the preview and `--yes` refuses. The plan's JSON adds `pull`, `commit` and `previews` to its facts, and the record's Deployments may carry the `url` their status gave.

- A preview can take answers: with `answers` on its `fly` target, each preview gets `MARQUEE_ANSWERS`, the address of a small script that shows a "Does it work?" button, and someone without the app says It works or It doesn't, with their name and a note. `marquee preview` keeps a relay app on Fly beside the previews, at Marquee's own version, which writes every answer into one comment of its own on the pull request, marked `<!-- marquee-answers -->`: a table for people, and a `json` block whose shape `schema/v1/answers.schema.json` documents for programs, each speaker as `{ "kind": "teammate", "name": … }`. The relay takes answers only from the previews' own pages and only while the pull request is open, at most 50 on a pull request, and escapes what people type so it stays text. It needs `MARQUEE_ANSWERS_TOKEN`, a fine-grained token with Pull requests: write and Deployments: read, which Marquee now withholds from the project's own commands; without it, `--yes` refuses.

- A `fly` target can serve a folder of plain files in place of an app, such as Rehearse's static copy of its stage: with `folder` in place of `config`, `marquee preview` copies the folder into `.marquee/site/<app>/` with a Dockerfile, a `fly.toml` and a small static server that ships in Marquee's package, and deploys it at each pull request's own address, with the answers bar in each page. It skips a folder that isn't there, so the app's preview still comes up when Rehearse wrote no copy, refuses one that holds no `index.html` or holds `.marquee/`, and copies no symbolic link or dotfile; a folder target takes no `config` and no `secrets`. `marquee-preview.yml` takes `artifact` and `artifact-path`, to download an artifact of the run, such as `rehearse-stage`, into the folder first.
- Windows desktop builds run on hosted Windows runners, unsigned when there is no Authenticode certificate: `marquee-desktop.yml`'s build job now runs every step in bash, so `build`, `sign` and Marquee's own commands are the same on Windows as elsewhere. On every target, right after the build and before anything signs it, Marquee refuses a built file whose name GitHub would change as a Release asset, such as electron-builder's default `Fixture Setup 1.0.0.exe`, since the feed would then name a file the Release doesn't hold. A feed now holds, beside each file `latest.yml` names, the files whose names extend it, such as its `.blockmap` and a signature, so electron-updater can download only the blocks that changed. The desktop guide has a Windows section, and the fixture app builds `windows-x64` with NSIS on `windows-2025`, its feed read by electron-updater's own NSIS updater.

## 1.0.2

_Released 2026-12-04._

### Patch Changes

- Marquee's contract scenarios for `status`, `release`, `plan`, `check` and `init` are marked `contract: true`, with Rehearse 1.12.0: a change to what one of those commands prints with `--json` now needs an announcement even when the same pull request edits the scenario, adds a set-aside rule, or removes it.

## 1.0.1

_Released 2026-12-04._

### Patch Changes

- `marquee init` writes Cast's gate as `cast`, by the version installed: `rolecast check --gate --since {base} --announce-from changesets` from Cast 1.5.0, which also refuses a role change no changeset's `cast:` line announces; `--gate --since {base}` from 1.3.0; `--json` before, each with a note on what a newer Cast adds.

## 1.0.0

_Released 2026-12-04._

### Major Changes

- Marquee 1.0. It keeps every command, option, config key and JSON field 0.9 has, and makes them a promise: from here on, they change only in a major release, with an upgrade guide that says how to move. See "Upgrade to 1.0" and "Versions" in the docs. The docs gain a tutorial unit on the hotfix lane, the concept "Plan first", the guide "Add a gate", the references "Adapters", "Reusable workflows" and "Versions", and the example "An app with servers"; `pnpm lint` checks the docs' voice, code block titles and link text.

### Minor Changes

- `marquee init` takes Rehearse's PR Action (`kurvball/rehearse@v1.9.0`) as the `rehearse` gate, with its `affected`, `announce-from` and `scenarios`, when `@kurvball/rehearse` 1.7.0 or later is a dependency, and says to set the Action's `comment: false` so the family report is the one comment on a pull request.

### Patch Changes

- Fixes found while writing the references for 1.0:

  - **npm at the last ring.** In a project with rings and `NPM_PUBLISH` on, `marquee promote` into the last ring downloads the tarball from the release's GitHub Release, checks it against `SHA256SUMS`, and publishes it, with the same token or trusted publishing as `marquee release`. It skips a version npm already holds, and refuses up front a job with no credentials or a private package. Before, `--yes` stopped at that step. In a project with no rings, the step says `marquee release` publishes it. `marquee-promote.yml` and `marquee-rollback.yml` pass the `NPM_PUBLISH` variable and take an optional `NPM_TOKEN` secret.
  - **Pages at the last ring** says that `marquee-docs.yml` deploys the docs, instead of stopping `--yes`.
  - **`marquee rollback`** moves npm's dist-tag back with the job's token, which it had left out, and refuses up front a job with `NPM_PUBLISH` on and no token.
  - **A Tauri feed's rollback** plans a pause for each channel that offers the release being left, and `--yes` refuses it as plan mode; before, the rollback planned nothing for the feed.
  - **A release that stopped after its tag** pushes the tag on its next run, when origin doesn't have it or can't be asked.
  - **The hotfix lane's picks** carry the picked commit's own dates, so the pick a plan shows is the one `--yes` pushes.
  - **The version step** dates only the new section, says so when the changelog has no section for the version, and looks for the changelog's introduction only above the second section.
  - The `image` unit's schema says what its build prints: `{"image", "digest"}`, as all of its output or its last line.

- The seal job of `marquee-desktop.yml` releases parts every runner already signed, with a `github-environment` custody: `marquee release` checks that the job runs in the custody's environment only when it signs something itself.

## 0.9.1

_Released 2026-12-04._

### Patch Changes

- A gate that exits with anything but 0 or 1 couldn't answer: `marquee check` shows the summary of the answer it printed, or its error's `says`, and checks nothing against the gate answer's contract, and the family report marks its row ⚠️ and counts it apart ("1 of 3 gates fail, 1 couldn't answer").

## 0.9.0

_Released 2026-12-04._

### Minor Changes

- `marquee init` writes a first `marquee.yaml` from what a repository already does: its `package.json` and its workflows. It takes over the npm package, GitHub Pages, release lines, Ashlar and Rehearse gates, reserved-name hashes, the no-baseline rule, family tarballs, the formatter after the version, upgrade guides and the files that say which version added something, and names what it leaves for you. It plans first, writes with `--yes`, and never writes over a `marquee.yaml`.

### Patch Changes

- A gate that prints its own JSON, such as `rehearse compare --json`, is no longer reported as a broken gate answer because that JSON carries `"v": 1`. Marquee reads JSON as a gate answer when the gate's command passes `--gate`, when it gives a `summary`, or when it holds no field the answer doesn't know.

## 0.8.0

_Released 2026-12-04._

### Minor Changes

- The family report: `marquee report` composes every gate's answer into one comment on the pull request, updated in place, and one check run (`Marquee` by default) whose annotations land on their lines, with previews first and details shortened within GitHub's limits. It runs the gates at `pr` or reads what `marquee check --json` printed, and needs no ring, line or release, so a project can adopt it alone. The reusable `marquee-report.yml` runs it on a pull request.

## 0.7.0

_Released 2026-12-04._

### Minor Changes

- npm publishing goes through npm's trusted publishing: in a job with its OIDC token (`id-token: write`) and no stored token, `npm publish` proves who it is with the workflow's own identity, and npm adds provenance for a public repository. `marquee release` refuses, before anything is published, a job with neither trusted publishing nor a token in `NODE_AUTH_TOKEN`, and an npm older than 11.5.1. The reusable `marquee-release.yml` asks for `id-token: write`, installs npm 11.21.3 for trusted publishing, and takes `npm-auth: token` to publish with the `NPM_TOKEN` secret instead.

## 0.6.0

_Released 2026-12-04._

### Minor Changes

- `marquee mcp` starts an MCP server on stdio for agents, by the family's MCP pattern: its tools `status` and `plan` answer with the same JSON as `--json`, with the command's schema as their output schema, change nothing, and write only the protocol on stdout. A refusal of the call is `isError`; a plan a gate refuses is a finding. The skill, `skill/marquee/SKILL.md`, ships in the package and on the docs site at `/SKILL.md`: read the status, read the plan, explain what refuses it, and leave `--yes` to a person. `marquee plan` takes `--input-commit` too.

## 0.5.0

_Released 2026-12-04._

### Minor Changes

- Servers and databases in plan mode. `image` units build and push once at the tag, and the manifest records each image by digest; a release whose paths didn't change keeps the earlier image. `marquee promote` plans a ring with `servers` (Cloud Run): the revisions serving now recorded for rollback, each service deployed with no traffic as a revision named after the release and its input, the front one tagged as a candidate, the smoke and jobs checks, the tag removed, then traffic, the worker first. A ring with a `database` (Postgres) applies expanding migrations before the servers move, contracting ones after, then its own environment migrations. A ring's `input` is recorded on each Deployment: `main`'s newest for a release from `main`, the one the ring runs with for a line's release, or `--input-commit`. `marquee rollback` moves traffic back to the recorded revisions and leaves the data. Secret Manager custody and the Tauri feed are planned too. `--yes` refuses a plan that holds any of them before anything runs. A new migration is judged against production's release when its line has none before it. A dry `marquee plan` no longer refuses an approver it can't name; `--yes` still does.

## 0.4.1

_Released 2026-12-04._

### Patch Changes

- `marquee version` leaves a changeset's `announce` blocks out of the changelog, and release notes leave them out too, as the family's changeset reference says: the block names what a change means to change for tools such as Rehearse, which reads the same changesets with `--announce-from changesets`.

## 0.4.0

_Released 2026-12-04._

### Minor Changes

- The gate answer: what a tool prints with `--gate`, defined in `schema/v1/check.schema.json` as `$defs.answer`, with samples. It holds `v`, `ok` and a one-line `summary`, and optionally Markdown `details`, `annotations` in files (`file`, `level`, `message`, and `line`, `endLine`, `column`, `endColumn`, `title` and a stable `id`), `links` (`title`, `url`, `kind`) and the `tool` that answered. A reader ignores fields it doesn't know. `marquee check` lifts a gate's answer into its result and prints its summary, says what is wrong with an answer that breaks the contract, and treats an exit other than 0 or 1 as an error rather than a verdict; the built-in gates answer the same way.
- Rings, promotion, rollback and desktop channels. `marquee promote <release> <ring>` moves a release into a ring after the ring before it, only for the ring's approvers, runs the ring's gates, moves its desktop channels in the update feed (with `--rollout` for a staged share), publishes a draft Release at the last ring, and records a Deployment with the approval, the manifest, the channels and the migrations. `marquee rollback <ring>` takes a ring back to the release before, pausing its channels and moving npm's dist-tag back, and refuses over a contracting migration or outside the range the older servers accept (`desktop-minimum`). `electron` units build once per identity and target, on each target's own runner with `marquee build` and the reusable `marquee-desktop.yml`, which seals one release and refuses files built at another commit; signing runs as a command with secrets named per OS from a custody (`github-environment`, or `env` for a proof), refused before anything runs when the job lacks one. Electron feeds are written per channel and platform and read by electron-updater's own code in the tests. `migrations` units sort each migration into expand, contract or unknown, from its SQL or a declaration, refuse an unknown one at the release and a contract promoted past a release older than it `needs`; `store` units check a local store both ways at each release. The reusable `marquee-promote.yml` and `marquee-rollback.yml` run promotion and rollback from a workflow, and `marquee-release.yml` takes `release: false` to leave the release to another workflow.

## 0.3.0

_Released 2026-12-04._

### Minor Changes

- The hotfix lane. `marquee hotfix --pr <n>` cuts the release line from the tag production runs (or moves a line cut from an older tag, when nothing on it would be lost), cherry-picks the fixes onto it with `-x`, checks each with `git merge-tree` before anything moves, pushes them and opens the pull request into the line; a pull request merged with a merge commit is one pick, a rebased one a pick per commit, a squashed one its commit. A pick that conflicts is refused with the commands to port the picks by hand, the cut first. Run again, it keeps the branch and the open pull request (bringing its description up to date), replaces its own picks when the line moved, refuses to replace a branch someone pushed to, and has nothing to pick once the line holds the fix. `marquee hotfix --forward` brings a line's fixes forward to `main`, and `lines.fix-lands: line` makes the lane refuse to pick from `main`. The flow-back gate refuses a release, or a promotion, that lacks a fix a ring already runs, by `-x` trailers, patch ids, and the `Marquee-Ported` and `Marquee-Not-Needed: <sha> <why>` trailers; the release notes list what was left behind under "Not brought over". The reusable `marquee-hotfix.yml` runs both from a `hotfix` label, added before or after the merge, and from a push to a line. A line's npm dist-tag is now named after the line itself: `release/1.x` keeps `release-1.x`, and `release/0.4` publishes under `release-0.4` instead of `release-0.x`; a project with minor lines can drop the old tag with `npm dist-tag rm <package> release-0.x`. The file record keeps pull requests.

## 0.2.1

_Released 2026-12-04._

### Patch Changes

- A release in GitHub Actions no longer fails when `setup-node` has written an `.npmrc` that reads `NODE_AUTH_TOKEN`: the commands Marquee runs (builds, gates, `pnpm pack`, Changesets' version step) no longer read the job's npm user config, so they neither see the token nor warn that it is missing. A failing build now says the last lines of its error output.

## 0.2.0

_Released 2026-12-04._

### Minor Changes

- Marquee releases a library, and releases itself. `marquee check` runs the gates for a moment (the built-in `names`, `changeset` and `forbid` gates, and any command that answers in JSON); `marquee names` is the private-names guard, its hashes in `marquee.yaml`; `marquee version` runs Changesets' version step, places and dates the changelog section, stamps "unreleased" with the version, and keeps `main` above every open line by raising one waiting changeset to minor. `marquee release` runs the release gates, builds each unit once at the tag (or keeps it when none of its paths changed), writes `manifest.json`, `SHA256SUMS`, `told.json` and its diff, tags, creates the GitHub Release, publishes to npm while `NPM_PUBLISH` is on, and records a Deployment, leaving out every step already done. `marquee docs` puts the docs site together from Release assets, with each older major at `/v<major>/`. Three reusable workflows call these commands: `marquee-checks.yml`, `marquee-release.yml` and `marquee-docs.yml`.

## 0.1.0

_Released 2026-12-04._

### Minor Changes

- Marquee's first version reads the record and plans. `marquee status` says what runs in each ring, which release production runs and where Marquee read it (a Deployment, the latest Release, or the highest tag on `main`), and the open release lines; a library keeps one production per line. `marquee plan <ring>` prints, step by step, what moving a release into that ring would do, and every gate that refuses it, and changes nothing. `marquee.yaml` is checked against `schema/v1/config.schema.json`, and each problem is said in plain words.
