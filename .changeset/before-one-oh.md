---
'@kurvball/marquee': patch
---

Fixes found while writing the references for 1.0:

- **npm at the last ring.** In a project with rings and `NPM_PUBLISH` on, `marquee promote` into the last ring downloads the tarball from the release's GitHub Release, checks it against `SHA256SUMS`, and publishes it, with the same token or trusted publishing as `marquee release`. It skips a version npm already holds, and refuses up front a job with no credentials or a private package. Before, `--yes` stopped at that step. In a project with no rings, the step says `marquee release` publishes it. `marquee-promote.yml` and `marquee-rollback.yml` pass the `NPM_PUBLISH` variable and take an optional `NPM_TOKEN` secret.
- **Pages at the last ring** says that `marquee-docs.yml` deploys the docs, instead of stopping `--yes`.
- **`marquee rollback`** moves npm's dist-tag back with the job's token, which it had left out, and refuses up front a job with `NPM_PUBLISH` on and no token.
- **A Tauri feed's rollback** plans a pause for each channel that offers the release being left, and `--yes` refuses it as plan mode; before, the rollback planned nothing for the feed.
- **A release that stopped after its tag** pushes the tag on its next run, when origin doesn't have it or can't be asked.
- **The hotfix lane's picks** carry the picked commit's own dates, so the pick a plan shows is the one `--yes` pushes.
- **The version step** dates only the new section, says so when the changelog has no section for the version, and looks for the changelog's introduction only above the second section.
- The `image` unit's schema says what its build prints: `{"image", "digest"}`, as all of its output or its last line.
