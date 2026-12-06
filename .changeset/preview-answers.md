---
'@kurvball/marquee': minor
---

A preview can take answers: with `answers` on its `fly` target, each preview gets `MARQUEE_ANSWERS`, the address of a small script that shows a "Does it work?" button, and someone without the app says It works or It doesn't, with their name and a note. `marquee preview` keeps a relay app on Fly beside the previews, at Marquee's own version, which writes every answer into one comment of its own on the pull request, marked `<!-- marquee-answers -->`: a table for people, and a `json` block whose shape `schema/v1/answers.schema.json` documents for programs, each speaker as `{ "kind": "teammate", "name": … }`. The relay takes answers only from the previews' own pages and only while the pull request is open, at most 50 on a pull request, and escapes what people type so it stays text. It needs `MARQUEE_ANSWERS_TOKEN`, a fine-grained token with Pull requests: write and Deployments: read, which Marquee now withholds from the project's own commands; without it, `--yes` refuses.

```announce
rehearse: contracts/answers.rehearse.yaml
```
