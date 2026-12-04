---
'@kurvball/marquee': minor
---

The hotfix lane. `marquee hotfix --pr <n>` cuts the release line from the tag production runs (or moves a line cut from an older tag, when nothing on it would be lost), cherry-picks the fixes onto it with `-x`, checks each with `git merge-tree` before anything moves, pushes them and opens the pull request into the line; a pick that conflicts is refused with the commands to port it by hand. `marquee hotfix --forward` brings a line's fixes forward to `main`. The flow-back gate refuses a release, or a promotion, that lacks a fix a ring already runs, by `-x` trailers, patch ids, and the `Marquee-Ported` and `Marquee-Not-Needed` trailers. The reusable `marquee-hotfix.yml` runs both from a `hotfix` label and from a push to a line. The file record keeps pull requests.
