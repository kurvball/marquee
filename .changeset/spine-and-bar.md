---
'@kurvball/marquee': minor
---

Marquee's first version reads the record and plans. `marquee status` says what runs in each ring, which release production runs and where Marquee read it (a Deployment, the latest Release, or the highest tag on `main`), and the open release lines; a library keeps one production per line. `marquee plan <ring>` prints, step by step, what moving a release into that ring would do, and every gate that refuses it, and changes nothing. `marquee.yaml` is checked against `schema/v1/config.schema.json`, and each problem is said in plain words.
