## Linked issue

<!-- "Fixes #123" for a bug, the accepted issue for a feature, or "none" for docs and typos. -->

## What changed, and why

<!-- In plain words: what Marquee does now that it didn't, or does differently, and the problem it answers. -->

## How it was checked

- [ ] `pnpm typecheck`
- [ ] `pnpm lint` (private names, no Ashlar baseline, Prettier, oxlint, `ashlar check`)
- [ ] `pnpm test`
- [ ] `pnpm smoke`
- [ ] `pnpm docs:build`, if the docs changed
- [ ] A plan that changed shows the same steps that `--yes` then runs, and the tests compare them
- [ ] The docs changed in this pull request, if users see, run or read the change
- [ ] A major change has its entry in `docs/src/content/docs/upgrade/`

## What a person tries

<!-- The steps a reviewer follows to see the change work, and what they should see. -->

```sh

```

## AI use

<!-- Which tools you used, and for how much of the work. "None" is fine. See AI_POLICY.md. -->

## Changeset

- [ ] A changeset says what users will notice (`pnpm changeset`), or an empty one says they won't (`pnpm changeset --empty`). `CHANGELOG.md` and the version are left alone: the release writes them.
