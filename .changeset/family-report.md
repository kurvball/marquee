---
'@kurvball/marquee': minor
---

The family report: `marquee report` composes every gate's answer into one comment on the pull request, updated in place, and one check run (`Marquee` by default) whose annotations land on their lines, with previews first and details shortened within GitHub's limits. It runs the gates at `pr` or reads what `marquee check --json` printed, and needs no ring, line or release, so a project can adopt it alone. The reusable `marquee-report.yml` runs it on a pull request.
