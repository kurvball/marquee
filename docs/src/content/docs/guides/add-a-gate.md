---
title: Add a gate
description: Add your own command to marquee.yaml as a gate, make it print a gate answer, try it with marquee check, and read it in the family report.
type: guides
---

A gate is any command that answers in JSON. [Gates](/concepts/gates/) says how Marquee reads an answer and which gates
are built in. This guide adds one of your own: a check that refuses a test left focused with `.only`.

## Write the command

The command prints one JSON object on stdout and nothing else, and exits 0 when the change passes, 1 when it doesn't.
Logs go to stderr. Print the [gate answer](/concepts/gates/#the-gate-answer), and the report shows your summary and puts
your findings on their lines:

```js title="scripts/no-only.mjs"
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const base = process.argv[2];
const changed = execFileSync('git', ['diff', '--name-only', '--diff-filter=AM', `${base}...HEAD`], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((file) => file.endsWith('.test.js'));
const annotations = changed.flatMap((file) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((text, i) =>
      text.includes('.only(')
        ? [
            {
              file,
              line: i + 1,
              level: 'error',
              title: 'no-only',
              message: 'This test runs alone: take out .only.',
            },
          ]
        : [],
    ),
);
const ok = annotations.length === 0;
const summary = ok
  ? 'No test is focused with .only'
  : `${annotations.length} ${annotations.length === 1 ? 'test is' : 'tests are'} focused with .only: CI would skip the rest`;
console.log(JSON.stringify({ v: 1, ok, summary, annotations }));
process.exitCode = ok ? 0 : 1;
```

- **`summary`** is the one line a reviewer reads in the report: say what was found, at most 200 characters.
- **`annotations`** name a file from the repository's root, and a line when the finding is on one. An `error` is what
  fails the gate, so an answer with one says `"ok": false`.
- **`details`** and **`links`** are optional: Markdown for whoever opens the gate, and where to see more. A link with
  `kind: preview` comes first in the report.

## Add it to marquee.yaml

Give the gate a name, the moments it runs at, and its command:

```yaml title="marquee.yaml"
gates:
  no-only: { at: [pr], run: 'node scripts/no-only.mjs {base}' }
```

- **The name** is lowercase letters, digits and hyphens, starting with a letter. It is the gate's row in the report,
  and what `--only` takes.
- **`at`** lists one or more moments: `pr`, for a pull request into `main` or a line; `release` and `hotfix`, for a
  release from `main` and from a line; `ring`, for a release moving into a ring. A gate for every release lists both
  `release` and `hotfix`. See [when each runs](/concepts/gates/#when-each-runs).
- **`run`** is the command. Marquee runs it with `sh -c` from the folder that holds `marquee.yaml`, with
  `node_modules/.bin` first on the `PATH`, and without the tokens a release job holds: `GH_TOKEN`, `GITHUB_TOKEN`,
  `NODE_AUTH_TOKEN`, `NPM_TOKEN`, the Actions runtime and identity tokens, and `MARQUEE_SECRETS`.
- **`rings`**, for a `ring` gate, lists the rings it runs for.

## Fill in what it compares

Marquee fills each [placeholder](/concepts/gates/#placeholders) in `run`, shell-quoted, before it runs the command.
Which ones it fills depends on the command that runs the gate:

| Placeholder    | `marquee check`, at any moment       | `marquee release`, at `release` and `hotfix` | `marquee promote`, at `ring` |
| -------------- | ------------------------------------ | -------------------------------------------- | ---------------------------- |
| `{base}`       | `--base`, `origin/main` unless given | The release before it on this line           | What the ring runs now       |
| `{head}`       | `HEAD`                               | `HEAD`                                       | The release's tag            |
| `{target}`     | `--base` without `origin/`: `main`   |                                              |                              |
| `{tag}`        |                                      | The release's tag                            | The release's tag            |
| `{version}`    |                                      | Its version                                  | Its version                  |
| `{line}`       |                                      | Its line                                     | Its line                     |
| `{ring}`       |                                      |                                              | The ring                     |
| `{production}` | Production's tag                     | The release before it on this line           | Production's tag             |

A value that is missing, such as the release before the first one, is passed as an empty argument, `''`. A placeholder
the command doesn't fill stays as written: `marquee check` passes `{tag}` as the word `{tag}`.

## Make it answer well

- **Exit 0 or 1.** Any other exit is an error, not a verdict: the gate fails, and Marquee shows the summary of the
  answer it printed, or the `says` of an `error` object.
- **Print JSON, always.** A command that prints no JSON fails, even on exit 0, with the last line of its stderr.
- **A tool with its own `--json`** can be a gate as it is. Marquee counts its JSON by the exit code and a top-level
  `ok`, and says nothing about the contract.
- **Pass `--gate`** in the command when the tool prints the gate answer with it, as Ashlar, Cast and Rehearse do. Marquee
  then checks the answer against the contract, and says what is wrong with one that breaks it. An answer that gives a
  `summary` is checked too: [the gate answer](/concepts/gates/#the-gate-answer) says when Marquee checks one.

In a project with only three gates, where `size` prints its own JSON, `types` exits with 2 after printing an `error`
object, and `lint` prints text:

```console title="Terminal"
$ pnpm exec marquee check --at pr
pass  size   It passed.
FAIL  types  Couldn't answer: No tsconfig.json here.
             It exited with 2: an error, not a verdict. No tsconfig.json here.
FAIL  lint   It exited with 0 and printed no JSON.

2 of 3 gates failed.
```

## Try it

Run only your gate, on a branch with a change, with `--only`:

```console title="Terminal"
$ pnpm exec marquee check --at pr --only no-only
FAIL  no-only  1 test is focused with .only: CI would skip the rest
               It exited with 1.

1 of 1 gates failed.
```

It exits with 0 when every gate passes, 1 when one fails, and 2 when the config is wrong or `--only` names a gate that
is neither built in nor in `gates`. `--only` takes several names, separated by commas, built-in gates included:
`--only names,forbid,no-only`. `--base` compares with another ref than `origin/main`.

With `--json`, each gate is its answer with Marquee's own fields added: `gate`, its name; `says`, Marquee's reading;
`command`, with the placeholders filled; `exit`; and `json`, what the command printed, as it came:

```json title="marquee check --at pr --only no-only --json"
{
  "v": 1,
  "ok": false,
  "at": "pr",
  "base": "origin/main",
  "gates": [
    {
      "gate": "no-only",
      "ok": false,
      "says": "It exited with 1.",
      "summary": "1 test is focused with .only: CI would skip the rest",
      "annotations": [
        {
          "file": "test/math.test.js",
          "line": 4,
          "level": "error",
          "title": "no-only",
          "message": "This test runs alone: take out .only."
        }
      ],
      "command": "node scripts/no-only.mjs origin/main",
      "exit": 1,
      "json": {
        "v": 1,
        "ok": false,
        "summary": "1 test is focused with .only: CI would skip the rest",
        "annotations": [
          {
            "file": "test/math.test.js",
            "line": 4,
            "level": "error",
            "title": "no-only",
            "message": "This test runs alone: take out .only."
          }
        ]
      }
    }
  ]
}
```

Take out the `.only`, commit, and run it again:

```console title="Terminal"
$ pnpm exec marquee check --at pr --only no-only
pass  no-only  No test is focused with .only
               It passed.

Every gate at pr passed.
```

## Gate a release or a ring

A gate at `release` or `hotfix` runs in `marquee release`, before anything is built or tagged. The plan lists it as
`Run the gate <name>`, and `--yes` runs it: when it fails, nothing after it runs, and when the release goes on, its JSON
is attached to the GitHub Release as `gate-<name>.json`. Try one first with `marquee check --at release --only <name>`,
or, when it uses `{tag}`, `{version}` or `{line}`, run its command by hand with them filled in.

A gate at `ring` runs in `marquee promote`, for a ring the gate lists in its `rings`, or for a ring that lists it in its
own `gates` when the gate has no `rings` or its `rings` name that ring too. A ring gate that neither names runs
nowhere. These two say the same thing:

```yaml title="marquee.yaml"
units:
  package: { kind: npm }
rings:
  staging: { gates: [smoke] }
  production: { after: staging }
gates:
  smoke: { at: [ring], run: 'node scripts/smoke.mjs {ring} {tag}' }
```

```yaml title="marquee.yaml"
units:
  package: { kind: npm }
rings:
  staging: {}
  production: { after: staging }
gates:
  smoke: { at: [ring], run: 'node scripts/smoke.mjs {ring} {tag}', rings: [staging] }
```

`marquee plan staging` lists the gate first, as written, and `marquee promote <release> staging --yes` runs it before
the ring moves:

```console title="Terminal"
$ pnpm exec marquee plan staging --release v1.0.0 --record file:record.json
Marquee reads the file record /home/you/lib/record.json.
staging runs nothing yet; production runs v1.0.0.
The release: v1.0.0, from main.

 1. Run the gate smoke
    node scripts/smoke.mjs {ring} {tag}
 2. Record v1.0.0 in staging
    /home/you/lib/record.json: a Deployment of v1.0.0 to staging, then its status: success

Nothing was done. Run again with --yes to do it.
```

[Plan first](/concepts/plan-first/) says why a command gate is a step, and what a step that fails leaves behind.

## Read it in the family report

`marquee report` runs the gates at `pr`, or, with `--from`, reads the gates from what `marquee check --json` printed.
It writes one comment and one check run: see [the family report](/guides/the-family-report/). Your gate is one row:

- ✅ when it passes, ❌ when it fails, and ⚠️ when it couldn't answer, because it exited with anything but 0 or 1;
- its `summary`, or, for a command that printed no gate answer, Marquee's reading, shortened;
- its `details` and links under the table, open when it fails; a `preview` link sits under the verdict instead;
- its annotations, placed by the check run on their lines of the pull request's diff.

Without `--yes`, `marquee report` shows what it would write:

```console title="Terminal"
$ pnpm exec marquee report --pr 7 --record file:record.json
Marquee reads the file record /home/you/lib/record.json.
The gates, from marquee check --at pr --base origin/main: 1 of 1 gate fails.

 1. Write the report on #7, as one comment it updates in place
    /home/you/lib/record.json: the report on #7
 2. Record the check run Marquee on 1564b6e862cd: failure, with 1 annotation on their lines
    /home/you/lib/record.json: a check run Marquee

Nothing was done. Run again with --yes to do it.
```

With `--yes`, the comment holds the gate's row, and the check run places the annotation on line 4 of
`test/math.test.js`:

```text title="The comment on #7"
<!-- marquee:report -->
## Marquee: 1 of 1 gate fails

| | Gate | Summary |
| --- | --- | --- |
| ❌ | no-only | 1 test is focused with .only: CI would skip the rest |
```
