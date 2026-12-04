---
title: Gates
description: A gate is any command that answers in JSON before a change enters a line or a release enters a ring. When each one runs, the built-in ones, and how Marquee reads an answer.
type: concepts
---

A gate answers yes or no before something moves: a change into `main` or a line, a release out of the door, a
release into a ring. Marquee runs it as a command and reads its answer; it imports nothing from the tool behind it.

## The answer

A gate passes when its command exits 0 and prints one JSON value. If that value is an object with `"ok": false`, the
gate fails even on exit 0. A command that prints no JSON fails, and says so. Any JSON will do, so any tool can be a
gate; the JSON is kept as it came, in `marquee check --json` and, for a release gate, as `gate-<name>.json` on the
GitHub Release.

```yaml title="marquee.yaml"
gates:
  ashlar: { at: [pr], run: pnpm exec ashlar check --gate }
  rehearse: { at: [release], run: 'pnpm exec rehearse compare --base {production} --head {head} --gate' }
```

## The gate answer

The family's tools, and any tool that wants its result shown well, print a **gate answer** with `--gate`: one JSON
object on stdout, and nothing else.

| Field         | Required | What it holds                                                                                |
| ------------- | -------- | -------------------------------------------------------------------------------------------- |
| `v`           | yes      | `1`.                                                                                         |
| `ok`          | yes      | `true` when the change passes.                                                               |
| `summary`     | yes      | One line, at most 200 characters, that says what was found: `2 counts rose, 5 fell`.         |
| `details`     | no       | GitHub-flavoured Markdown for whoever opens the gate. No heading above level 3.              |
| `annotations` | no       | Findings on lines: `file` (from the repository's root), `line`, `level`, `message`, `title`. |
| `links`       | no       | Where to see more: `title`, `url`, and `kind` (`preview`, `report`, `run` or `docs`).        |

```json title="ashlar check --gate"
{
  "v": 1,
  "ok": false,
  "summary": "2 counts rose, 5 fell",
  "details": "| Rule | Before | After |\n| --- | ---: | ---: |\n| `max-lines` | 3 | 4 |",
  "annotations": [
    {
      "file": "src/commands/plan.ts",
      "line": 601,
      "level": "error",
      "title": "max-lines",
      "message": "This file has 601 lines, over the limit of 600: split it."
    }
  ],
  "links": [{ "title": "The rules", "url": "https://ashlar.kurvball.ca/rules/", "kind": "docs" }]
}
```

- **Exit codes:** 0 when `ok` is true, 1 when it is false. Any other exit fails the gate, as an error rather than a
  verdict.
- **Levels:** `error` for what fails the gate, `warning` for what a reviewer should see, `notice` for information.
- **A line, always:** a finding about a whole file names line 1, so it still lands on the file in the diff.
- **Forward:** a reader ignores fields it doesn't know. Version 1 only ever adds optional fields; anything else is a new
  `v`.

Each gate in `marquee check --json` is that same answer, without its `v`, with Marquee's own fields added: `gate`, its
name; `says`, Marquee's reading; `command` and `exit`. The built-in gates answer the same way, so a report built from
`marquee check --json` reads every gate alike. The schema is `$defs.answer` in `schema/v1/check.schema.json`, and its
samples are in `schema/v1/samples/`: see the [JSON contract](/reference/json/).

## When each runs

| `at`      | When                                             | Runs from                                    |
| --------- | ------------------------------------------------ | -------------------------------------------- |
| `pr`      | A pull request into `main` or a line             | `marquee check --at pr`, the checks workflow |
| `release` | A release from `main`, before anything is tagged | `marquee release`                            |
| `hotfix`  | A release from a line, before anything is tagged | `marquee release`                            |
| `ring`    | A release moving into a ring that lists the gate | `marquee promote`, from 0.4.0                |

A gate that should run for every release lists both `release` and `hotfix`.

## Placeholders

Marquee fills these in, shell-quoted, before it runs a command: `{base}`, `{head}`, `{target}`, `{tag}`, `{version}`,
`{line}`, `{ring}` and `{production}`, production's tag. Any other word in braces is left as written.

## The built-in gates

| Gate        | At      | Refuses                                                                                               |
| ----------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `names`     | pr      | A reserved name in a file, a path, a pull request's title, body or branch, or a commit                |
| `changeset` | pr      | A change with no changeset, or a major changeset without its upgrade guide                            |
| `forbid`    | pr      | A path the config forbids, or a forbidden pattern in it                                               |
| `family`    | release | A family dependency that is a snapshot, or has no published Release; on a line, one whose minor moved |

Each runs only when the config names what it needs: `names.reserved`, a `.changeset` folder, `forbid`, `family`.
