---
title: The five words
description: Line, release, ring, gate and flow-back, the five words Marquee's commands and config use, and the rule that every command plans first.
type: concepts
---

Marquee's commands and its config use five words. Each one names a thing you can point at on GitHub.

| Word          | Means                                                                                                | Example                                  |
| ------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| **Line**      | A branch releases are cut from. `main` is the main line; a release line is cut from a released tag.  | `main`, `release/0.4`, `release/1.x`     |
| **Release**   | A version tag, and a manifest naming every artifact built for it, on its GitHub Release.             | `v0.4.3` with its `manifest.json`        |
| **Ring**      | A place a release runs, ordered by audience: a server environment or a desktop channel.              | staging, beta, production                |
| **Gate**      | A command that answers yes or no, in JSON, before a change enters a line or a release enters a ring. | `ashlar check --json`, a smoke, approval |
| **Flow-back** | Making sure a fix is on both its line and `main`, checked so that no fix is lost.                    | a cherry-pick pull request               |

## Rings, not stages

A release moves through rings in order, and a ring holds servers and desktop channels together. The word "stage" is
left to Rehearse, Kurvball's tool for comparing a change with what production runs, which uses it for its review
page.

## Plan first

Every command builds a plan: a numbered list of steps, each with the exact command it runs or the API call it makes.
It prints the plan and acts only when you add `--yes`, and then it runs those same steps, in that order. In 0.1.0,
`status` and `plan` only read; the commands that act arrive from 0.2.0. Gates that
only read, such as whether you may approve, are checked while planning, so a plan that would be refused says so before
anything happens.
