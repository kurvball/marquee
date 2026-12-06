---
'@kurvball/marquee': minor
---

A `fly` target can serve a folder of plain files in place of an app, such as Rehearse's static copy of its stage: with `folder` in place of `config`, `marquee preview` copies the folder into `.marquee/site/<app>/` with a Dockerfile, a `fly.toml` and a small static server that ships in Marquee's package, and deploys it at each pull request's own address, with the answers bar in each page. It skips a folder that isn't there, so the app's preview still comes up when Rehearse wrote no copy, refuses one that holds no `index.html` or holds `.marquee/`, and copies no symbolic link or dotfile; a folder target takes no `config` and no `secrets`. `marquee-preview.yml` takes `artifact` and `artifact-path`, to download an artifact of the run, such as `rehearse-stage`, into the folder first.
