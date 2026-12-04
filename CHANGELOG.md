# Changelog

Every version of Marquee, newest first. Each section is written by the release from its changesets.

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
