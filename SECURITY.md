# Security

## Supported versions

The latest minor version of the latest major version gets security fixes. When a new minor version comes out, the one
before it stops getting them.

## Reporting a vulnerability

Write to [oss@kurvball.ca](mailto:oss@kurvball.ca), or, once the repository is public, report it privately through
GitHub: on the **Security** tab, choose **Report a vulnerability**. Don't open a public issue, a pull request or a
discussion for it.

Say:

- what an attacker can do, and what they need first;
- the steps to reproduce it, with the Marquee version, Node version and operating system;
- the smallest `marquee.yaml` and workflow that show it, if you have one.

Reproduce it yourself before you report it. An AI-generated report nobody has reproduced is closed (see
[AI_POLICY.md](AI_POLICY.md)).

## What to expect

1. The maintainer acknowledges the report within 3 business days, says whether it is taken as a vulnerability, and
   asks what's missing. With no answer after 6 business days, write to [oss@kurvball.ca](mailto:oss@kurvball.ca).
2. If it is one, the fix is made in private and released as a patch of the latest minor version.
3. The advisory is published with the release. It credits you, unless you'd rather it didn't.

Please keep it private until the advisory is published.

## Marquee runs a project's commands, with the access it is given

Marquee moves releases. It holds no key and stores no secret, but it acts with whatever access the person or the
workflow running it has:

- it runs every command `marquee.yaml` names (builds, gates, signing, smoke checks), as the project's own scripts;
- it calls GitHub through `gh` with the running identity's token, and pushes tags and branches with Git;
- in a release or promote workflow, the environment's secrets reach the commands that need them.

Marquee withholds the job's tokens (`GH_TOKEN`, `GITHUB_TOKEN`, `NODE_AUTH_TOKEN`, `NPM_TOKEN`, the Actions runtime and
OIDC tokens, and the npm user config that reads `NODE_AUTH_TOKEN`) from every command `marquee.yaml` names, and from the package manager's own scripts it runs (`pnpm pack`, Changesets'
version step): a build, a gate, a smoke command or a `prepack` script never sees them. Marquee uses them itself, through
`gh`, `git` and `npm`. So treat `marquee.yaml` as code, guard it with `CODEOWNERS`, and run the release, promote, hotfix and rollback
workflows only from protected branches and tags. The reusable checks workflow runs on `pull_request` and receives no
secret; never call a Marquee workflow from `pull_request_target`.

## Out of scope

| Report                                                                                | Why it is out of scope                                    |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| A command named in `marquee.yaml` that does harm when Marquee runs it                 | It is the project's own code, run as the project asked    |
| A secret printed by a project's own build, gate or smoke command                      | Marquee passes output through; keep secrets out of output |
| A release that was approved by someone in the ring's `approvers`                      | Approval is the project's control                         |
| Vulnerabilities in Node, pnpm, Git, `gh` or a dependency with no path through Marquee | Report them to that project                               |

A way to make Marquee run a command, push a ref, publish or reach a secret that the project's config and the running
identity don't allow is in scope, and so is a plan that hides a step `--yes` then takes.
