---
title: Switch from copied release scripts
description: Replace a release.ts, changelog.ts and private-names.ts copied between repositories with Marquee's commands and reusable workflows, and check that nothing changed.
type: guides
---

Ashlar, Rehearse and Cast each carry the same release scripts, copied from one to the next. Marquee does what they do,
in one place:

| Copied file                            | Becomes                                                                       |
| -------------------------------------- | ----------------------------------------------------------------------------- |
| `scripts/release.ts`                   | `marquee release`                                                             |
| `scripts/changelog.ts`                 | `marquee version`, which runs `changeset version` and places the section      |
| `scripts/since.ts`                     | `docs.since` in `marquee.yaml`, stamped by `marquee version`                  |
| `scripts/private-names.ts`             | `marquee names`, with its hashes in `names.reserved`                          |
| `scripts/no-baseline.ts`               | `forbid` in `marquee.yaml`                                                    |
| `scripts/upgrade-rule.ts`              | the `changeset` gate and `docs.upgrade`                                       |
| `release.yml`, `docs.yml`, `names.yml` | callers of `marquee-release.yml`, `marquee-docs.yml` and `marquee-checks.yml` |

## Start with `marquee init`

`marquee init` reads `package.json` and the workflows, and plans the `marquee.yaml` this table describes: the npm
package and the Pages site, the `release/*` lines, the hashes in `private-names.ts`, the rule in `no-baseline.ts`, the
formatter after the version, the upgrade guides' folder, the files that say which version added something, Ashlar,
Cast and Rehearse as gates, and the family's tarballs. It names each step it leaves in place, such as `node scripts/changelog.ts`
in the version script, so you read it before you delete it. With `--yes`, it writes the file.

```sh title="Terminal"
pnpm exec marquee init
pnpm exec marquee init --yes
```

## Check that nothing changed

Before you delete a script, run both on the same commit and compare. With a changeset waiting, the version step must
write the same `CHANGELOG.md` and `package.json`:

```sh title="Terminal"
pnpm release:version && cp CHANGELOG.md package.json /tmp/scripts/ && git checkout -- .
pnpm exec marquee version --yes && diff CHANGELOG.md /tmp/scripts/CHANGELOG.md && diff package.json /tmp/scripts/package.json
```

The release must plan the same tag, notes and tarball as `node scripts/release.ts --dry-run`, and the guard must give
the same verdict on the same files and commits.

## Then

Delete the scripts and their tests, point the `commit-msg` hook at `marquee names --stdin`, take
`release:version` and `release:publish` out of `package.json`, and add `@kurvball/marquee` as a dev dependency.
