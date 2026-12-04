---
title: Flow-back
description: How Marquee makes sure no fix is lost between a release line and main, the four rules its flow-back gate follows, and how to mark a fix that main doesn't need.
type: concepts
---

A fix that ships on a release line must also be on `main`, or the next release from `main` would undo it. Marquee
checks this at every release and every promotion: the **flow-back gate** refuses a release that lacks a fix any ring's
release already has, production's above all.

## The rules

The gate compares the release with each release a ring runs, along that release's first parents, and asks of each
commit the release lacks whether its fix is there anyway:

1. **Version commits don't count:** a commit whose message starts `Version Packages`, and a merge that brings only
   such commits.
2. **A merged pull request is one fix.** It is there when the release holds a commit whose
   `(cherry picked from commit …)` trailer names the merge, or when every commit it brought is there.
3. **A commit is there** when the release holds it, holds a commit whose trailer names it, holds the commit its own
   trailer names, or holds one with the same patch. The trailer covers a pick whose conflicts changed its patch.
4. **By hand:** a commit with a `Marquee-Ported: <sha>` trailer covers that fix; one with
   `Marquee-Not-Needed: <sha> <why>` declares that this line doesn't need it. The reason, after the sha, goes into
   the release notes.

Marquee's own picks use `git cherry-pick -x`, so rules 2 and 3 hold without anyone writing a trailer.

## Which releases are compared

A release from `main` is compared with what every ring runs, on every line: a library's `release/1.x` patches
included. A release from a line is compared only with releases from that same line; it takes patches, never `main`'s
work.

## When `main` doesn't need a fix

A fix on `release/1.x` may touch code `main` has already rewritten. Say so on `main`, in an empty commit or the commit
that replaced it:

```text title="Commit message"
Drop the 1.x date parser fix

Marquee-Not-Needed: 3c4d5e6f7a8b main parses dates with the new reader
```

The release's notes list each fix left behind this way under "Not brought over", with its reason.
