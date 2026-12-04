# Agents

Marquee is being built in phases; [docs/plans/v1.md](docs/plans/v1.md) is the plan. Phase 1 adds CONTRIBUTING and the
rest of this file.

## Private names

Marquee was designed beside private projects, and it is meant to be public. Those projects are private, so no tracked
file, path, commit message, branch name, pull request title or body names them, their products or their people.
`scripts/private-names.ts` fails CI when a word is one of those names. It keeps only a SHA-256 hash of each, so the
names appear nowhere in the repository, the guard included, and its message names none of them. Reword what it finds
with a neutral name: "the desktop harness", an app, `@acme/ui`. To reserve another name, add the hash of its lowercase
form (`printf %s <word> | sha256sum`).

Kurvball (https://www.kurvball.ca) is the product to point to; its repository is private, so never link it, and its
configuration, commits and internals stay in the private proofs repository. Ashlar, Rehearse, Cast and Oriel may be
named.

`git config core.hooksPath scripts/hooks` turns on the `commit-msg` hook, which runs the guard on every commit message
before the commit exists. Check a pull request's title and body before sending them:
`printf '%s\n%s' "$TITLE" "$BODY" | node scripts/private-names.ts --stdin`.

## Machine

Run heavy commands (installs, builds, tests, the docs build) one at a time, and tests with one worker. Put scratch
clones and temporary files on disk, not in `/tmp`.
