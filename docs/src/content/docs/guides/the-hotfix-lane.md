---
title: The hotfix lane
description: Ship a fix to production without the work waiting on main, from a release line cut on demand from the tag production runs, and make sure the fix reaches main too.
type: guides
---

`main` may hold work that isn't ready: a migration that waits on a secret, a feature half done. A fix for production
can't wait for it. The hotfix lane ships the fix alone, from a line cut from the tag production runs.

## Name the line

`lines.release` says how a line is named from a version. An app usually takes one line per minor, a library one per
major:

```yaml title="marquee.yaml"
lines:
  release: release/{major}.{minor}
  fix-lands: main
```

A line starts from the files at the tag it is cut from, its `marquee.yaml` and `.changeset/` included. Name the line,
and set up Changesets, before the release that production will run: a line cut from an older tag has no `lines`, and
its version step has no Changesets to run.

## Fix on main first

Merge the fix into `main` as usual, then hand it to the lane. Marquee reads production's tag from its Deployment, cuts
the line from it when there is none, and checks each pick with `git merge-tree` before anything moves:

```console title="Terminal"
$ pnpm exec marquee hotfix --pr 212
Marquee reads acme/app on GitHub.
Production runs v0.4.2 (Deployment 41), so the line is release/0.4.
The fix: #212 Round totals the same way on every page.

 1. Cut release/0.4 from v0.4.2
    git push origin 'v0.4.2^{commit}:refs/heads/release/0.4'
 2. Cherry-pick the fix onto release/0.4, each with -x
    git merge-tree --write-tree, then git commit-tree with "(cherry picked from commit …)": what git cherry-pick -x -m 1 makes, without a working tree
    3f2a9c1 Round totals the same way on every page: it applies cleanly, as 9b41e0c27d3a.
 3. Push the picks as marquee/hotfix/release-0.4-212
    git push origin 9b41e0c27d3a5f8e2c1d0b7a6e4f3c2b1a0d9e8f:refs/heads/marquee/hotfix/release-0.4-212
 4. Open the pull request into release/0.4
    gh pr create --base release/0.4 --head marquee/hotfix/release-0.4-212 --title "Hotfix: #212 Round totals the same way on every page, to release/0.4"

Nothing was done. Run again with --yes to do it.
```

With the reusable `marquee-hotfix.yml`, labelling the pull request `hotfix` does this when it merges, or when the
label is added after it merged. A pull request from a fork runs with a read-only token, so the workflow can't push for
it: a maintainer runs `marquee hotfix --pr 212 --yes` with their own `gh` login instead.

Merge that pull request, and the line's own Version Packages pull request releases the next patch, `v0.4.3`. A
project with rings sends it straight to the first ring marked `hotfix: true`, skipping staging.

The lane always targets the line production runs. Patching an older line, one production left behind, is a pick by
hand.

## What it picks

- A pull request merged with a merge commit is one pick, the merge, made with `-m 1`.
- A pull request rebased onto `main` is one pick per commit, in order, when the commits just before its merge commit
  carry the subjects of its own commits.
- A squashed pull request is one pick, its commit.
- A pull request that looks rebased, its last commit's subject on the merge commit, but whose earlier commits don't
  match, is refused: name its commits with `--commit`, oldest first.
- `--commit <sha>` picks commits that are on `main` already, for a fix that came in without a pull request.

## Run it again

Running the lane again is safe. When the line already holds the fixes, there is nothing to pick. When the branch it
pushed holds the same files, it stays. When it doesn't, because the line moved on, it is replaced, but only while
every commit on it is one of Marquee's own picks: once someone pushed a commit of their own there, Marquee refuses
rather than drop it, and asks for the pull request to be merged or closed first. An open pull request from that branch
is kept, with its title and description brought up to date, not opened twice.

## When a pick conflicts

A pick that doesn't apply is refused before anything is pushed, with the files and the commands to port the picks
by hand, in order, starting with the cut. Port them, open the pull request into the line yourself, and keep the `-x` trailer `git cherry-pick -x` writes: it is
how the flow-back gate knows the fix reached the line.

## Fix on the line first

When `main` can't take the fix quickly, fix the line first. A project that always works this way says
`fix-lands: line`, and `marquee hotfix` then refuses to pick from `main`. After it merges, `marquee hotfix --forward` (or the same
workflow, on a push to the line) opens "Forward-port release/0.4 to main" with every fix `main` lacks. Until it
merges, a release from `main` is refused: see [Flow-back](/concepts/flow-back/).

## Keep main above the line

Once `release/0.4` exists, `main` must not release a `0.4.x`. `marquee version` raises one waiting patch changeset to
`minor` on `main` when the next version would be one the line can take.
