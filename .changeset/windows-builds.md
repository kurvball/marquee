---
'@kurvball/marquee': minor
---

Windows desktop builds run on hosted Windows runners, unsigned when there is no Authenticode certificate: `marquee-desktop.yml`'s build job now runs every step in bash, so `build`, `sign` and Marquee's own commands are the same on Windows as elsewhere. On every target, right after the build and before anything signs it, Marquee refuses a built file whose name GitHub would change as a Release asset, such as electron-builder's default `Fixture Setup 1.0.0.exe`, since the feed would then name a file the Release doesn't hold. A feed now holds, beside each file `latest.yml` names, the files whose names extend it, such as its `.blockmap` and a signature, so electron-updater can download only the blocks that changed. The desktop guide has a Windows section, and the fixture app builds `windows-x64` with NSIS on `windows-2025`, its feed read by electron-updater's own NSIS updater.
