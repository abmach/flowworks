# Project Notebook

Durable, curated context for this project.

## Durable context

- [Context](context.md) — purpose, scope, architecture, and relationships.
- [Glossary](glossary.md) — canonical terms and discouraged aliases.
- [Principles](principles.md) — rules that constrain future work.
- [Decisions](decisions/) — durable choices and their rationale.
  - [0001 — Hand-rolled CDP layer](decisions/0001-hand-rolled-cdp.md) — Playwright replaced by src/cdp.ts so the CLI compiles standalone.
  - [0002 — --hidden runs off-screen headed](decisions/0002-hidden-offscreen-window.md) — headed off-screen window instead of headless, which Google's risk engine rejects for 2K upscales.
  - [0003 — Download the generated original in-page](decisions/0003-download-generated-original.md) — generate at the requested resolution where offered (Nano Banana 3); fetch asb tile originals in-page; SPrCad upscale only for 2K on 1K-native models.
  - [0004 — Hand-rolled local MCP server over stdio](decisions/0004-hand-rolled-mcp.md) — stdio JSON-RPC in the same binary; no MCP SDK, no remote serving.
- [System behavior](system.md) — current shipped capabilities and contracts.
- [Technical choices](stack.md) — current stack and architecture.

## Transient work

- [Change Briefs](work/) — scope being shaped or implemented. Promote durable consequences and remove settled briefs.