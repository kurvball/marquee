# Changelog

Every version of Marquee, newest first. Each section is written by the release from its changesets.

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
