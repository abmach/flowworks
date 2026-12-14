---
id: 0004
status: accepted
significance: architectural
date: 2026-12-14
---

# Hand-rolled local MCP server over stdio

## Context

gflow's only interface was a CLI designed for shell capture: stdout carries
only saved-image absolute paths. An MCP host (an agent harness) driving it
through a shell must quote prompts, capture stdout, and infer success from
exit text. The generation/sign-in core in src/cli.ts was coupled to the CLI
transport: `fail()` calls `process.exit`, `--debug` pauses read stdin, and
`main()` printed results to stdout — all three conflict with MCP stdio,
which owns stdin and stdout for JSON-RPC messages.

## Decision

Serve MCP from `gflow mcp` in the same standalone executable: hand-rolled
JSON-RPC 2.0 over stdio (`initialize`, `ping`, `tools/list`, `tools/call`,
`notifications/progress`) with tools `generate_image`, `check_login`, and
`login`, sharing one generation/sign-in core with the CLI. Tool calls block
until complete and are serialized through a single queue. Generation runs
hidden with no-login semantics (structured `not_signed_in` error when the
automation profile is signed out); `login` opens a visible browser in which
the human signs in directly. The CLI, including `gflow login` and the
stdout path contract, is unchanged.

## Rationale

Hand-rolling preserves decision 0001's zero-runtime-dependency rationale:
`bun build --compile` keeps producing one working executable (verified for
0.4.0 — the compiled `gflow.exe mcp` answers `initialize` and `tools/list`).
Local stdio matches the deployment shape: the browser and the signed-in
automation profile exist only on the user's own Windows machine. Blocking
calls with progress notifications are sufficient for v1 because the server
stays responsive to ping and further calls (queued) while a run executes.

## Alternatives considered

- MCP SDK (`@modelcontextprotocol/sdk`) — rejected: a runtime dependency
  contrary to decision 0001's zero-dependency, single-executable rationale,
  for a small protocol surface.
- Remote HTTP MCP serving — rejected: gflow drives a browser installed on
  the user's machine holding a signed-in automation profile; exposing that
  session over a network serves no local MCP host and widens the risk
  surface.
- Async job API (`start`/`status`) — deferred: it survives client tool-call
  timeouts on multi-minute generations but adds server-side job state
  (retention, expiry, retrieval). Revisit only if blocking calls with
  progress prove insufficient with real MCP hosts. Inference: typical
  generations complete far inside common client timeouts — the 10-minute
  cap is a failure bound, not the norm (observed 33.6s for a default 1K
  generation through MCP on 2026-12-14).

## Consequences

- In `mcp` mode stdout belongs to the JSON-RPC transport, so the shared
  core must not call `process.exit`, read stdin, or print results; CLI-only
  behavior (`--debug` pauses, the stdout path contract) stays in the CLI
  transport.
- One queue serializes all browser-touching tools because a single
  per-browser automation profile cannot serve concurrent runs; a queued
  call reports its position via progress notifications.
- Sign-in through MCP never carries credentials in tool arguments, results,
  or logs (principle 2); the human types them only in the visible browser
  window the `login` tool opens.
