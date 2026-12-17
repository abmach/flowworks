# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.7.0] — 2026-12-16

### Changed
- The browser now launches with `--disable-extensions`: the dedicated automation profile already excludes user-installed extensions, and this also keeps component or policy-installed extensions from interfering with a run.

## [0.6.0] — 2026-12-14

### Added
- Transparent-background images (Nano Banana 3 native transparency) now download as PNG instead of failing the JPEG-only check: the served format is sniffed from the bytes, default/extensionless outputs take its extension (`.png`), explicit `--out` names are kept with a mismatch note, PNG 2K-upscale responses are accepted, and MCP `return_image` reports the sniffed MIME type.
- All 14 aspect ratios from Flow's Aspect ratio dropdown are now accepted (`8:1`, `4:1`, `21:9`, `3:2`, `5:4`, `1:8`, `1:4`, `2:3`, `4:5` newly; previously only `16:9`, `4:3`, `1:1`, `3:4`, `9:16`). Selection is confirmed by the dropdown button's exact-ratio label, since several ratios share a chip crop tag (`crop_landscape` / `crop_portrait`).

### Fixed
- Flow's homepage redesign moved New project behind the Projects tab (`button.new-project-button` no longer exists): project creation now clicks the Projects tab and the grid's New project button (the legacy button is still tried first if present), then waits for the `/project/` URL - the home prompt box is a ProseMirror too, so editor visibility alone captured the home URL and cleanup orphaned every project. The settings chip's crop tags were renamed in the same redesign (several ratios now share `crop_landscape`/`crop_portrait`/`crop_square` tags); ratio selection and confirmation therefore use the dropdown button's exact-ratio label, which is unique per ratio. Cleanup's browser relaunch now closes the failed instance and waits for the profile lock to release before relaunching. Verified live against the redesigned home page; other project-view and settings selectors are unchanged.

## [0.5.0] — 2026-12-14

### Added
- README documents the MCP launch forms: compiled binary, Bun/Node ≥ 22 from a checkout, or — once a staged release is approved on the registry — `npx`/`bunx flowworks mcp` (see README "MCP server").

### Changed
- MCP server now honors a server-level `--browser` (previously silently ignored; auto-discovery was used instead).
- `--count` accepts digits only: `--count=2x` and `--count 2.5` now fail validation instead of parsing as 2. `--help`/`--version` print without validating unrelated flags.

### Fixed
- A hung (not crashed) browser no longer hangs the CLI forever: CDP requests time out after 30s and fail the run.
- Reference uploads that do not finish within 60s now fail the run naming the files, instead of silently attaching a different panel option.
- 2K-upscale rejections where Flow places the error object at envelope index 5 (not 6) now surface the server's reason code.

## [0.4.0] — 2026-12-14

### Added
- `gflow mcp` runs a local MCP server over stdio in the same standalone binary (no new dependencies): `generate_image` (same options/defaults as the CLI flags, saved-file paths in structured results, optional inline images via `return_image`), `check_login`, and `login` (visible browser; credentials are typed only there). Generation runs hidden, calls are serialized, and a signed-out profile returns a `not_signed_in` error instead of opening a window.

### Changed
- Renamed the project from gflow to flowworks (command, binary, and package name). Data now lives in `~/.flowworks/`; the browser override env var is `FLOWWORKS_BROWSER`.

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

[0.5.0]: https://gitlab.com/abmach/flowworks/-/compare/v0.4.0...v0.5.0
[0.6.0]: https://gitlab.com/abmach/flowworks/-/compare/v0.5.0...v0.6.0
[0.7.0]: https://gitlab.com/abmach/flowworks/-/compare/v0.6.0...v0.7.0
