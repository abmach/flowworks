# Technical Choices

## Runtime

- Bun ≥ 1.4 — runtime, package manager, script runner, and compiler
  (bun build --compile produces the standalone flowworks executable).
- Node ≥ 22.18 is a fallback runtime for src/cli.ts (global WebSocket and
  default-on type stripping, which Node enabled unflagged in 22.18); no
  accessibility modifiers on #-members, which Node rejects.

## Language and dependencies

- TypeScript, ESM ("type": "module"). Zero runtime dependencies in package.json.

## Browser automation

- Hand-rolled Chrome DevTools Protocol client in src/cdp.ts over the global
  WebSocket API — no Playwright, no driver binaries.
- Any installed Chromium-based browser (Chrome, Edge, Brave, Chromium,
  Vivaldi, Opera); precedence: --browser flag, then FLOWWORKS_BROWSER env var,
  then first discovered.

## Platform

- Windows-first: profile/download paths and the download-crash workaround are
  Windows-specific. --hidden window-hiding uses PowerShell to set the
  WS_EX_TOOLWINDOW style; a no-op elsewhere.

## Architecture

- src/cli.ts owns the CLI and MCP (stdio JSON-RPC) transports over one
  shared generation/sign-in core, the Flow workflow and output contracts;
  src/cdp.ts owns browser discovery, launch, and the automation API surface
  cli.ts consumes. The MCP protocol surface (initialize, ping, tools/list,
  tools/call, progress notifications) is hand-rolled over stdin/stdout
  JSON-RPC — no MCP SDK dependency (decision 0004).
