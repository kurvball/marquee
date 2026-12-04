---
title: Check before you push
description: Run the pull request's gates on your machine, and check a pull request's title and body for reserved names before you send them.
type: recipes
---

The gates a pull request meets in CI run the same on your machine:

```sh title="Terminal"
pnpm exec marquee check --at pr --base origin/main
```

A pull request's title and body are checked too, so check them before you send them:

```sh title="Terminal"
printf '%s\n%s' "$TITLE" "$BODY" | pnpm exec marquee names --stdin
```
