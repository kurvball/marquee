---
'@kurvball/marquee': minor
---

The gate answer: what a tool prints with `--gate`, defined in `schema/v1/check.schema.json` as `$defs.answer`, with samples. It holds `v`, `ok` and a one-line `summary`, and optionally Markdown `details`, `annotations` in files (`file`, `level`, `message`, and `line`, `endLine`, `column`, `endColumn`, `title` and a stable `id`), `links` (`title`, `url`, `kind`) and the `tool` that answered. A reader ignores fields it doesn't know. `marquee check` lifts a gate's answer into its result and prints its summary, says what is wrong with an answer that breaks the contract, and treats an exit other than 0 or 1 as an error rather than a verdict; the built-in gates answer the same way.
