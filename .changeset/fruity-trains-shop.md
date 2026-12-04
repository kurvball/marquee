---
'@kurvball/marquee': patch
---

A gate that prints its own JSON, such as `rehearse compare --json`, is no longer reported as a broken gate answer because that JSON carries `"v": 1`: Marquee checks JSON against the gate answer's contract only when it also gives a `summary`.
