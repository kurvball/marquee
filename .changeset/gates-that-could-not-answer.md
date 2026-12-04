---
'@kurvball/marquee': patch
---

A gate that exits with anything but 0 or 1 couldn't answer: `marquee check` shows the summary of the answer it printed, or its error's `says`, and checks nothing against the gate answer's contract, and the family report marks its row ⚠️ and counts it apart ("1 of 3 gates fail, 1 couldn't answer").
