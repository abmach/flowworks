---
id: 0002
status: accepted
significance: architectural
date: 2026-12-11
---

# --hidden runs off-screen headed, never headless

## Context

Google's risk engine rejects 2K upscales from headless Chrome: reCAPTCHA
tokens minted headless score too low (PUBLIC_ERROR_UNUSUAL_ACTIVITY).

## Decision

--hidden launches a fully rendered headed window parked off-screen
(--window-position=-32000,-32000) with the Windows WS_EX_TOOLWINDOW style
removing it from the taskbar and alt-tab. If the session is missing it
reopens visibly for sign-in, then hides again (unless --no-login).

## Rationale

An A/B test on the same tile showed headed passing where headless failed
with otherwise identical fingerprints (README "How it works" §1; commit
de4468c "Replace --headless with --hidden").

## Alternatives considered

- Headless Chrome — rejected: Google's risk engine scores its tokens too low
  and rejects 2K upscales.

## Consequences

- A real window exists off-screen during hidden runs; closing all windows of
  the profile's browser is required before re-running after a zombie lock.
- Extended displays covering -32000,-32000 are an unrecorded edge case.
