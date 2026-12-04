---
'@kurvball/marquee': minor
---

The gate answer: what a tool prints with `--gate`, defined in `schema/v1/check.schema.json` as `$defs.answer`, with samples. It holds `ok`, a one-line `summary`, Markdown `details`, `annotations` on lines (`file`, `line`, `level`, `message`) and `links`. `marquee check` lifts a gate's answer into its result, so each gate in `marquee check --json` is that answer with Marquee's `gate`, `says`, `command` and `exit` added, and prints its summary; the built-in gates answer the same way.
