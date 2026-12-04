---
'@kurvball/marquee': minor
---

`marquee mcp` starts an MCP server on stdio for agents, by the family's MCP pattern: its tools `status` and `plan` answer with the same JSON as `--json`, with the command's schema as their output schema, change nothing, and write only the protocol on stdout. A refusal of the call is `isError`; a plan a gate refuses is a finding. The skill, `skill/marquee/SKILL.md`, ships in the package and on the docs site at `/SKILL.md`: read the status, read the plan, explain what refuses it, and leave `--yes` to a person. `marquee plan` takes `--input-commit` too.
