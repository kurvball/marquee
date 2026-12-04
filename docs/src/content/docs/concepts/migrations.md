---
title: Migrations
description: How Marquee tells a migration that only adds from one that takes away, refuses to promote a contract past a release that still needs what it removes, refuses to roll back over one, and checks a desktop app's local store both ways.
type: concepts
---

A release with migrations changes data that the release before it may still read. Marquee lets it through when the
older release can keep working: a migration that **expands** the schema can ship any time, and one that
**contracts** it can ship only once nothing older than it needs still runs.

## Expand, contract, or unknown

Marquee reads each migration by name, with its checksum, from a folder of `.sql` files or from a JSON list of them,
and sorts it:

- **expand:** every statement only adds: a new table, a nullable column, an index, a grant; and anything done to a
  table, function or schema the same migration creates (not one it only creates `if not exists`);
- **contract:** a statement takes something away or changes it under the release before: a drop, a rename, a type
  change, `SET NOT NULL`, a truncate;
- **unknown:** Marquee can't tell, and says why: a constraint or unique index added to an existing table, or one
  dropped (the release before may lean on it, as an `ON CONFLICT` does), a trigger or policy, row-level security, a `NOT NULL` column with no default, a `DO` block, a `CREATE OR REPLACE`. Each can
  reject or hide what the release before writes and reads.

When the reading is wrong, declare the kind, in the file or in `marquee.yaml`:

```sql title="migrations/0042_drop_legacy_ids.sql"
-- marquee: contract needs 2.4.0
alter table sessions drop column legacy_id;
```

```yaml title="marquee.yaml"
units:
  db:
    kind: migrations
    dir: migrations
    kinds: { 0042_drop_legacy_ids: contract }
    needs: { 0042_drop_legacy_ids: 2.4.0 }
```

`needs` is the oldest release the contract is safe with: every release from it on stopped using what it removes.

## The gate

- **At the release,** a new migration Marquee can't read is refused until its kind is declared. New means not in
  the release before on the line, or, for the first on a line, not in the release production runs.
- **At each promotion,** a contract with no `needs` is refused, and so is one while a ring, or an open release line,
  still runs a release older than it needs. A line stays open until its branch is deleted, so close a line once
  production has left it. Marquee compares with what the ring ran before, or the release before on
  the line; the first release that records any migration counts as the baseline, so adding a `migrations` unit to a project that
  already has some judges only the ones after.
- **At a rollback,** going back over a contract, or a migration whose kind is unknown, is refused: the older release
  may not run on today's schema, so the fix ships forward.

A `migrations` unit can also name `order-check`, a command that applies the new migrations in both orders, and
`previous-check`, a command that runs the release before's tests on the new schema. The release runs both.

## A desktop app's local store

An app that keeps its data on the user's machine has the same problem without a database server. A `store` unit
keeps a sample store with each release, and runs its `check` command with the release before's sample and this one's.
The command opens each with the other release's build; fetching the release before's build is its job:

```yaml title="marquee.yaml"
units:
  events:
    kind: store
    sample: test/fixtures/events.db
    check: node scripts/both-ways.mjs {previous} {current}
```

The release fails when the check does, so a downgrade, or a rollback, never meets a store it can't read. The first
release that keeps a sample has nothing to compare with, and says so.
