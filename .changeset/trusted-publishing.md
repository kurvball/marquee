---
'@kurvball/marquee': minor
---

npm publishing goes through npm's trusted publishing: in a job with its OIDC token (`id-token: write`) and no stored token, `npm publish` proves who it is with the workflow's own identity, and npm adds provenance for a public repository. `marquee release` refuses, before anything is published, a job with neither trusted publishing nor a token in `NODE_AUTH_TOKEN`, and an npm older than 11.5.1. The reusable `marquee-release.yml` asks for `id-token: write`, installs npm 11.21.3 for trusted publishing, and takes `npm-auth: token` to publish with the `NPM_TOKEN` secret instead.
