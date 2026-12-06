---
title: Preview each pull request
description: Give each pull request its own preview on Fly, at its own address until it merges or closes, built from its head with the secrets of the ring before production, recorded as a Deployment, then taken down.
type: guides
---

A preview is the change running somewhere a person can open it, before it merges. `marquee preview` gives each pull
request its own Fly app, at `https://<app>.fly.dev/`, built from the pull request's head and given the secrets of the
ring that previews. GitHub shows it on the pull request as a Deployment, with its address. When the pull request
merges or closes, the app is taken down and the Deployment marked inactive.

## Set up Fly once

Previews need a Fly organization and a token that can make and destroy apps in it. Do this once, as the person who
owns the Fly account:

1. Create the organization the previews live in, or use your personal one. Note its slug: `fly orgs list` shows it.
2. Create an org token for it, which can make and destroy apps in that organization only:

   ```sh title="Terminal"
   fly tokens create org --org acme --name marquee-previews
   ```

3. Add the token to the repository as the secret `FLY_API_TOKEN`: Settings, Secrets and variables, Actions.
4. Create a GitHub environment for the previews, such as `previews`, and add the secrets each preview app needs to
   it: Settings, Environments.

A deploy token, `fly tokens create deploy`, can't make a new app, so it doesn't work for previews.

## Describe the previews

A `fly` target names the organization and each pull request's app, with `{number}` filled in. The ring that
previews, usually the one before production, names the target in `previews`:

```yaml title="marquee.yaml"
targets:
  previews:
    adapter: fly
    org: acme
    app: 'acme-pr-{number}'
    config: fly.toml
    custody: previews
    secrets: [DATABASE_URL, SESSION_KEY]
    smoke: 'curl -fsS {url}healthz'
rings:
  staging: { previews: previews }
  production: { after: staging }
custody:
  previews: { adapter: github-environment, environment: previews }
```

- **`config`** is the app's `fly.toml`. Fly builds the image it describes on its own builders, so the runner needs no
  Docker. Its `app` line is replaced by each pull request's app.
- **`secrets`** are the names, from the custody, that each preview app gets before it deploys. Marquee hands their
  values to `fly secrets import` on stdin, each in its `"""` form so Fly keeps it as given, and prints none. A value
  that holds `"""` or a carriage return is refused, and so is a token Marquee withholds, such as `GH_TOKEN`.
- **`smoke`** runs once the preview deploys, with `{url}` its address.

The app's name is global on Fly: `acme-pr-12` must be free, and at most 63 characters. Marquee takes an app with
that name in the organization for the pull request's own, so keep the pattern for previews only.

A preview runs the pull request's code with the custody's secrets, before anyone reviews it, at an address anyone
can open. Give the previews secrets of their own, such as a staging database's, never production's.

The custody's environment is the one the job runs in. Keep it apart from the rings': GitHub records a Deployment of
each job that runs in an environment, and its success marks the ring's own Deployments there inactive, so the ring
would read as running nothing. Marquee refuses a job that runs in a ring's environment.

## Call the workflow

`marquee-preview.yml` brings the preview up on each push to a pull request, and takes it down when the pull request
closes, merged or not:

```yaml title=".github/workflows/preview.yml"
on:
  pull_request:
    types: [opened, synchronize, reopened, closed]
jobs:
  preview:
    permissions: { contents: read, deployments: write, pull-requests: read }
    uses: kurvball/marquee/.github/workflows/marquee-preview.yml@<sha> # v1.1.0
    with:
      environment: previews
    secrets: inherit
```

`environment` is the GitHub environment whose secrets the custody names. A pull request from a fork or from
Dependabot gets no preview: it runs with no secrets.

## What each push does

`marquee preview 12 --yes` runs this plan, and `marquee preview 12` prints it without doing anything:

1. `fly apps create acme-pr-12 --org acme`, unless the app is there.
2. `fly secrets import --app acme-pr-12 --stage`, the custody's secrets on stdin.
3. The Deployment of an earlier commit marked inactive, when there is one, since the app is about to change.
4. `fly deploy --app acme-pr-12 --config fly.toml --remote-only --ha=false`, with the image labelled after the
   pull request and its commit, and `MARQUEE_PULL_REQUEST` and `MARQUEE_COMMIT` in the app's environment.
5. The smoke command, at `https://acme-pr-12.fly.dev/`.
6. A Deployment of the commit in the environment `staging/acme-pr-12`, task `marquee:preview`, its status giving the
   address.

When the deploy or the smoke fails, the job fails and no Deployment is live, so the pull request shows no preview
until a push brings one up.

`marquee preview 12 --down --yes` runs `fly apps destroy acme-pr-12 --yes`, then marks the Deployment inactive. With
nothing left to take down, it has nothing to do.

Without `FLY_API_TOKEN`, Marquee plans the preview as if the app were new, and `--yes` refuses before anything runs.
With it, the plan first asks Fly which apps the organization holds, so a token Fly turns away is refused there.

## What it leaves behind

- **One machine per preview,** from `--ha=false`, at the size `fly.toml` gives. Set `auto_stop_machines` in
  `fly.toml` so a preview nobody opens costs nothing.
- **One GitHub environment per pull request,** `staging/acme-pr-12`, which GitHub keeps in the repository's settings
  after the Deployment is inactive. Delete old ones there when the list grows.
