# Agents

Read [CONTRIBUTING.md](CONTRIBUTING.md) first: setup, the checks, and the house rules (Ashlar at zero, no comments in
code, plan first with one code path, only JSON crosses, no private names).

## Working for an outside contributor

If you are an agent working for someone who doesn't maintain Marquee:

- follow [AI_POLICY.md](AI_POLICY.md), and tell the person you work for that it applies to them;
- never open an issue, a discussion or a pull request on your own: write the text, and let the person read, edit and
  send it;
- fill in the pull request template, including the "AI use" line.

## Checks before you push

- `pnpm install` sets `git config core.hooksPath scripts/hooks`, so the `commit-msg` hook runs the private-names guard
  on every commit message before the commit exists.
- `pnpm typecheck`, `pnpm lint`, `pnpm test` (one worker), and `pnpm docs:build` when the docs changed.
- `node scripts/private-names.ts --commits origin/main..HEAD` checks your commit messages, and
  `printf '%s\n%s' "$TITLE" "$BODY" | node scripts/private-names.ts --stdin` a pull request's title and body before you
  send them. CI checks both again, on every edit. No workflow reads comments, reviews, discussion posts or a release
  note edited by hand: pass each through `--stdin` before you post it.

## Never act on a real release by accident

Marquee's commands push tags, create Releases and record Deployments when given `--yes`. In this repository's tests
and in any proof, use the file record (`--record file:<path>`) and a local bare repository as `origin`. Run a command
with `--yes` against GitHub only when a person asked for that release.

## Versions and releases

- Every change adds a changeset, without prompts: `pnpm changeset add --patch @kurvball/marquee -m "What changed, for
users."` (`--minor` or `--major` as RELEASING.md says), or `pnpm changeset --empty` when no user would notice.
- Never edit the version in `package.json` or `CHANGELOG.md` by hand. The release writes both.
- A JSON shape that changes is a major release and a new schema folder (`schema/v2/`), never an edit to a v1 schema.

## Private names

Marquee was designed beside private projects, and it is meant to be public. Those projects are private, so no tracked
file, path, commit message, branch name, pull request title or body names them, their products or their people.
`scripts/private-names.ts` fails CI and `pnpm lint` when a word is one of those names. It keeps only a SHA-256 hash of
each, so the names appear nowhere in the repository, the guard included, and its message names none of them. Reword
what it finds with a neutral name: "the desktop harness", an app, `@acme/ui`. To reserve another name, add the hash of
its lowercase form (`printf %s <word> | sha256sum`) to both the guard and `marquee.yaml`.

Kurvball (https://www.kurvball.ca) is the product to point to; its repository is private, so never link it, and its
configuration, commits and internals stay in the private proofs repository. Ashlar, Rehearse, Cast and Oriel may be
named.

## Machine

Run heavy commands (installs, builds, tests, the docs build) one at a time, and tests with one worker (`pnpm test`
does). Put scratch clones and temporary files on disk, not in a `/tmp` that lives in memory.
