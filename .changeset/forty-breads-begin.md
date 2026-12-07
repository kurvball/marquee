---
'@kurvball/marquee': minor
---

Every reusable workflow but `marquee-desktop.yml` takes `runs-on`, the runner its jobs run on: a label, or a JSON list of labels or a runner group, such as a self-hosted Linux runner's. It stays `ubuntu-latest` when a caller passes none or an empty one. npm's trusted publishing works only on GitHub-hosted runners, so `marquee release` and `marquee promote` refuse it on a self-hosted runner before anything is done. A publish to npm now prints npm's own output, so a staged version and its provenance show in the log.
