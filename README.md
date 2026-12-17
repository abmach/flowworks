# flowworks

Generate images with [Google Flow](https://flow.google.com)'s Nano Banana models — Nano Banana 3, Nano Banana 2.1, and Nano Banana 2 Lite — from the command line.

`flowworks` signs in to your Google account once, then for every run it creates a fresh Flow project, configures the model/count/aspect ratio/resolution, sends your prompt, waits for the image, and saves it at 1K or 2K resolution — printing the file's absolute path as the last line of stdout, so it's composable:

```bash
file=$(bun run flowworks "a cat astronaut, cinematic lighting")
```

## Requirements

- **Windows** (downloads, profile paths, and the download workaround are Windows-specific)
- **Any Chromium-based browser** installed — Chrome, Edge, Brave, Chromium, Vivaldi, or Opera (the first one found is used; override with the `FLOWWORKS_BROWSER` env var pointing to an executable)
- **[Bun](https://bun.sh) ≥ 1.4** — runtime, package manager, script runner, and compiler (the CLI also runs under Node ≥ 22.18)
- A Google account with access to [Google Flow](https://flow.google.com) (image generation is included even on free AI plans)

> **No Playwright.** The browser is driven directly over the Chrome DevTools Protocol by `src/cdp.ts` — which is why `bun build --compile` produces a working standalone executable:

```bash
bun run compile   # -> flowworks.exe on Windows, ./flowworks elsewhere
```

## Install

```bash
git clone <your-repo> && cd flowworks
bun add
```

## First run: sign in

```bash
bun run login
```

A browser window opens with a dedicated automation profile (`~/.flowworks/profile/<browser>/` — one subfolder per browser, so different engines never share profile data). Sign in to your Google account normally — 2FA included. The CLI waits (up to 10 minutes), then saves the session. Every later run — including `--hidden` — reuses it. Switching to a different browser (uninstall, `FLOWWORKS_BROWSER`) means signing in once more in that browser.

You don't have to sign in ahead of time, though: any run that finds the session missing opens the browser for sign-in and continues afterwards — `--hidden` runs reopen visibly for the login, then hide again. Pass `--no-login` to fail instead (meant for unattended runs, where a pop-up window is worse than an error).

Your credentials are never typed by or stored in the tool; only the browser's own session cookies persist in the profile directory.

## Usage

```bash
# defaults: Nano Banana 3, x1, 1K, 16:9
bun run flowworks "a serene mountain lake at dawn, mist over the water"

# full option set
bun run flowworks "a red fox in a snowy forest" \
  --model "Nano Banana 3" \
  --ratio 9:16 \
  --count 1 \
  --scale 2k \
  --thinking high \
  --out art/fox-2k.jpg \
  --hidden
```

| Option | Values | Default |
|---|---|---|
| `--model, -m` | `Nano Banana 3` \| `Nano Banana 2.1` \| `Nano Banana 2 Lite` | `Nano Banana 3` |
| `--ratio, -r` | `8:1` \| `4:1` \| `21:9` \| `16:9` \| `3:2` \| `4:3` \| `5:4` \| `1:8` \| `1:4` \| `9:16` \| `2:3` \| `3:4` \| `4:5` \| `1:1` | `16:9` |
| `--count, -n` | `1`–`4` images per generation | `1` |
| `--scale, -s` | `1k` \| `2k` generation resolution (see notes) | `1k` |
| `--thinking` | `low` \| `medium` \| `high` thinking level, where the model offers one | Flow's own default |
| `--ref, -f` | reference image path (`png`/`jpg`/`webp`, repeatable) | none |
| `--out, -o` | output path + filename (relative or absolute) | `./flowworks-<timestamp>.jpeg` (`.png` for transparent output) |
| `--hidden` | run without a visible window (reopens for sign-in if needed) | off |
| `--no-login` | with `--hidden`: fail if signed out instead of reopening the browser for login | off |
| `--browser` | which browser to drive: a short name (`chrome`, `edge`, `brave`, `chromium`, `vivaldi`, `opera`) or a full executable path | auto-discovery (or `FLOWWORKS_BROWSER`) |
| `--debug` | pause before each step, wait for Enter | off |
| `--keep-open` | leave the browser open when done | off |
| `--version, -v` | print the version and exit | |

Notes on options:

- **Models**: Flow's flagship (and default) is now `Nano Banana 3`, replacing `Nano Banana Pro`, which no longer appears in the model menu — `--model "Nano Banana Pro"` is still accepted and maps to Nano Banana 3, and `--model "Nano Banana 2"` still maps to Nano Banana 2.1, so existing scripts keep working.

- **References**: repeat `--ref` for each file — they're attached to the prompt **in command-line order** and steer the generation (e.g. *"combine all three objects into a single image"*). The panel's upload list doesn't preserve order internally, so flowworks matches each file by name to guarantee it.
- **Format**: Flow serves JPEG for opaque images and PNG for transparent-background images (Nano Banana 3 — ask for a transparent background in the prompt). The format is detected from the downloaded bytes: a default or extensionless `--out` takes the served format's extension (`.png` for transparent images), while an explicit `--out` name is kept verbatim — if its extension denotes a different format, a note is printed.
- `--count N` generates N images and **downloads all of them**: outputs get `-1`…`-N` inserted before the extension (`cabin-1.jpg`, `cabin-2.jpg`, …).
- `--scale` selects the resolution the image is generated at, on models that expose it: Nano Banana 3 generates natively at 1K or 2K (2K 16:9 is 2720×1530), so the saved file is simply the generated original. Nano Banana 2.1 / 2 Lite generate at 1K, so there `--scale 2k` upscales server-side per image (~2752×1536 for 16:9) via the Download menu's "2K Upscaled" entry; if that upscale fails, flowworks **saves the 1K original instead and warns you** rather than exiting empty-handed. (On Nano Banana 3, choosing 2K in settings likewise leaves only the 2K original to download — there is no separate 1K download of a 2K generation.)
- Every run **deletes its own project afterwards** — success or failure — so Flow's project list stays clean (see *How it works* §7).

- **Switching browsers**: each browser gets its own profile subfolder (`~/.flowworks/profile/<browser>/`), so the first run with a new `--browser` needs a one-time `bun run login` in it. Precedence: `--browser` flag → `FLOWWORKS_BROWSER` env var → first discovered browser.
- **Extensions**: the browser launches with `--disable-extensions` — the automation profile is dedicated, so extensions from your normal browser profile are not loaded, and component or policy-installed extensions cannot interfere with a run.

## What a run looks like

```
==> opening Google Flow
==> creating a new project
==> configuring: model=Nano Banana 3, count=x1, ratio=9:16
    model already Nano Banana 3
    chip: "🍌 Nano Banana 3 crop_9_16 x1"
==> entering the prompt
==> sending
==> waiting for generation to finish
==> downloading at 2K
==> waiting for the 2K upscale
D:\...\art\fox-2k.jpg
==> deleting the project
```

Progress goes to colorized stderr (cyan steps, green success, yellow warnings, red fatal — suppressed when piped, or with `NO_COLOR`); stdout carries one absolute path per saved image (the last line is the final image), so `$(bun run flowworks …)` still captures the most recent file.

## MCP server

`flowworks mcp` runs a local MCP server over stdio — same binary, no extra
dependencies — for MCP hosts (agent harnesses) that can launch a local
process. Launch it one of three ways, depending on what you have:

Compiled binary (after `bun run compile`; an absolute path is best, since
the host's working directory is not necessarily this repo):

```json
{ "mcpServers": { "flowworks": { "command": "C:\\path\\to\\flowworks.exe", "args": ["mcp"] } } }
```

From a checkout with Bun ≥ 1.4 (the tree declares no dependencies, so there's
nothing to install; the checkout stays where the path points):

```json
{ "mcpServers": { "flowworks": { "command": "bun", "args": ["C:\\path\\to\\flowworks\\src\\cli.ts", "mcp"] } } }
```

Node ≥ 22.18 runs the same entry point — `"command": "node"` with the same args.

The npm package `flowworks` is staged on release by GitLab CI trusted
publishing (`.gitlab-ci.yml`, OIDC — no token) and a maintainer approves
each staged version with 2FA before it goes live (see AGENTS.md). Once a
version is live, `bunx flowworks mcp` or `npx flowworks mcp` launches
this server (either runner needs Bun ≥ 1.4 or Node ≥ 22.18 on PATH). The
server's working directory is the host's, so
default output images land there unless a `generate_image` call passes `out`.

| Tool | What it does |
|---|---|
| `generate_image` | Same generation as the CLI: `prompt` (required), `model`, `ratio`, `count`, `scale`, `thinking`, `ref_paths` (local image paths, in order), `out`, and `return_image`. Returns the saved files' absolute paths; with `return_image: true` each image is also returned inline. |
| `check_login` | Reports whether the automation profile holds a signed-in Google session. Opens no visible window. |
| `login` | Opens a visible browser and waits (up to 10 minutes) for you to sign in there. Credentials are typed only into that window, never through the tool. |

Generation runs hidden and never signs in mid-call: signed out, it returns a
`not_signed_in` error instead of opening a window — the host can then ask
you and call `login`. Calls are serialized (one automation profile cannot
serve concurrent runs); a call made while busy waits its turn. Long calls
report progress when the client sends a progress token. The CLI, including
`flowworks login`, is unchanged.

## How it works

`src/cli.ts` drives your browser through a hand-rolled Chrome DevTools Protocol layer (`src/cdp.ts`, ~800 lines: discovery, launch, a Playwright-shaped automation API over the DevTools WebSocket) with a persistent profile — no Playwright, no driver binaries, so it compiles into a standalone executable. The interesting parts:

1. **Login & `--hidden`** — visible Chrome once, manual sign-in, poll-based detection that survives every navigation of the Google sign-in flow. Launch flags include `--disable-blink-features=AutomationControlled`; without it Google blocks the browser as *"This browser or app may not be secure."* `--hidden` is **not** headless: Google's risk engine scores reCAPTCHA tokens minted in headless Chrome too low and rejects 2K upscales (`PUBLIC_ERROR_UNUSUAL_ACTIVITY`) — an A/B test on the same tile showed headed passing where headless failed with otherwise identical fingerprints. Instead, `--hidden` runs a fully rendered window parked off-screen (`--window-position=-32000,-32000`) with the Windows `WS_EX_TOOLWINDOW` style (removes it from the taskbar and alt-tab), and disables Chrome's native occlusion detection (`CalculateNativeWinOcclusion` + `--disable-backgrounding-occluded-windows`) so the off-screen page stays `visibilityState: visible` — without that, Flow defers its navigation work on "hidden" pages and the run stalls.

2. **Generation lifecycle** — verified against the live DOM: a `.loading-percentage` counter climbs while generating; the finished tile renders as `<img class="image" data-media-id="…" src="https://flow.google.com/asb/<token>=s1600-rw">`; an `unblurring` class runs while the image materializes. flowworks waits for a fully-loaded, un-blurred tile before touching anything — and also watches for the ways a generation *fails*: Flow's refusal notice ("Failed: … violate our policies …"), the progress counter clearing before every image exists, or a counter stuck for 3 minutes. Any of those fails the run immediately with Flow's own wording instead of waiting out the 10-minute timeout.

3. **Downloading the original — in-page fetch.** The tile's `<img>` src is a session-bound asb proxy URL whose `=s1600-rw` suffix serves a WebP preview at display size. flowworks rewrites the suffix to `=s4096` (dropping the `-rw` WebP rewrite) and fetches it **in-page, with credentials**, which serves the generated original as JPEG at its native size — or as PNG, for transparent-background images. The format is sniffed from the returned bytes, never assumed. The pre-redesign signed CDN URL (fetchable from Node with a plain GET, no cookies) no longer exists, and the Download menu's "Original size" click now fires an RPC with no image payload and starts no browser download — so the in-page fetch is the download.

4. **2K on 1K-native models — the RPC carries the image.** Nano Banana 3 generates at the settings resolution, so `--scale 2k` there needs no upscale step. Nano Banana 2.1 / 2 Lite always generate at 1K, so `--scale 2k` on those models clicks the Download menu's "2K Upscaled" entry: its reCAPTCHA-Enterprise-tokened `batchexecute` RPC (`rpcids=SPrCad`) still returns the upscaled image as base64 inside the JSON, which flowworks writes directly (PNG responses included; the native browser download the click also triggers is cancelled by the new UI, so nothing lands in your Downloads folder). If Flow's server rejects the upscale (`PUBLIC_ERROR_UNUSUAL_ACTIVITY`, an intermittent abuse check), that image falls back to its 1K original fetched as in §3, with a per-image warning carrying the server's reason.

   (The 4K/8K entries in that menu are paid tiers and out of scope.)

5. **Selectors** — all grounded in the live Angular Material DOM (aria-labels, roles, and stable class hooks like `new-project-button`, `Settings trigger`, `Start generation`, `img.image[data-media-id]`), verified end-to-end against the Dec 2026 redesign (aspect ratio is now an `Aspect ratio:` dropdown of `menuitemradio` options; resolution and thinking level are settings radios that only some models expose).

6. **References — attached in your order.** All `--ref` files go up through one file chooser, then each is attached to the prompt through Flow's ingredients panel, matched **by filename** so command-line order is preserved (the panel's own list order isn't stable). Because references land as image tiles exactly like generated results, the generation wait keys on a `data-media-id` that *didn't exist before the send*, and the download targets that same tile — references can never be mistaken for the result.

7. **Cleanup — always.** The project URL is captured right after creation. After the image is saved — or the run fails — flowworks reopens that URL in a fresh tab and deletes the project via Flow's own in-project menu (`More options for the project → Delete → Delete project`), relaunching Chrome if the browser died mid-run. Worst case, if even that fails, you get a warning telling you to delete it by hand.

## Troubleshooting
- **A step fails** — flowworks saves a full-page screenshot to `~/.flowworks/last-error.png` and names the failing step (if the browser itself died, it tells you there's no screenshot). Re-run with `--debug` to step through and watch.
- **"Google refused to generate this prompt"** — Flow's policy filter blocked the generation (it is known to misfire on ordinary portrait/people prompts). flowworks quotes Flow's refusal message and stops immediately; rephrase the prompt and retry. The error screenshot shows the notice in context.
- **"not signed in" under `--hidden --no-login`** — that flag opts out of the auto-login: run `bun run login` once in a visible window (or drop `--no-login` and let the run itself open the browser for sign-in).
- **2K upscale falls back to 1K with an upscale-rejection warning** (Nano Banana 2.1 / 2 Lite at `--scale 2k`) — Google's abuse check (`PUBLIC_ERROR_UNUSUAL_ACTIVITY`) intermittently rejects 2K upscales, especially in quick succession; it usually clears on its own, so retry later. The warning carries Flow's reason and the 1K original is saved automatically.
- **Google ships a Flow redesign** — selectors may drift. The error screenshot tells you exactly which step; the labels/roles are listed in the source's *Flow steps* section and are cheap to re-verify with `--debug`.
- **Browser window flashes and dies at sign-in** — make sure no zombie instance is holding `~/.flowworks/profile` (close all its windows and retry).
- **Wrong browser picked** — set `FLOWWORKS_BROWSER` to the executable you want (e.g. `set FLOWWORKS_BROWSER=C:\Program Files\Microsoft\Edge\Application\msedge.exe`).

## Files

| Path | Purpose |
|---|---|
| `~/.flowworks/profile/<browser>/` | Persistent per-browser automation profiles (your Google session lives here) |
| `~/.flowworks/last-error.png` | Full-page screenshot from the moment of the last failure |
| `./flowworks-<timestamp>.jpeg` / `.png` | Default output location (the current working folder; `.png` for transparent images) |
| `src/cli.ts` | Everything — CLI, MCP server, Flow steps, download strategy |
| `src/cdp.ts` | CDP layer — browser discovery, launch, and the Playwright-shaped automation API |
| `CHANGELOG.md` | Release history |

## License

[MIT](LICENSE) © Arthur Biazon Machado
