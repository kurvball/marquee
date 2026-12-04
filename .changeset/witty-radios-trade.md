---
'@kurvball/marquee': minor
---

`marquee init` writes a first `marquee.yaml` from what a repository already does: its `package.json` and its workflows. It takes over the npm package, GitHub Pages, release lines, Ashlar and Rehearse gates, reserved-name hashes, the no-baseline rule, family tarballs, the formatter after the version, upgrade guides and the files that say which version added something, and names what it leaves for you. It plans first, writes with `--yes`, and never writes over a `marquee.yaml`.
