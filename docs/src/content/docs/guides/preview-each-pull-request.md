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

To preview only the pull requests that change some paths, keep `closed` out of the workflow that has `paths`, and
take previews down from a second one on `closed` alone, with no `paths`. GitHub filters the `closed` event by `paths`
too, so a pull request whose last push no longer changes those paths would keep its preview. Taking a preview down
needs only `FLY_API_TOKEN`, so that workflow needs no `environment`, and with no preview to take down, it has nothing
to do.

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

## Take answers on the preview

Someone who tries the preview can say It works or It doesn't, with their name and a note, and the answer lands on the
pull request: one comment, updated in place, with a table for people and a JSON block for programs. They need no
GitHub account.

1. Name an app for the answers relay, one for the repository, in the `fly` target:

   ```yaml title="marquee.yaml"
   targets:
     previews: { adapter: fly, org: acme, app: 'acme-pr-{number}', answers: acme-answers }
   rings:
     staging: { previews: previews }
   ```

2. Add the repository secret `MARQUEE_ANSWERS_TOKEN`: a fine-grained personal access token with access to this
   repository only, and the permissions Pull requests: read and write, and Deployments: read. The relay writes each
   answer with it, so the comment shows the token's owner as its author.
3. Load the bar in the preview's pages. Each preview app gets `MARQUEE_ANSWERS`, the bar's address, as an environment
   variable and as a build argument, and production gets none. Add the script tag only when it is set:

   ```html title="index.html"
   <script src="https://acme-answers.fly.dev/answers.js" async></script>
   ```

`marquee preview` keeps the relay at its own version: it asks `https://acme-answers.fly.dev/version` which version
runs there, and when it isn't this one, it makes the app if it must, gives it `MARQUEE_ANSWERS_TOKEN`, and deploys
the relay from `.marquee/answers/acme-answers/`, which it writes. The relay is a small Node server that ships in
Marquee's package. It keeps nothing: the pull request's comment is where the answers live. It also redeploys when the
previews or the repository it serves change. To give it a new token, change the secret, then
`fly apps destroy acme-answers`: the next preview makes it again with the new one.

The relay runs on one machine, as `marquee preview` deploys it: scaling it to more would let two answers given at once
overwrite each other.

The bar is a button in the page's corner, "Does it work?", in its own shadow root, so the page's styles don't reach
it. It remembers the name in the browser.

### What lands on the pull request

The relay finds the comment it wrote, whose body starts with `<!-- marquee-answers -->`, or writes it, and adds the
answer:

| Who        | Says          | On        | When                 | Note                                       |
| ---------- | ------------- | --------- | -------------------- | ------------------------------------------ |
| Sam Rivera | ✅ It works   | `9c1f0e2` | 2026-12-06 14:02 UTC |                                            |
| Noor       | ❌ It doesn't | `9c1f0e2` | 2026-12-06 14:05 UTC | The total stays at zero after I add a pen. |

Below the table, a `json` block holds the same answers, as
[Answers from a preview](/reference/json/#answers-from-a-preview) describes. A program reads them from the pull
request's comments: the one the relay's token wrote whose body starts with `<!-- marquee-answers -->`, then the first
`json` block in it. Anyone who can comment can write the same marker, so check the author. Each
answer says who gave it, as `{ "kind": "teammate", "name": "Sam Rivera" }`, and the commit the preview ran.

### What the relay refuses

- An answer from any page but a preview's own, `https://acme-pr-<n>.fly.dev`.
- An answer without a name, or with a note over 500 characters.
- An answer once the pull request is closed or merged, the 51st on one pull request, and one that would make the
  comment longer than GitHub takes.
- More than 30 answers in an hour from one address, and more than 300 in an hour in all.

Names are what each person typed: the relay checks none. The table escapes links, headings and mentions, so what
someone types stays text.

## Serve Rehearse's stage beside the preview

[Rehearse](https://rehearse.kurvball.ca/)'s Action writes a static copy of its stage, what each scenario observed on
the pull request and on its base, and uploads it as the artifact `rehearse-stage`. A `fly` target with `folder`
serves a folder like it at an address of its own, each pull request's, with the answers bar in its pages.

1. Add a target that names the folder, beside the app's, in the same ring:

   ```yaml title="marquee.yaml"
   targets:
     previews: { adapter: fly, org: acme, app: 'acme-pr-{number}', answers: acme-answers }
     stage: { adapter: fly, org: acme, app: 'acme-stage-{number}', folder: stage, answers: acme-answers }
   rings:
     staging: { previews: [previews, stage] }
   ```

2. Run Rehearse first in the workflow, with `preview-url` at the stage's address, and download its artifact into the
   folder:

   ```yaml title=".github/workflows/preview.yml"
   jobs:
     rehearse:
       if: github.event.action != 'closed'
       runs-on: ubuntu-latest
       permissions: { contents: read, pull-requests: write }
       steps:
         - uses: actions/checkout@<sha> # v7
           with: { fetch-depth: 0 }
         - uses: pnpm/action-setup@<sha> # v6
         - uses: actions/setup-node@<sha> # v7
           with: { node-version: 24, cache: pnpm }
         - run: pnpm install --frozen-lockfile
         - uses: kurvball/rehearse@<sha> # v1
           with:
             preview-url: https://acme-stage-{number}.fly.dev/
     preview:
       needs: rehearse
       if: ${{ !cancelled() }}
       permissions: { contents: read, deployments: write, pull-requests: read }
       uses: kurvball/marquee/.github/workflows/marquee-preview.yml@<sha> # v1.1.0
       with:
         environment: previews
         artifact: rehearse-stage
         artifact-path: stage
       secrets: inherit
   ```

   `!cancelled()` lets the preview job run when the pull request closes, which Rehearse skips, so the stage goes down
   with the app.

For each push, `marquee preview` copies the folder into `.marquee/site/acme-stage-12/`, with a Dockerfile, a `fly.toml`
and Marquee's static server, and deploys that to `acme-stage-12`, which it makes and takes down as it does the app's.
It copies no symbolic link inside the folder, and no file or folder whose name starts with a dot. The server serves
the folder's files as they are, sends `/data` to `/data/`, answers nothing outside the folder, and puts the answers
bar's script before the end of each HTML page. A folder target takes no `config` and no `secrets`: what it serves is
public.

When Rehearse wrote no copy, the download finds no artifact and the job goes on: `marquee preview` skips the stage,
which stays as it was, and brings the app's preview up. It refuses a folder that holds no `index.html`, the page Fly's
health check opens, and one that holds `.marquee/`, such as `.`.

## What it leaves behind

- **One machine per preview,** from `--ha=false`, at the size `fly.toml` gives. Set `auto_stop_machines` in
  `fly.toml` so a preview nobody opens costs nothing.
- **The answers relay,** one machine that stops when no one answers. It stays up when a preview goes down.
- **`.marquee/site/` and `.marquee/answers/`** in the checkout, the folders Marquee deploys. Keep `.marquee/` out of
  git.
- **One GitHub environment per pull request,** `staging/acme-pr-12`, which GitHub keeps in the repository's settings
  after the Deployment is inactive. Delete old ones there when the list grows.
