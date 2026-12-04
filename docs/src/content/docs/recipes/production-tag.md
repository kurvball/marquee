---
title: Production's tag in a script
description: Read the tag production runs from marquee status --json, for a comparison's base or a script's input.
type: recipes
---

A script that needs what production runs, such as the base of a behaviour comparison, reads it from `status`:

```sh title="Terminal"
base=$(pnpm exec marquee status --json | node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).production.tag')
pnpm exec rehearse compare --base "$base" --head HEAD --json
```

`production.source` says where the tag came from: `deployment`, `release`, `tag`, or `none` when nothing records a
release yet, and then `production.tag` is `null`.
