---
title: Run the jobs on your own runners
description: Run Marquee's checks, releases, previews and docs on a runner of your own, such as a self-hosted Linux machine for a private repository, and keep every build that signs on GitHub's hosted runners, which are thrown away after each job.
type: guides
---

GitHub's hosted runners bill a private repository by the minute. A self-hosted Linux machine runs the same jobs for
the cost of the machine. Every reusable workflow but `marquee-desktop.yml` takes `runs-on`, the runner its jobs run
on, and keeps `ubuntu-latest` when you pass none, so a caller that passes nothing runs where it always did.
`runs-on` is new in 1.2.0: pin the workflows to that version or later to pass it.

## Name the runner

Pass the runner's label, a JSON list of labels, or a runner group:

```yaml title=".github/workflows/ci.yml"
on: pull_request
jobs:
  checks:
    permissions: { contents: read }
    uses: kurvball/marquee/.github/workflows/marquee-checks.yml@<sha> # v1.2.0
    with:
      runs-on: '["self-hosted", "linux", "x64"]'
```

| `runs-on`                    | Runs on                                                |
| ---------------------------- | ------------------------------------------------------ |
| `ubuntu-latest`, the default | GitHub's hosted Ubuntu runner                          |
| `linux-box`                  | A runner with that label                               |
| `'["self-hosted", "linux"]'` | A runner with every one of those labels                |
| `'{ "group": "builds" }'`    | A runner in that group, which your org's settings name |

A value that starts with `[` or `{` is read as JSON, and anything else as one label. An empty one, such as an unset
variable's, is `ubuntu-latest`. `marquee-docs.yml` runs its build
and its Pages deploy there, and every other workflow runs its one job there.

## What the runner needs

The workflows set up Node and pnpm themselves, and `marquee-preview.yml` installs `flyctl`. The runner needs what
GitHub's Ubuntu image already has:

- Linux, with bash, sh, Git, curl, and tar that reads xz;
- the GitHub CLI, `gh`, which Marquee reads and writes the record with.

## Keep the builds that sign on hosted runners

A build that signs holds the custody's secrets while it runs: a certificate, its password, a notarisation key.
`marquee-desktop.yml` gives each target's build every secret of the environment it runs in, whatever that target's
signing needs. Run those builds on GitHub's hosted runners: each job gets a fresh machine, thrown away when the job
ends, so nothing it wrote, a key file, a keychain, its environment, outlives it. A self-hosted runner keeps its disk
between jobs, and the next job on it, a pull request's among them, can read what a signing job left there.

`marquee-desktop.yml` builds each target on the runner its `targets` input names. Keep every one of them on a hosted
runner, `ubuntu-24.04`, `macos-latest` or `windows-latest`, the Linux target too, and let your own runner take the
checks, the report, the previews, the docs, and a release that doesn't publish through npm's trusted publishing. [Sign without one machine](/guides/sign-without-one-machine/)
says how the keys stay in custody.

## Keep trusted publishing on hosted runners

npm's trusted publishing, and the provenance it adds, work only on GitHub's hosted runners. Keep `marquee-release.yml`
on one while `NPM_PUBLISH` is on and its `npm-auth` is `trusted`, the default. Before anything is done,
`marquee release` and `marquee promote` refuse trusted publishing on a self-hosted runner, so a release doesn't stop
with its tag pushed and npm left out. A publish with a token, `npm-auth: token` or `marquee-promote.yml` at the last
ring, which always publishes with `NPM_TOKEN`, runs on your own runner too, without provenance: a package whose
`publishConfig` asks for provenance fails there. A release that publishes nothing to npm, such as an app's, runs
anywhere.

## Keep a self-hosted runner to private repositories

Whoever can open a pull request runs code on the runner its checks use. On a private repository, that is someone who
can already push. On a public one, it is anyone with a fork, so GitHub advises against self-hosted runners for public
repositories: keep those on its hosted runners.

The release, promote and rollback jobs push tags and record Deployments with a token that can write, and hold
`NPM_TOKEN` when they publish with one. The preview job holds `FLY_API_TOKEN`, `MARQUEE_ANSWERS_TOKEN` and every secret
of its environment. On a machine that also runs pull requests, give those jobs a runner group of their own, or an
ephemeral runner (`./config.sh --ephemeral`), which takes one job and is gone.
