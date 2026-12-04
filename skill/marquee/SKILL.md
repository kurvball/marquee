---
name: marquee
description: Release a project with Marquee. Use in a repository with a marquee.yaml, or one whose workflows call kurvball/marquee, when asked what runs where, what a release or a promotion would do, why one was refused, how to ship a hotfix, or how to set Marquee up. Marquee's tools read; a person approves anything that moves.
---

# Marquee

Marquee releases a project through the rings it chooses. Every command plans first, prints each step and every gate
that refuses it, and acts only with `--yes`. You read plans; a person runs `--yes`.

## The loop

1. **Read what runs where.** The `status` tool, or `pnpm exec marquee status --json`: what each ring runs, which
   release production runs and where Marquee read it, and the open release lines.
2. **Read what a move would do.** The `plan` tool with `ring` (and `release` when it isn't the version file's), or
   `pnpm exec marquee plan <ring> --release <tag> --json`: the steps in order, each with its exact command or call,
   and every refusal with its gate and why.
3. **Explain the plan, and what refuses it.** A refusal names its gate: `approval`, `after`, `flow-back`,
   `migrations`, `range`, `channels`, `custody`, `plan-mode`. Say which, and what would clear it; never work around a
   gate.
4. **Leave acting to a person.** Hand them the command with `--yes`, and the plan you read. Don't run `--yes`
   yourself unless the person asked for that exact change in this conversation.

Both paths give the same JSON: the MCP tools answer with what the command prints with `--json`, and the schema in
`schema/v1/` describes it. An answer with `isError` is a refusal of the call itself (a ring that doesn't exist, a bad
argument); a plan with refusals is a finding, not an error.

## When to reach for which

- **"What's in production?"** `status`.
- **"Can v1.4.0 go to production?"** `plan` with `ring: production`, `release: v1.4.0`.
- **"Ship this fix to production now."** The hotfix lane: `pnpm exec marquee hotfix --pr <n>` plans the cut and the
  cherry-pick. Read it to the person; they run it with `--yes`, or label the pull request `hotfix`.
- **"Why was the release refused?"** `plan`, or `pnpm exec marquee release --json` for a release, and read
  `refusals`.
- **"Set Marquee up here."** `pnpm exec marquee init --json` reads `package.json` and the workflows: `facts.config`
  is the `marquee.yaml` it would write, and `facts.found` what each key takes over and what it leaves. Show both to
  the person; they run it with `--yes`.

## Rules

- Run Marquee through the package manager (`pnpm exec marquee`), never a bare `npx marquee`.
- Read `--json`, never the text a person reads.
- Never print or ask for a secret. Marquee reads secret names, never values, and so do you.
- Never change a changeset another person wrote, and never edit `CHANGELOG.md` or the version by hand: the release
  writes both.
