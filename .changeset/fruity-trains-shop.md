---
'@kurvball/marquee': patch
---

A gate that prints its own JSON, such as `rehearse compare --json`, is no longer reported as a broken gate answer because that JSON carries `"v": 1`. Marquee reads JSON as a gate answer when the gate's command passes `--gate`, when it gives a `summary`, or when it holds no field the answer doesn't know.
