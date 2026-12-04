---
title: The family report
description: One comment and one check per pull request, composed from every tool's gate answer, with annotations on their lines and previews first. It needs nothing else from Marquee.
type: guides
---

Each tool that checks a pull request answers with `--gate`, in the [gate answer](/concepts/gates/#the-gate-answer).
`marquee report` composes those answers into one place a reviewer reads, and one check a branch rule requires:

- **one comment** on the pull request, updated in place on every push: the verdict, the previews, a row per gate, and
  the details of each gate that failed, opened. A gate that exits with anything but 0 or 1 couldn't answer: its row
  is marked ⚠️, never as a verdict, with the summary it printed or its error's `says`;
- **one check run**, `Marquee` by default, that fails when a gate fails, with each annotation placed on its line of
  the diff.

## Adopt it alone

The report needs a `marquee.yaml` that lists the gates, and nothing else: no ring, no line, no release.

```yaml title="marquee.yaml"
gates:
  ashlar: { at: [pr], run: 'pnpm exec ashlar check --gate --since {base}' }
  rehearse:
    { at: [pr], run: 'pnpm exec rehearse compare --affected --base {base} --announce-from changesets --gate' }
```

```yaml title=".github/workflows/report.yml"
on:
  pull_request:
jobs:
  report:
    permissions: { contents: read, pull-requests: write, checks: write }
    uses: kurvball/marquee/.github/workflows/marquee-report.yml@<sha> # v0.8.0
```

Then require the `Marquee` check in the branch's rules. The job itself passes whenever it wrote the report: the check
run carries the verdict.

## Beside Rehearse's PR Action

Rehearse's PR Action, `kurvball/rehearse@v1.9.0`, runs the same comparison, and on its own posts its own comment and
job summary. With the family report, the `rehearse` gate above gives Rehearse its row. A project that keeps the Action
for its stage preview sets `comment: false`, so the family report stays the one comment on the pull request:

```yaml title=".github/workflows/rehearse.yml"
on:
  pull_request:
jobs:
  stage:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
      - uses: kurvball/rehearse@v1.9.0
        with:
          comment: false
          preview-url: https://previews.acme.dev/pr-{number}/
```

The gate's answer links a stage preview when its command passes `--preview <address>`, and the report shows that
link first.

## What it shows

- **Previews first:** a link with `kind: preview`, such as Rehearse's stage or Oriel's playground, sits under the
  verdict.
- **Annotations on their lines:** `error` becomes a failure, `warning` and `notice` stay as they are, and a finding
  about a whole file lands on its first line. GitHub shows the first 50 of each gate's most important first.
- **Within GitHub's limits:** details are shortened when the comment would pass GitHub's size, with every fence closed.

Locally, `marquee report` without `--yes` prints what it would write, and `--from check.json` reads the answers
`marquee check --json` printed instead of running the gates again.

A pull request from a fork runs with a read-only token, so the reusable workflow skips it: the report is for branches
of the repository itself.
