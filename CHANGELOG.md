# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- README documents the MCP launch forms: compiled binary, or Bun/Node ≥ 22 from a checkout (there is no npm package, so no `npx`/`bunx` form).

### Changed
- Renamed the project from gflow to flowworks (command, binary, and package name). Data now lives in `~/.flowworks/`; the browser override env var is `FLOWWORKS_BROWSER`.

## [0.4.0] — 2026-12-14

### Added
- `gflow mcp` runs a local MCP server over stdio in the same standalone binary (no new dependencies): `generate_image` (same options/defaults as the CLI flags, saved-file paths in structured results, optional inline images via `return_image`), `check_login`, and `login` (visible browser; credentials are typed only there). Generation runs hidden, calls are serialized, and a signed-out profile returns a `not_signed_in` error instead of opening a window.

## [0.3.0] — 2026-12-11

### Added
- `--thinking <low|medium|high>` sets the thinking level where the model offers one (Nano Banana 3 and 2.1; ignored with a warning on 2 Lite, which has none). Unset leaves Flow's per-model default untouched.

### Changed
- Default model is now Nano Banana 3, Flow's new flagship and default. Flow removed Nano Banana Pro from the model menu in the same redesign; `--model "Nano Banana Pro"` is accepted as an alias for Nano Banana 3 (and `--model "Nano Banana 2"` still maps to Nano Banana 2.1), so existing scripts keep working.
- `--scale` now selects the generation resolution where the model exposes it: Nano Banana 3 generates natively at 1K or 2K, and the saved file is the generated original. On Nano Banana 2.1 / 2 Lite (native 1K), `--scale 2k` upscales via the Download menu as before.

### Fixed
- Google Flow's Dec 2026 redesign broke gflow end-to-end: the settings chip's default model, the aspect-ratio radio group (now an `Aspect ratio:` dropdown), and the tile `<img>` URLs (now session-bound asb proxy URLs, fetched in-page as JPEG at native size; the old signed CDN URLs and menu native downloads no longer work). Verified end-to-end on the live UI at 1K and 2K, across Nano Banana 3, 2.1, and 2 Lite, including `--ref` references and `--count 2`.

## [0.2.3] — 2026-10-10

### Fixed
- Policy-blocked generations fail fast with the reason instead of hanging. Flow can refuse a
  prompt outright — "Failed: This prompt might violate our policies…" (a filter with known false
  positives on ordinary portrait/people prompts) — and then no image tile ever appears. gflow
  polled only for tiles, so every refusal meant a silent 10-minute wait ending in a misleading
  `timed out: only 0 of N images appeared`. The generation wait now also detects Flow's refusal
  notice, a progress counter that disappears before all images exist, and a counter stalled for
  3 minutes, and reports which happened — quoting Flow's own wording when it gave one.

## [0.2.2] — 2026-10-07

### Added
- Auto sign-in during generation runs: when the saved Google session is missing,
  `--hidden` runs now reopen the browser visibly for sign-in and continue hidden
  afterwards instead of failing with "run `gflow login` once first".
- `--no-login` opts a hidden run out of that recovery: it fails immediately when
  signed out (for unattended/cron runs, where a surprise window is worse than an error).

## [0.2.1] — 2026-10-07

### Fixed
- Model selection after Flow renamed "Nano Banana 2" to "Nano Banana 2.1": the default
  model now targets the new name, so the settings chip matches and the model-menu item
  resolves instead of timing out.
- Running under Node >= 22 (the README-documented fallback): Node's type stripping
  rejects accessibility modifiers on `#`-members, and `cdp.ts` had a redundant
  `private` on `#probe()`. Dropping the keyword changes no visibility semantics.

### Added
- `--model "Nano Banana 2"` is accepted as an alias for `Nano Banana 2.1`, so existing
  scripts that pass the pre-rename spelling keep working.
- The version now appears in `--help` output and via a new `--version, -v` flag,
  sourced from `package.json`.
