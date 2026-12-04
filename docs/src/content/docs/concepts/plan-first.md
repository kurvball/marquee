---
title: Plan first
description: Every Marquee command that changes anything prints its plan first, and acts only with --yes, by running that plan's own steps.
type: concepts
---

Marquee pushes tags, creates Releases, publishes packages and records Deployments. Before it does any of that, a
command builds a plan: what it stands on, every gate that refuses, and a numbered list of steps, each with the exact
command it runs or the call it makes. Without `--yes`, it prints the plan and moves nothing: no tag, branch, Release,
package or Deployment. Planning may fetch the release's tag, write the picks as commits no branch holds, and run the
gates a report reads. With `--yes`, it carries the plan out.

```console title="Terminal"
$ pnpm exec marquee release --record file:record.json
Marquee reads the file record /home/you/lib/record.json.
The release: v1.0.0, from main.

 1. Pack package at v1.0.0: acme-lib-1.0.0.tgz
    npm pack /home/you/lib --pack-destination /home/you/lib/.marquee/out/v1.0.0
 2. Write manifest.json, SHA256SUMS and the release notes
    .marquee/out/v1.0.0/: manifest.json, SHA256SUMS, notes.md
 3. Tag v1.0.0
    git tag -a v1.0.0 -m '@acme/lib 1.0.0'
 4. Push v1.0.0
    git push origin refs/tags/v1.0.0
 5. Create the GitHub Release v1.0.0, marked latest
    /home/you/lib/record.json: a Release v1.0.0 with the files above
 6. Publish v1.0.0 to npm
    Skipped: the NPM_PUBLISH switch is off.
 7. Record v1.0.0 in production
    /home/you/lib/record.json: a Deployment of v1.0.0 to production, then its status: success

Nothing was done. Run again with --yes to do it.
```

The commands that change something take `--yes`: `init`, `version`, `release`, `docs`, `report`, `hotfix`, `promote`,
`rollback` and `build`. `marquee plan <ring>` prints what `promote` would do, and never acts. `status` and `check`
change nothing, and take no `--yes`.

## Why plan first

- **A release touches what others rely on:** a tag others fetch, a package others install, a Deployment that says
  what production runs. The plan shows all of it before any of it happens.
- **A refusal comes before the first step.** A release that can't go says why while nothing has moved.
- **One plan for every reader.** A person reads it in the terminal, a workflow prints it as its log, and an agent
  reads it as JSON and leaves `--yes` to a person.

## One code path

A command builds one list of steps. Without `--yes`, Marquee prints it. With `--yes`, it runs those same steps, in
order: each step holds the command it shows and the code that does it, side by side. No step runs without appearing in
the plan, and there is no second list for the plan to drift from. Marquee's own tests plan a command, run it with
`--yes`, and check the steps, the outcome and what reached the record. A plan that differs from what `--yes` does is a
bug: report it with the plan and what happened.

Two things wait until the command acts:

- **Command gates are steps.** A release or a promotion lists `Run the gate <name>` with its command, first, and
  `--yes` runs it before anything is built, tagged or moved. When it fails, its step fails, and nothing after it runs.
  The gates that only read, such as approval, the order of rings and flow-back, are checked while planning and show as
  refusals. `marquee check` runs its gates right away, since that is all it does.
- **Some refusals need `--yes`.** The `approval` gate refuses when Marquee can't name who runs the command; without
  `--yes`, the plan says approval is "checked when this runs". The `plan-mode` gate refuses a step Marquee only plans
  in this version, such as moving servers: read the plan, and carry that part out by hand. The steps stay the same.

## Reading a plan

- The lines at the top say what the plan stands on: where Marquee reads the record, the release and its line, what
  each ring runs.
- Each step gives its number and what it does, then the command it runs or the call it makes, and a note. A gate's
  command is shown as `marquee.yaml` writes it, placeholders and all.
- A step whose switch is off, such as npm while `NPM_PUBLISH` is off, stays in the plan with `Skipped:` and why.
  `--yes` passes over it.
- `Refused:` lists each gate that refuses, and why.
- The last line says what happened.

With `--yes`, each step that ran is marked `(done)`, with what it gave underneath: a commit, a checksum, a Deployment's
number.

## Outcomes and exit codes

| Outcome   | When                                                  | Last line                                                 | Exit |
| --------- | ----------------------------------------------------- | --------------------------------------------------------- | ---- |
| `planned` | Without `--yes`, with steps to do and nothing refused | `Nothing was done. Run again with --yes to do it.`        | 0    |
| `done`    | With `--yes`: every step ran, or was skipped          | `Done.`                                                   | 0    |
| `nothing` | Everything is already done                            | `There is nothing to do.`                                 | 0    |
| `refused` | A gate refuses. Nothing is done, even with `--yes`    | `Nothing was done: fix what is refused, then plan again.` | 1    |
| `failed`  | A step failed. The steps after it were not run        | `Step 5 failed: … The steps after it were not run.`       | 1    |

A refusal comes first: a plan with one is `refused`, even with `--yes`, even with no step to do.

A command that stops before it has a plan says why on stderr, or, with `--json`, prints an error object. It exits with
2 when the command line, the config or the record is wrong (no `gh`, no access, a broken file record), and with 1 when
it is refused or fails, such as `marquee hotfix` when production runs nothing yet.

## Refusals

Each refusal names its gate, says why in plain words, and says what to do. Nothing was done, so there is nothing to
undo: fix what it says, and plan again. Here, `staging` takes only `@alice`, and it lists a gate of its own:

```yaml title="marquee.yaml"
units:
  package: { kind: npm }
rings:
  staging: { approvers: [alice], gates: [smoke] }
  production: { after: staging }
gates:
  smoke: { at: [ring], run: 'node scripts/smoke.mjs {ring} {tag}' }
```

```console title="Terminal"
$ GITHUB_ACTOR=bob pnpm exec marquee plan staging --release v1.0.0 --record file:record.json
Marquee reads the file record /home/you/lib/record.json.
staging runs nothing yet; production runs v1.0.0.
The release: v1.0.0, from main.

 1. Run the gate smoke
    node scripts/smoke.mjs {ring} {tag}
 2. Record v1.0.0 in staging
    /home/you/lib/record.json: a Deployment of v1.0.0 to staging, then its status: success

Refused:
  approval: @bob isn't one of staging's approvers (@alice).

Nothing was done: fix what is refused, then plan again.
```

The plan still lists its steps, so a refused plan shows what it would have done. The gates a plan checks include
`approval`, `after`, `flow-back`, `migrations`, `release`, `npm`, `custody`, `family` and `plan-mode`; the
[gates](/concepts/gates/) page says how a command gate answers.

## A command that stopped halfway

A step can fail after the ones before it were done: the network drops after the tag is pushed. Marquee keeps no log of
what it did. It plans from what is there: the tags, the Release, the Deployments, the package on npm. Run the same
command again, and each step already done is left out.

Say the release at the top of this page stopped at step 5, after it pushed the tag. Planned again, the tag and its
push are gone:

```console title="Terminal"
$ pnpm exec marquee release --record file:record.json
Marquee reads the file record /home/you/lib/record.json.
The release: v1.0.0, from main.

 1. Pack package at v1.0.0: acme-lib-1.0.0.tgz
    npm pack /home/you/lib --pack-destination /home/you/lib/.marquee/out/v1.0.0
 2. Write manifest.json, SHA256SUMS and the release notes
    .marquee/out/v1.0.0/: manifest.json, SHA256SUMS, notes.md
 3. Create the GitHub Release v1.0.0, marked latest
    /home/you/lib/record.json: a Release v1.0.0 with the files above
 4. Publish v1.0.0 to npm
    Skipped: the NPM_PUBLISH switch is off.
 5. Record v1.0.0 in production
    /home/you/lib/record.json: a Deployment of v1.0.0 to production, then its status: success

Nothing was done. Run again with --yes to do it.
```

The package is built again, at the commit the tag names. Until the Release exists, Marquee refuses a checkout with
uncommitted changes and, once the tag exists, one at any commit but the tag's. `marquee release` leaves out:

- the tag, once it is on this line, and its push, once `origin` holds the tag;
- the gates, the builds, the manifest and the Release, once the Release exists;
- npm, once the version is published there;
- the Deployment, once one records the release. A Deployment a stopped run left pending gets its status, and isn't
  made twice.

In a project without rings, a draft Release that a stopped run left behind is refused: delete it, as the refusal says,
and run again. In GitHub Actions, re-run the workflow that stopped. Once everything is done, the plan is empty:

```console title="Terminal"
$ pnpm exec marquee release --record file:record.json
Marquee reads the file record /home/you/lib/record.json.
The release: v1.0.0, from main.
v1.0.0 is already released: there is nothing to do.

There is nothing to do.
```

The other commands plan from what is there too. `marquee promote` has nothing to do once the ring runs the release,
and `marquee hotfix` leaves out the picks a line already holds and keeps the pull request it opened: see
[run the hotfix lane again](/guides/the-hotfix-lane/#run-it-again).

## Plans as JSON

With `--json`, a command prints its plan, or what it did, as one JSON object on stdout. Its schema is
`schema/v1/plan.schema.json`, described in the [JSON contract](/reference/json/). The refused plan above:

```json title="marquee plan staging --release v1.0.0 --json"
{
  "v": 1,
  "command": "plan",
  "ok": false,
  "outcome": "refused",
  "facts": {
    "ring": "staging",
    "environment": "staging",
    "release": "v1.0.0",
    "line": "main",
    "running": null,
    "production": "v1.0.0"
  },
  "refusals": [
    {
      "gate": "approval",
      "says": "@bob isn't one of staging's approvers (@alice)."
    }
  ],
  "steps": [
    {
      "n": 1,
      "piece": "gate",
      "does": "Run the gate smoke",
      "run": "node scripts/smoke.mjs {ring} {tag}",
      "done": false
    },
    {
      "n": 2,
      "piece": "record",
      "does": "Record v1.0.0 in staging",
      "call": "/home/you/lib/record.json: a Deployment of v1.0.0 to staging, then its status: success",
      "done": false
    }
  ]
}
```

- `outcome` is one of the five above, and `ok` is false when it is `refused` or `failed`.
- `facts` holds what the plan stands on, in fields; the lines a person reads at the top are left out.
- Each step has `n`, `piece` and `does`, its `run` or `call`, a `note`, `done`, `skipped` when its switch is off, and
  `result` once it ran.
- `error` says which step failed, and what it said.

A command that stops before it has a plan prints an error instead, with the same exit code:

```json title="marquee plan qa --json"
{
  "v": 1,
  "ok": false,
  "error": {
    "code": "usage",
    "says": "There is no ring `qa`. The rings are `staging`, `production`."
  }
}
```

`usage`, `config` and `record` exit with 2; `refused` and `failed` with 1. Through `marquee mcp`, an agent's `plan`
tool answers with the same JSON as `marquee plan --json`: see the [agent skill](/agent-skill/).
