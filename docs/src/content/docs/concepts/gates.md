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
object on stdout, and nothing else. Logs go to stderr.

| Field         | Required | What it holds                                                                           |
| ------------- | -------- | --------------------------------------------------------------------------------------- |
| `v`           | yes      | `1`.                                                                                    |
| `ok`          | yes      | `true` when the change passes.                                                          |
| `summary`     | yes      | One line, at most 200 characters, that says what was found: `2 counts rose, 5 fell`.    |
| `details`     | no       | GitHub-flavoured Markdown, at most 10,000 characters, for whoever opens the gate.       |
| `annotations` | no       | Findings in files, most important first: see below.                                     |
| `links`       | no       | Where to see more: `title`, `url`, and `kind` (`preview`, `report`, `run` or `docs`).   |
| `tool`        | no       | The tool that answered: `name`, and `version`, for a report that runs without a config. |

An annotation names a `file` from the repository's root (`src/a.ts`, never `./`, `../` or an absolute path), a `level`
and a `message`. It may name a `line` and `endLine`, a `column` and `endColumn` on one line, a short `title` such as
the rule, and an `id` that stays the same on every run for the same finding. Without a `line`, it is about the whole
file. `error` is what fails the gate (GitHub's `failure`), `warning` what a reviewer should see, `notice`
information; an answer with `error` annotations says `"ok": false`.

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
      "message": "This file has 601 lines, over the limit of 600: split it.",
      "id": "max-lines:src/commands/plan.ts"
    }
  ],
  "links": [{ "title": "The rules", "url": "https://ashlar.kurvball.ca/rules/", "kind": "docs" }],
  "tool": { "name": "ashlar", "version": "1.3.0" }
}
```

- **Exit codes:** 0 when `ok` is true, 1 when it is false. Any other exit is an error, not a verdict, and fails the
  gate as one. Marquee then shows the summary of an answer the tool printed, such as "couldn't compare", or the
  `says` of an `error` object, and checks nothing against the contract.
- **Details** are self-contained: close every fence, no raw HTML, no heading above level 3. A report holding several
  gates may shorten them, and may place only the first 50 annotations on lines.
- **Forward:** a reader ignores fields it doesn't know, in the answer and in its annotations and links, and treats a
  link `kind` it doesn't know as none. Version 1 only ever adds optional fields; anything else is a new `v`.
- **Checked:** an answer that says `"v": 1` but breaks the contract still counts by its exit code, and Marquee says
  what is wrong with it. JSON is read as an answer when the gate's command passes `--gate`, when it gives a
  `summary`, or when it holds no field the answer doesn't know. Other JSON, such as a tool's own `--json` with its
  own `v`, counts by its exit code and its `ok`, with nothing said about the contract.

Each gate in `marquee check --json` is that same answer, without its `v`, with Marquee's own fields added: `gate`, its
name; `says`, Marquee's reading; `command` and `exit`; and `json`, what the command printed. The built-in gates answer
the same way, so a report built from `marquee check --json` reads every gate alike. The schema is `$defs.answer` in
`schema/v1/check.schema.json`, and its samples are in `schema/v1/samples/`: see the
[JSON contract](/reference/json/).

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
`{line}`, `{ring}` and `{production}`: production's tag, or at a release, the release before it on its line. Any other
word in braces is left as written. [Add a gate](/guides/add-a-gate/) has each one's value at each moment.

## The built-in gates

| Gate        | At      | Refuses                                                                                               |
| ----------- | ------- | ----------------------------------------------------------------------------------------------------- |
| `names`     | pr      | A reserved name in a file, a path, a pull request's title, body or branch, or a commit                |
| `changeset` | pr      | A change with no changeset, or a major changeset without its upgrade guide                            |
| `forbid`    | pr      | A path the config forbids, or a forbidden pattern in it                                               |
| `family`    | release | A family dependency that is a snapshot, or has no published Release; on a line, one whose minor moved |

Each runs only when the config names what it needs: `names.reserved`, a `.changeset` folder, `forbid`, `family`.
