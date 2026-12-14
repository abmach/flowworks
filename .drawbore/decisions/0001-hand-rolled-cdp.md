---
id: 0001
status: accepted
significance: architectural
date: 2026-12-11
---

# Replace Playwright with a hand-rolled CDP layer

## Context

gflow drives the user's installed Chromium-based browser against Google Flow.
It must also ship as a standalone compiled executable (bun build --compile).

## Decision

Drive the browser through a hand-rolled Chrome DevTools Protocol client
(src/cdp.ts) exposing only the Playwright-shaped Page/Locator surface gflow
uses, built on plain runtime APIs (child_process, fs, global WebSocket).

## Rationale

No Playwright and no driver binaries are downloaded or bundled, which is why
bun build --compile produces a working standalone executable (README line 18;
src/cdp.ts header; commit e58c483 "Replace Playwright with a hand-rolled CDP
layer; bun --compile works").

## Alternatives considered

- Playwright — rejected: driver binaries break the single-executable compile
  story (src/cdp.ts header).

## Consequences

- src/cdp.ts owns browser discovery, launch, and the automation API; gaps in
  that surface must be added there rather than reached for a framework.
- Runs under both Bun and Node ≥ 22 using only global/platform APIs.
