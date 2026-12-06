---
'@kurvball/marquee': minor
---

`marquee preview <n>` gives each pull request its own preview on Fly, at `https://<app>.fly.dev/`, until it merges or closes. A `fly` target names the organization, each pull request's app (`acme-pr-{number}`), the `fly.toml` Fly builds from, and the secrets the app gets from a custody; the ring that previews names the target in `previews`. Each preview is recorded as a transient Deployment in `<ring>/<app>`, task `marquee:preview`, with its address, and `--down` destroys the app and marks the Deployment inactive. `marquee-preview.yml` runs both on a pull request's pushes and when it closes, with `FLY_API_TOKEN`, an org token; without that token Marquee plans the preview and `--yes` refuses. The plan's JSON adds `pull`, `commit` and `previews` to its facts, and the record's Deployments may carry the `url` their status gave.

```announce
rehearse: contracts/preview.rehearse.yaml
```
