---
'@kurvball/marquee': patch
---

A release in GitHub Actions no longer fails when `setup-node` has written an `.npmrc` that reads `NODE_AUTH_TOKEN`: the commands Marquee runs (builds, gates, `pnpm pack`, Changesets' version step) no longer read the job's npm user config, so they neither see the token nor warn that it is missing. A failing build now says the last lines of its error output.
