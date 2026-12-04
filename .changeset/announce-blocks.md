---
'@kurvball/marquee': patch
---

`marquee version` leaves a changeset's `announce` blocks out of the changelog, and release notes leave them out too, as the family's changeset reference says: the block names what a change means to change for tools such as Rehearse, which reads the same changesets with `--announce-from changesets`.
