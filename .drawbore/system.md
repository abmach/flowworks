# System Behavior

## Generation run

- Signs in if the saved session is missing (visible window; --no-login under
  --hidden fails instead), creates a fresh Flow project per run, and deletes
  that project afterwards — on success and on failure.
- Defaults: Nano Banana 3, count 1, 1K, 16:9, thinking level left at
  Flow's per-model default. --model "Nano Banana 2" is an accepted alias
  for Nano Banana 2.1 and --model "Nano Banana Pro" for Nano Banana 3
  (Pro no longer appears in Flow's model menu). --thinking
  low|medium|high sets the thinking level on Nano Banana 3 and 2.1,
  which expose it; on Nano Banana 2 Lite, which has none, it is ignored
  with a warning. --count 1–4 downloads every image, with -1…-N inserted
  before the extension. Default output is ./flowworks-<timestamp>.jpeg in
  the caller's working folder (`.png` when Flow serves a transparent PNG).
- stdout carries only saved-image absolute paths, one per line, last line =
  final image. Progress and warnings go to stderr (colorized on a terminal,
  NO_COLOR honored, suppressed when piped).
- A failed step saves a full-page screenshot to ~/.flowworks/last-error.png and
  names the failing step. Policy-refused or stalled generations fail fast with
  Flow's own wording instead of waiting out the 10-minute timeout.

## MCP server

- `flowworks mcp` serves `generate_image`, `check_login`, and `login` over
  stdio; stdout carries only JSON-RPC messages and all human-facing output
  goes to stderr.
- `generate_image` takes `prompt` (required), `model`, `ratio`, `count`,
  `scale`, and `thinking` with the CLI defaults and valid values,
  `ref_paths` (local png/jpg/webp paths attached in the given order), `out`,
  and `return_image` (default false). The result's structured content
  carries each saved file's absolute path; with `return_image` true, each
  saved image is also returned inline as image content.
- Generation through MCP runs hidden with no-login semantics: when the
  automation profile holds no signed-in session, `generate_image` returns a
  structured `not_signed_in` error and opens no visible window. The `login`
  tool instead opens a visible browser and blocks (with progress
  notifications) until the human signs in there or the existing 10-minute
  timeout expires; credentials are typed only into that window and never
  appear in tool arguments, results, or logs.
- Browser-touching MCP calls are serialized through one queue (one
  automation profile cannot serve concurrent runs); a queued call reports
  its position. Progress notifications are sent when the client supplies a
  progress token in `_meta`.

## Sign-in and profiles

- One persistent automation profile per browser at ~/.flowworks/profile/<browser>/;
  switching browsers requires a one-time sign-in in that browser's profile.
- Only the browser's session cookies persist; flowworks never types or stores
  Google credentials. A legacy pre-0.2 flat profile is migrated in place.

## Downloads

- Generation resolution is selectable only on Nano Banana 3 (1k/2k
  settings radio); flowworks sets it from --scale there, so the saved file
  is the generated original. Nano Banana 2.1 and 2 Lite always
  generate at 1K.
- Original: fetched in-page from the tile's asb proxy URL (size suffix
  rewritten to =s4096, WebP-rewrite suffix dropped) with credentials,
  returning the generated image at native size — JPEG normally, PNG for
  transparent-background images (Nano Banana 3). The format is sniffed
  from the bytes: default/extensionless output names take the served
  format's extension, an explicit --out name is kept verbatim. The tile
  URL is session-bound and serves a WebP preview as-is; a plain HTTP GET
  outside the browser does not return the image.
- 2K on 2.1/Lite (--scale 2k): clicks the Download menu's "2K Upscaled"
  entry and writes the image from its SPrCad RPC response (base64 in
  JSON; JPEG or PNG responses both accepted). If Flow rejects the
  upscale, that image falls back to its 1K original with a per-image
  warning carrying the server's reason.
- The Download menu's 4K/8K entries are paid tiers and are not used.

## Reference images

- --ref files are attached to the prompt in command-line order, matched by
  filename (Flow's panel order is not stable). The generation wait keys on a
  media id that did not exist before the send, so references are never
  mistaken for results.
