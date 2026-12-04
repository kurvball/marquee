---
title: Gates
description: A gate is any command that answers in JSON before a change enters a line or a release enters a ring. When each one runs, the built-in ones, and how Marquee reads an answer.
type: concepts
---

A gate answers yes or no before something moves: a change into `main` or a line, a release out of the door, a
release into a ring. Marquee runs it as a command and reads its answer; it imports nothing from the tool behind it.

## The answer

A gate passes when its command exits 0 and prints one JSON value. If that value is an object with `"ok": false`, the
gate fails even on exit 0. Marquee reads no other field: the JSON is kept as it came, in `marquee check --json` and,
for a release gate, as `gate-<name>.json` on the GitHub Release. A command that prints no JSON fails, and says so.

```yaml title="marquee.yaml"
gates:
  ashlar: { at: [pr], run: pnpm exec ashlar check --json }
  rehearse: { at: [release], run: 'pnpm exec rehearse compare --base {production} --head {head} --json' }
```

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
