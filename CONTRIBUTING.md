# Contributing to Marquee

Thank you for helping. This file says what is likely to be accepted, how to set up, the house rules, and how a change
gets merged. By taking part, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md) and the [AI policy](AI_POLICY.md).
For a security problem, don't open an issue: see [SECURITY.md](SECURITY.md).

## What is likely to be accepted

- A fix for a bug that has an issue, with a test that fails without it.
- A plan that differs from what `--yes` then does, shown with the plan and what happened.
- Docs that are wrong, unclear or missing.
- A new adapter, piece or command only after its issue is labelled `accepted`, and only with a second project that
  needs it. Marquee stays small on purpose: it moves releases between rings and keeps the record. Proposals that make it
  build, provision, host, evaluate flags, store secrets or watch metrics won't be taken.

## Before you write code

1. A question goes to [Discussions › Q&A](https://github.com/kurvball/marquee/discussions), and an idea to Discussions
   › Ideas. When the maintainer agrees with an idea, they open an issue labelled `accepted`.
2. A bug goes to the bug form, which labels it `needs-triage`.
3. To take an issue, say so on it. If nobody has replied within 7 days, it's yours.

A pull request links its bug or its accepted issue. Docs fixes and typos need no issue.

## How fast you'll hear back

- An issue or a pull request gets a first reply within 7 days.
- An issue labelled `needs-info` closes after 14 days without an answer; reopen it any time.
- A pull request closes after 30 days without a response to a review.
- A security report: see [SECURITY.md](SECURITY.md).

## Set up

You need Node 22.18 or later, Git, the GitHub CLI (`gh`), and pnpm (the version `packageManager` names in
`package.json`).

```sh
git clone https://github.com/kurvball/marquee.git
cd marquee
pnpm install
```

| Command           | What it does                                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `pnpm build`      | Builds `dist/`: JavaScript and type declarations.                                                                           |
| `pnpm test`       | Runs the tests with Vitest, one worker. No test reaches GitHub, npm or a cloud: they use the file record and local remotes. |
| `pnpm lint`       | Checks no file uses a reserved private name and no Ashlar baseline exists, then runs Prettier, oxlint and `ashlar check`.   |
| `pnpm typecheck`  | Runs `tsc --noEmit`.                                                                                                        |
| `pnpm smoke`      | Packs Marquee, installs the tarball in a fresh project and runs `marquee` there.                                            |
| `pnpm docs:build` | Builds the docs site, and fails on any warning or on any internal link or anchor that leads nowhere.                        |

All six pass before a pull request is merged, and CI runs them on Node 22 and 24.

To run Marquee from source, without a build: `node src/cli.ts help`. `pnpm install` also points Git at `scripts/hooks`,
whose `commit-msg` hook checks each commit message for reserved names before the commit exists.

## House rules

### Ashlar at zero

Marquee checks its own code with [Ashlar](https://github.com/kurvball/ashlar), and every rule holds at zero: there is
no `ashlar.baseline.json`, and CI fails if one appears. A pull request that breaks a rule fixes the code, never the
baseline.

### No comments in code

Ashlar's `no-comment` rule fails on any comment in code, tests included. If a line needs explaining, give it a better
name, or write a test that shows what it does. The reason for a change goes in its commit message and its pull request.

### Plan first, one code path

Every command that changes anything prints its plan and acts only on `--yes`, and `--yes` runs the plan's own steps.
A change never adds a step that runs without appearing in the plan. The tests compare the plan with what was done.

### Only JSON crosses

Marquee runs its gates as commands and reads their JSON; it never imports Ashlar, Rehearse, Cast or any other tool it
calls. A gate's JSON is recorded as it came.

What Marquee prints with `--json` is a contract too. The scenarios in `contracts/` run `status`, `release`, `plan`,
`check` and `init` on a fixed fixture, and Rehearse compares their JSON with the base on every pull request, as the
`rehearse` gate. The scenarios are marked `contract: true`, so editing one, or setting a field aside, doesn't excuse a
change. A change you meant says so in its changeset, below the summary:

````md title=".changeset/status-lines.md"
---
'@kurvball/marquee': minor
---

`marquee status --json` says when each line was cut, in `lines[].since`.

```announce
rehearse: contracts/status.rehearse.yaml
```
````

`pnpm exec rehearse compare --base origin/main --announce-from changesets 'contracts/**'` shows the comparison here.

### No private names

Marquee was designed beside private projects, and it is meant to be public. No file, path, commit message, branch
name, pull request title or body names them. The guard keeps only a SHA-256 hash of each name and fails CI when one
appears. [AGENTS.md](AGENTS.md) says how to check before you push.

### Docs in the same pull request

A change that users see, run or read changes the docs in the same pull request. A major change also adds its entry to
the next major's upgrade guide, in `docs/src/content/docs/upgrade/`; CI fails without it.

### Commit messages

Say what changed, in plain words, as one sentence. No prefixes such as `feat:`, and no ticket numbers. If the title
can't say why, the body does.

### Versions and the changelog

Every pull request that changes what a user sees adds a changeset: `pnpm changeset`, or without prompts
`pnpm changeset add --patch @kurvball/marquee -m "..."`. A change nobody would notice adds an empty one,
`pnpm changeset --empty`. CI fails a pull request that has neither. Never edit the version in `package.json` or
`CHANGELOG.md` by hand: the release does both. [RELEASING.md](RELEASING.md) says how a release goes and what counts as
breaking. Thank an outside contributor by handle in the changeset.

## Branches and pull requests

- One change per pull request, from its own branch off `main`, with the template filled in, CI green and a changeset.
- A pull request is merged with a merge commit: no squash and no rebase, so every commit keeps its message.
- "Allow edits by maintainers" stays on, so the maintainer can finish a branch.
