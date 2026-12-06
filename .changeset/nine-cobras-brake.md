---
'@kurvball/marquee': patch
---

`marquee-preview.yml` links `fly` to the `flyctl` that setup-flyctl installs, so a preview with `FLY_API_TOKEN` no longer stops at `spawnSync fly ENOENT`.
