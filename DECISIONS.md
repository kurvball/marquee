# Decisions

Each line is a decision a person made: its date, its owner, the area it covers, and its kind when it is not a plain
decision. Add a line only on a person's word. `ashlar brief` gives each agent the ones for its area. The reasons are in
[docs/plans/v1.md](docs/plans/v1.md).

- 2026-12-03 @daguenette [*] owner: @daguenette
- 2026-12-03 @daguenette [*] Marquee releases a project through rings: each release is built once at its tag and promoted as the same record; a hotfix line is cut on demand from production's tag, and a release that lacks a fix production has is refused.
- 2026-12-03 @daguenette [*] Marquee is MIT, © 2026 Kurvball, and is built to go public in place: it passes every Ashlar rule with no baseline, from its first commit.
- 2026-12-03 @daguenette [*] Gates are commands that answer in JSON. Marquee imports none of Ashlar, Rehearse or Cast; only JSON crosses.
- 2026-12-03 @daguenette [*] Kurvball, and the desktop harness once rebuilt, move to GitHub's Team plan.
- 2026-12-03 @daguenette [*] The package is `@kurvball/marquee` and the command `marquee`; it is not published to npm, and releases are GitHub Releases with the tarball.
