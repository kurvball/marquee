---
'@kurvball/marquee': patch
---

Marquee's contract scenarios for `status`, `release`, `plan`, `check` and `init` are marked `contract: true`, with Rehearse 1.12.0: a change to what one of those commands prints with `--json` now needs an announcement even when the same pull request edits the scenario, adds a set-aside rule, or removes it.

```announce
rehearse: contracts/status.rehearse.yaml
rehearse: contracts/release.rehearse.yaml
rehearse: contracts/plan.rehearse.yaml
rehearse: contracts/check.rehearse.yaml
rehearse: contracts/init.rehearse.yaml
```
