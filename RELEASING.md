# Releasing Marquee

Marquee releases with [Changesets](https://github.com/changesets/changesets). Each pull request carries a small file
saying what it changes and how much; a release gathers those files into a version and a changelog section. Nobody
edits the version in `package.json` or `CHANGELOG.md` by hand.

**Marquee releases itself.** Its `release.yml` calls its own reusable workflow, `marquee-release.yml`, with
`marquee: node src/cli.ts`, so every release runs `marquee version` and `marquee release` from the very source it
releases. 0.1.0 was the one release made with scripts copied from Cast.

## What a release is

- **A version** follows [semantic versioning](https://semver.org/spec/v2.0.0.html): `major.minor.patch`.
- **A tag** `vX.Y.Z` on the commit that holds that version.
- **A GitHub Release** for the tag, its notes the version's section of `CHANGELOG.md`, with the release built once at
  the tag attached: the package's tarball (`kurvball-marquee-X.Y.Z.tgz`, what `pnpm pack` makes), the docs site built
  for `/` and for `/vX/` (`docs-site.tar.gz`, `docs-site-vX.tar.gz`), `manifest.json` and `SHA256SUMS`.
- **A Deployment** to the `production` environment, which records the release as what production runs.
- **The docs** on GitHub Pages, at https://marquee.kurvball.ca, put together from the Releases' docs assets, once
  Pages is on.
- **npm**: the same tarball, published as `@kurvball/marquee`, with provenance, while its switch is on; see
  [Switches](#switches).

The private docs package, `marquee-docs`, is never versioned or tagged (`ignore` in `.changeset/config.json`).

## What counts as breaking

Projects run Marquee in their release workflows and read what it records, so these are its public API:

- **The commands and their options**, and what `--yes` does for each.
- **The exit codes**: 0 planned or done, 1 refused or failed, 2 a usage or config error.
- **The JSON outputs**, as `schema/v1/*.schema.json` describes them.
- **The config**: every key `marquee.yaml` takes, and what it means.
- **The record**: tag names, the manifest, the Deployment environments, tasks and payloads, which other projects and
  later versions of Marquee read.
- **The reusable workflows' inputs and secrets.**

| Change                                                                                                                                              | Bump      |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| A command, option, config key, output field or workflow input removed or renamed; an exit code that means something else; a record read differently | **major** |
| A new command, option, config key, optional output field, adapter or gate                                                                           | **minor** |
| A fix that keeps every shape and meaning                                                                                                            | **patch** |

A JSON shape that changes is a major release **and a new schema folder**: `schema/v1/` stays as it is, and the new
shape goes in `schema/v2/`. Never edit a v1 schema to change a shape; adding an optional field is the only edit a v1
schema takes. Before 1.0.0, a minor may still change a shape, and its changeset says so.

## Every pull request

1. Make the change on its own branch.
2. Add a changeset. Without prompts, as an agent does:

   ```bash
   pnpm changeset add --minor @kurvball/marquee -m "marquee status lists open release lines."
   ```

   `--patch` or `--major` instead, as [What counts as breaking](#what-counts-as-breaking) says, or
   `pnpm changeset --empty` when no user would notice. The message is what users read in the changelog.

3. Open the pull request. CI checks that a changeset is there, and that a major one comes with its upgrade guide.

## Release from `main`

1. Merging a pull request with a changeset into `main` makes the Release workflow open, or update, the **Version
   Packages (main)** pull request with `marquee version --yes`: it bumps `package.json`, writes the changelog section
   and dates it, and stamps the version wherever the source says "unreleased". The workflow starts `ci.yml` and
   `gates.yml` on it, since a pull request a workflow opens starts no checks by itself.
2. Merge that pull request with a merge commit once CI is green. The workflow then runs `marquee release --yes`:
   the release gates, the tarball and both docs builds, the manifest, the tag, the GitHub Release, npm while its switch
   is on, and the `production` Deployment. While `DOCS_PAGES` is on, the docs job then puts the site together from the
   Releases and deploys it.

Each step is left out when it is already done, so a release that fails halfway is finished by re-running the Release
workflow on the Version Packages merge commit. To see what a release would do without doing it, from a checkout of the
merged commit with `gh` signed in:

```bash
node src/cli.ts release
```

## Hotfix

When `main` holds work that mustn't ship yet, fix production from its own line:

1. Merge the fix into `main` with a `patch` changeset and the `hotfix` label. The Hotfix workflow runs
   `marquee hotfix --pr <n> --yes`: it cuts `release/<major>.x` from the tag production runs, cherry-picks the fix with
   `-x`, and opens the pull request into the line, starting CI and the gates on it.
2. Merge that pull request. The Release workflow opens **Version Packages (release/<major>.x)**; merging it releases
   the patch, not marked latest, recorded in `production/release-<major>.x`.
3. A fix made on the line first is brought forward by the same workflow (`marquee hotfix --forward`) as a pull request
   into `main`. Until it merges, a release from `main` is refused by the flow-back gate.

`marquee version` keeps `main` above the line: on `main`, it raises one waiting patch changeset to `minor`.

## Switches

Both are written into the Release workflow and off until their repository variable says otherwise: `NPM_PUBLISH`
publishes to npm under `@kurvball/marquee`, and `DOCS_PAGES` deploys the docs to GitHub Pages at
`marquee.kurvball.ca`. Pages from a private repository is still a public site, so `DOCS_PAGES` stays off until the
repository is public.

npm publishing goes through npm's [trusted publishing](https://docs.npmjs.com/trusted-publishers): on npmjs.com,
`@kurvball/marquee` names the repository `kurvball/marquee` and the workflow `release.yml` as its trusted publisher,
and the Release workflow proves who it is with its own identity, so no npm token is stored anywhere. Every version
carries provenance (`publishConfig.provenance`), which npm refuses from a private repository. npm names a trusted
publisher only for a package it already holds, so the first version goes out with a token, in this order:

1. The repository is public.
2. The `NPM_TOKEN` secret holds an npm token that can publish `@kurvball/marquee`, the repository variable `NPM_AUTH`
   is `token`, and `NPM_PUBLISH` is `true`.
3. The Version Packages pull request merges, and the Release workflow publishes the version.
4. On npmjs.com, the package names its trusted publisher. Then `NPM_AUTH` and `NPM_TOKEN` are deleted, and the token
   revoked.

A release made while `NPM_PUBLISH` was off is published by turning it on and re-running the Release workflow on the
Version Packages merge commit.

## Repository settings the workflow needs

- Actions › General › Workflow permissions › "Allow GitHub Actions to create and approve pull requests", which the
  Version Packages pull request needs. It is on.
- Merge commits only, so every commit keeps its message.

## Going public

When the repository goes public: a ruleset protecting `main`, private vulnerability reporting and secret scanning on,
Pages on with the custom domain `marquee.kurvball.ca` and `DOCS_PAGES` set to `true`, the homepage set, and npm as
[Switches](#switches) says. Before
that, `node src/cli.ts names --history` checks every commit on every branch.
