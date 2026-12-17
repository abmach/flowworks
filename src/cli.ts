#!/usr/bin/env node
/**
 * flowworks - generate images with Nano Banana models on Google Flow from the CLI.
 *
 * Usage:
 *   flowworks login                        Sign in to Google once (session persists)
 *   flowworks mcp                          MCP server over stdio (tools: generate_image, check_login, login)
 *   flowworks "a cat astronaut" [options]  Generate an image and download it
 *
 * Options:
 *   --model, -m <name>                     Nano Banana 3 (default) | Nano Banana 2.1 | Nano Banana 2 Lite
 *   --ratio, -r <8:1|4:1|21:9|16:9|3:2|4:3|5:4|1:8|1:4|9:16|2:3|3:4|4:5|1:1>
 *                                        Aspect ratio (default 16:9; list mirrors VALID_RATIOS)
 *   --count, -n <1..4>                     Images per generation (default 1)
 *   --scale, -s <1k|2k>                    Image resolution to generate at (default 1k)
 *   --thinking <low|medium|high>          Thinking level, where the model offers one (default: Flow's)
 *   --out, -o <path>                       Output path+filename, relative or absolute (default ./flowworks-<timestamp>.jpeg)
 *   --ref, -f <file>                      Reference image to guide the generation (repeatable)
 *   --hidden                               Run without a visible window (reopens visibly for sign-in if needed)
 *   --no-login                             Under --hidden: fail if signed out (no login pop-up)
 *   --browser <name>                      Browser to drive: a short name (chrome, edge, brave, ...) or an executable path
 *   --debug                                Pause before each step, wait for Enter
 *   --keep-open                            Leave the browser open when finished
 *   --help, -h                             Show this help
 *   --version, -v                          Print the version and exit
 *
 * Runs under Bun (or Node >= 22.18, whose default-on type stripping runs the
 * .ts entry directly); `bun build --compile` makes a standalone executable.
 * Any installed Chromium-based browser works - Chrome, Edge, Brave,
 * Chromium, Vivaldi, Opera - override with the FLOWWORKS_BROWSER env var.
 */
import { launchBrowser, findBrowserExecutable, browserKey, type Page, type BrowserContext, type Locator, type Response } from "./cdp.ts";
import { homedir } from "node:os";
import * as path from "node:path";
import * as fs from "node:fs";
import * as readline from "node:readline";
import pkg from "../package.json" with { type: "json" };

const VERSION: string = pkg.version; // single source of truth: package.json (bundled by `bun build --compile`)

const FLOW_URL = "https://flow.google.com/";
const PROFILE_DIR = path.join(homedir(), ".flowworks", "profile"); // base dir; the CDP layer adds a per-browser subfolder
const ERROR_SHOT = path.join(homedir(), ".flowworks", "last-error.png"); // the tool's
// own directory, not the caller's cwd: nobody wants mystery files dropped
// wherever they happened to run the command from
// Every ratio in Flow's Aspect ratio dropdown, in menu order (verified live).
const VALID_RATIOS: Record<string, true> = {
  "8:1": true, "4:1": true, "21:9": true, "16:9": true, "3:2": true, "4:3": true, "5:4": true,
  "1:8": true, "1:4": true, "9:16": true, "2:3": true, "3:4": true, "4:5": true, "1:1": true,
};
const VALID_MODELS: Record<string, true> = {
  "Nano Banana 3": true, "Nano Banana 2.1": true, "Nano Banana 2 Lite": true,
};
// Flow renamed "Nano Banana 2" to "Nano Banana 2.1" (Oct 2026) and replaced
// "Nano Banana Pro" with "Nano Banana 3" as the flagship/default (Dec 2026);
// keep the old spellings working as aliases so existing scripts don't break.
// Keys are lowercase; values are canonical names from VALID_MODELS.
const MODEL_ALIASES: Record<string, string> = { "nano banana 2": "Nano Banana 2.1", "nano banana pro": "Nano Banana 3" };
const VALID_SCALES: Record<string, true> = { "1k": true, "2k": true };
const VALID_THINKING: Record<string, true> = { low: true, medium: true, high: true };
const SIGNIN_TIMEOUT_MS = 10 * 60_000; // 10 minutes to complete interactive login
const GEN_TIMEOUT_MS = 10 * 60_000;    // cap for image generation
const UPSCALE_TIMEOUT_MS = 60_000; // menu upscales take well under 60s; only a missing RPC ever waits this out

interface Options {
  mode: "help" | "version" | "login" | "generate" | "mcp";
  prompt: string;
  model: string;       // display name, e.g. "Nano Banana 3"
  ratio: string;
  count: number;
  scale: "1k" | "2k";
  thinking: string;    // "" = leave the model's own thinking-level default
  out: string;         // resolved during download if empty
  refs: string[];       // reference image paths, attached to the prompt
  hidden: boolean;
  noLogin: boolean;
  debug: boolean;
  keepOpen: boolean;
  browser: string;
  onProgress?: (msg: string) => void; // MCP progress notifications; unset on the CLI
}

// ---------------------------------------------------------------- CLI parsing

function usage(): string {
  return [
    `flowworks ${VERSION}`,
    "",
    "Usage:",
    "  flowworks login                        Sign in to Google once (session persists)",
    "  flowworks mcp                          MCP server over stdio (generate_image, check_login, login)",
    '  flowworks "a cat astronaut" [options]  Generate an image and download it',
    "",
    "Options:",
    "  --model, -m <name>                     Nano Banana 3 (default) | Nano Banana 2.1 | Nano Banana 2 Lite",
    `  --ratio, -r <${Object.keys(VALID_RATIOS).join("|")}> Aspect ratio (default 16:9)`,
    "  --count, -n <1..4>                     Images per generation (default 1)",
    "  --scale, -s <1k|2k>                    Image resolution to generate at (default 1k)",
    "  --thinking <low|medium|high>          Thinking level, where the model offers one (default: Flow's)",
    "  --out, -o <path>                       Output path+filename, relative or absolute (default ./flowworks-<timestamp>.jpeg)",
    "  --ref, -f <file>                       Reference image to guide the generation (repeatable)",
    "  --hidden                               Run without a visible window (reopens visibly for sign-in if needed)",
    "  --no-login                             Under --hidden: fail if signed out (no login pop-up)",
    "  --browser <name>                       Browser to drive: a short name (chrome, edge,",
    "                                         chromium, vivaldi, opera) or an executable path",
    "  --debug                                Pause before each step, wait for Enter",
    "  --keep-open                            Leave the browser open when finished",
    "  --help, -h                             Show this help",
    "  --version, -v                          Print the version and exit",
  ].join("\n");
}

// ---------------------------------------------------------------- output
// Everything human-facing goes to stderr: stdout carries only the saved
// image paths (one per line, last = final image) so `file=$(flowworks …)`
// captures just the file. Steps are cyan, success green, recoveries
// yellow, fatal errors red, mechanics dim; colors only when stderr is a
// terminal (NO_COLOR honored) so piped logs stay clean.
const paint = (code: string, msg: string): string =>
  process.stderr.isTTY && !process.env.NO_COLOR ? `\x1b[${code}m${msg}\x1b[0m` : msg;
// one shared styling vocabulary - every output site below uses these
const step = (msg: string) => console.error(paint("36", `==> ${msg}`));
const note = (msg: string) => console.error(paint("90", msg)); // bright black - dim(2) is near-illegible on many Windows schemes
const info = (msg: string) => console.error(paint("39", msg));
const good = (msg: string) => console.error(paint("32", msg));
const warn = (msg: string) => console.error(paint("33", `    warning: ${msg}`));
function fail(msg: string): never {
  console.error(paint("91", `flowworks: ${msg}`)); // bright red - plain 31 is dark red on many schemes
  process.exit(1);
}

/** Signed-out automation profile under no-login semantics. The MCP
 *  transport maps this to the structured not_signed_in error instead of
 *  opening a visible sign-in window in the middle of a tool call. */
class NotSignedInError extends Error {}

function defaultOptions(): Options {
  return {
    mode: "generate", prompt: "", model: "Nano Banana 3", ratio: "16:9", count: 1,
    scale: "1k", thinking: "", out: "", refs: [], hidden: false, noLogin: false, debug: false, keepOpen: false, browser: "",
  };
}

/** Canonical model name for a user spelling (canonical names first, then
 *  aliases), or null. Shared by the CLI parser and the MCP validator. */
function canonicalModel(name: string): string | null {
  const lower = name.toLowerCase();
  return Object.keys(VALID_MODELS).find((m) => m.toLowerCase() === lower) ?? MODEL_ALIASES[lower] ?? null;
}


/** Generation-option rules shared by CLI parseArgs and MCP toolOptions:
 *  the first error message, or null when valid. Callers canonicalize the
 *  model (canonicalModel) before validating. */
export function validateGenerationOptions(o: Options): string | null {
  for (const r of o.refs) {
    const abs = path.resolve(r);
    if (!fs.existsSync(abs)) return `reference image not found: ${r}`;
    if (!/\.(png|jpe?g|webp)$/i.test(abs)) return `reference is not a png/jpg/webp image: ${r}`;
  }
  if (o.ratio && !(o.ratio in VALID_RATIOS)) return `invalid ratio '${o.ratio}' (use one of ${Object.keys(VALID_RATIOS).join(", ")})`;
  if (!(o.scale in VALID_SCALES)) return `invalid scale '${o.scale}' (use 1k or 2k)`;
  if (o.thinking && !(o.thinking in VALID_THINKING)) return `invalid thinking level '${o.thinking}' (use low, medium, or high)`;
  if (!Number.isInteger(o.count) || o.count < 1 || o.count > 4) return "--count must be an integer between 1 and 4";
  return null;
}
/** Exported for tests (test/cli.test.ts); importing must not run main(). */
export function parseArgs(argv: string[]): Options {
  const o: Options = defaultOptions();
  const rest: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    switch (a) {
      case "login": o.mode = "login"; break;
      case "mcp": o.mode = "mcp"; break;
      case "--model": case "-m": o.model = argv[++i] ?? fail("--model needs a value"); break;
      case "--ratio": case "-r": o.ratio = argv[++i] ?? fail("--ratio needs a value"); break;
      case "--count": case "-n": { const raw = argv[++i] ?? ""; o.count = /^\d+$/.test(raw.trim()) ? Number.parseInt(raw, 10) : Number.NaN; break; }
      case "--scale": case "-s": o.scale = (argv[++i] ?? fail("--scale needs a value")).toLowerCase() as "1k" | "2k"; break;
      case "--thinking": o.thinking = (argv[++i] ?? fail("--thinking needs a value")).toLowerCase(); break;
      case "--out": case "-o": o.out = argv[++i] ?? fail("--out needs a value"); break;
      case "--ref": case "-f": o.refs.push(argv[++i] ?? fail("--ref needs a value")); break;
      case "--hidden": o.hidden = true; break;
      case "--no-login": o.noLogin = true; break;
      case "--debug": o.debug = true; break;
      case "--keep-open": o.keepOpen = true; break;
      case "--browser": o.browser = argv[++i] ?? fail("--browser needs a value"); break;
      case "--help": case "-h": o.mode = "help"; break;
      case "--version": case "-v": o.mode = "version"; break;
      default:
        if (a.startsWith("--model=")) o.model = a.slice(8);
        else if (a.startsWith("--ratio=")) o.ratio = a.slice(8);
        else if (a.startsWith("--count=")) o.count = /^\d+$/.test(a.slice(8).trim()) ? Number.parseInt(a.slice(8), 10) : Number.NaN;
        else if (a.startsWith("--scale=")) o.scale = a.slice(8).toLowerCase() as "1k" | "2k";
        else if (a.startsWith("--thinking=")) o.thinking = a.slice(11).toLowerCase();
        else if (a.startsWith("--out=")) o.out = a.slice(6);
        else if (a.startsWith("--ref=")) o.refs.push(a.slice(7));
        else rest.push(a);
    }
  }
  if (o.mode === "generate") o.prompt = rest.join(" ").trim();
  if (o.mode === "generate" && !o.prompt) { console.error(usage()); fail("a prompt is required"); }
  // help/version print and exit in main(); validating first would make
  // `--help --model bogus` fail instead of showing usage.
  if (o.mode === "help" || o.mode === "version") return o;
  const modelKey = canonicalModel(o.model);
  if (!modelKey) fail(`invalid --model '${o.model}' (use one of ${Object.keys(VALID_MODELS).join(", ")})`);
  o.model = modelKey;
  const validationError = validateGenerationOptions(o);
  if (validationError) fail(validationError);
  return o;
}

// ---------------------------------------------------------------- utilities

function debugPause(opts: Options, msg: string): Promise<void> {
  if (!opts.debug) return Promise.resolve();
  const { promise, resolve } = Promise.withResolvers<void>();
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  rl.question(`[debug] ${msg} - press Enter to continue... `, () => { rl.close(); resolve(); });
  return promise;
}

/** Click the first visible/clickable locator among candidates. */
async function clickFirst(page: Page, candidates: Locator[], what: string, timeout = 8000): Promise<Locator> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (const loc of candidates) {
      if (await loc.first().isVisible().catch(() => false)) {
        try {
          await loc.first().click({ timeout: 5000 });
          return loc.first();
        } catch { /* stale/covered - keep trying */ }
      }
    }
    await page.waitForTimeout(500);
  }
  throw new Error(`could not find ${what}`);
}



function chipHasModel(chip: string, model: string): boolean {
  const esc = model.replace(/[/\\^$*+?.()|[\]{}]/g, "\\$&");
  return new RegExp(`${esc}\\s+(crop_|x\\d|$)`, "i").test(chip);
}

// ---------------------------------------------------------------- browser


/** Pre-0.2 layouts used the profile directory itself as Chrome's user-data-dir;
 *  the per-browser layout wraps it in a subfolder. Move the old profile into
 *  place (Chrome only - that is the only browser the old layout ever held)
 *  so the saved Google session survives the switch. Best-effort. */
function migrateLegacyProfile(): void {
  const key = browserKey(findBrowserExecutable());
  const modern = path.join(PROFILE_DIR, key);
  if (key !== "chrome" || !fs.existsSync(path.join(PROFILE_DIR, "Default")) || fs.existsSync(modern)) return;
  const staging = `${PROFILE_DIR}-old`;
  try {
    fs.renameSync(PROFILE_DIR, staging);
    fs.mkdirSync(PROFILE_DIR, { recursive: true });
    fs.renameSync(staging, modern);
    note("    (migrated the old profile layout into ~/.flowworks/profile/chrome)");
  } catch (e) {
    warn(`could not migrate the old profile (${(e as Error).message.split("\n")[0]}) - a fresh login may be needed`);
  }
}

async function launch(hidden: boolean, browser = ""): Promise<BrowserContext> {
  migrateLegacyProfile();
  return launchBrowser({
    headless: false, // true headless is rejected by Google's risk engine;
    // --hidden runs a real (invisible) window instead - see README
    browser: browser || undefined,
    hidden,
    userDataDir: PROFILE_DIR, // persistent: the Google session survives
    viewport: { width: 1440, height: 900 },
    args: [
      "--disable-blink-features=AutomationControlled", // without this, Google
      // sign-in blocks the browser as "This browser or app may not be secure"
      // DownloadBubble: Chrome 152 crashes on intercepted blob downloads via
      // the new download UI; CalculateNativeWinOcclusion: off-screen --hidden
      // windows must never be marked occluded (Flow defers work when hidden)
      "--disable-features=DownloadBubble,CalculateNativeWinOcclusion",
      // The automation profile is dedicated, so there are no user extensions
      // worth preserving; disabling them keeps component/policy extensions
      // from injecting DOM or intercepting requests during a run.
      "--disable-extensions",
    ],
  });
}

const signedInJs = `(() => {
  if (location.href.includes('accounts.google.com')) return false;
  const els = [...document.querySelectorAll('button,[role="button"],a')];
  return !els.some(e => (e.getAttribute('aria-label') || e.textContent || '').trim().toLowerCase() === 'sign in');
})()`;

/** Open Flow on `page` and report whether the profile's Google session is
 *  still valid there. The signed-out redirect to accounts.google.com can
 *  fire after domcontentloaded; give it a moment before concluding. */
async function flowSignedIn(page: Page): Promise<boolean> {
  step("opening Google Flow");
  await page.goto(FLOW_URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  return await page.evaluate<boolean>(signedInJs).catch(() => false);
}

/** Drive the human through sign-in on an already-open, visible page. */
async function promptSignIn(page: Page, onProgress?: (msg: string) => void): Promise<void> {
  // If we're on the marketing page, kick off the sign-in redirect ourselves.
  await clickFirst(page, [
    page.getByRole("button", { name: /create with google flow|sign in/i }),
    page.getByRole("link", { name: /sign in/i }),
  ], "sign-in entry", 5000).catch(() => {});

  info("A browser window is open - sign in to your Google account there.");
  onProgress?.("waiting for sign-in in the browser window");
  // Poll instead of waitForFunction: every navigation during sign-in
  // (email page -> password page -> 2FA -> redirect) destroys the page's
  // execution context, which makes waitForFunction throw instantly.
  const deadline = Date.now() + SIGNIN_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await page.evaluate(signedInJs).catch(() => false)) return;
    await page.waitForTimeout(2000);
  }
  throw new Error("timed out waiting for Google sign-in (10 min)");
}

/** Make sure the persistent profile carries a signed-in Google session.
 *  Visible runs just sign in in the open window. Hidden runs reopen the
 *  browser visibly for the sign-in (unless --no-login) and go back
 *  off-screen afterwards - the session lives in the profile, so the
 *  relaunches inherit it. Returns the context/page to continue with; the
 *  caller's references are stale once a relaunch happened. */
async function ensureSignedIn(ctx: BrowserContext, page: Page, opts: Options): Promise<{ ctx: BrowserContext; page: Page }> {
  if (await flowSignedIn(page)) return { ctx, page };
  if (opts.hidden && opts.noLogin)
    throw new NotSignedInError("not signed in - run 'flowworks login' once first (it opens a browser)");
  if (!opts.hidden) { await promptSignIn(page, opts.onProgress); return { ctx, page }; }
  warn("signed out - reopening the browser visibly for sign-in (it hides again afterwards; Ctrl+C aborts)");
  await ctx.close().catch(() => {});
  // close()'s force-kill path is fire-and-forget; give the process a moment to release the profile lock
  const lock = Promise.withResolvers<void>();
  setTimeout(lock.resolve, 750);
  await lock.promise;
  ctx = await launch(false, opts.browser);
  page = ctx.pages()[0] ?? (await ctx.newPage());
  page.setDefaultTimeout(30_000);
  await flowSignedIn(page); // opens Flow on the visible page; promptSignIn re-checks the session
  await promptSignIn(page, opts.onProgress);
  await ctx.close().catch(() => {});
  const relock = Promise.withResolvers<void>();
  setTimeout(relock.resolve, 750);
  await relock.promise;
  ctx = await launch(true, opts.browser);
  page = ctx.pages()[0] ?? (await ctx.newPage());
  page.setDefaultTimeout(30_000);
  if (!await flowSignedIn(page))
    throw new Error("sign-in did not persist in the profile - run 'flowworks login' in a visible window");
  good("signed in - continuing hidden");
  return { ctx, page };
}

// ---------------------------------------------------------------- Flow steps
// Selectors verified against the live DOM (2026-09, Angular Material UI):
//   new project  Projects tab (button.home-tab-pill) ->
//                button.projects-grid-new-project-button (the pre-redesign
//                button.new-project-button is gone; still tried first)
//   settings     button[aria-label="Settings trigger"]  (toggle, text shows
//                current config: "🍌 Nano Banana 3 crop_16_9 x1")
//   tabs         button[role="radio"] with text "image Image" / "videocam Video"
//   ratio        button[aria-label^="Aspect ratio"] dropdown ->
//                [role="menuitemradio"] "16:9 Widescreen" etc.
//   count        button[role="radio"] with text "x1".."x4"
//   resolution/   button[role="radio"] "1k"/"2k" (Nano Banana 3 only; set from --scale)
//   thinking      button[role="radio"] "Low"/"Medium"/"High" (Nano Banana 3 / 2.1; --thinking)
//   model row    button[aria-label="Select model family"]
//   model item   role="menuitem" with text "🍌 Nano Banana 2.1" etc.
//   prompt box   div.ProseMirror (contenteditable)
//   send         button[aria-label="Start generation"]
//   tile src     img.image src is an asb proxy URL "...=s1600-rw" (WebP preview);
//                download() fetches it in-page rewritten to =s4096 (JPEG, or
//                PNG for transparent images)
//   upscale      right-click tile -> Download -> "2K Upscaled" (2.1/Lite at
//                --scale 2k; SPrCad RPC carries the image base64)

async function createProject(page: Page, opts: Options): Promise<void> {
  step("creating a new project");
  // Flow's home redesign moved project creation behind the Projects tab;
  // the old button.new-project-button no longer exists. Try it first in
  // case it returns, else take the tab -> grid path (verified live).
  const legacy = page.locator("button.new-project-button").first();
  if (await legacy.isVisible().catch(() => false)) {
    await legacy.click();
  } else {
    await page.locator("button.home-tab-pill").filter({ hasText: /Projects/ }).first().click();
    await page.locator("button.projects-grid-new-project-button").first().click();
  }
  // The home page's prompt box is a ProseMirror too, so editor visibility
  // alone fires before navigation: wait for the /project/ URL itself -
  // runGeneration captures page.url() right after this returns, and
  // cleanup deletes by that URL (capturing the home URL orphaned every
  // project under the redesigned home page).
  await page.waitForURL((u) => u.pathname.includes("/project/"), { timeout: 30_000 });
  await page.locator('div.ProseMirror').first().waitFor({ state: "visible", timeout: 30_000 });
  await debugPause(opts, "project view should be open");
}

const radio = (page: Page, re: RegExp) =>
  page.locator('button[role="radio"]').filter({ hasText: re }).first();

async function isChecked(loc: Locator): Promise<string | null> {
  return loc.getAttribute("aria-checked").catch(() => "?");
}

async function ensureRadio(loc: Locator, what: string): Promise<void> {
  if ((await isChecked(loc)) === "true") return;
  await loc.click();
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if ((await isChecked(loc)) === "true") return;
    await loc.page().waitForTimeout(500);
  }
  if ((await isChecked(loc)) !== "true") throw new Error(`could not set ${what} (aria-checked never became true)`);
}

/** Configure model/count/resolution/thinking/ratio in the settings popover.
 *  Returns true when the model exposes a generation-resolution radio
 *  (Nano Banana 3), i.e. --scale was applied at generation time. */
async function configureSettings(page: Page, opts: Options): Promise<boolean> {
  step(`configuring: model=${opts.model}, count=x${opts.count}` + (opts.ratio ? `, ratio=${opts.ratio}` : ""));
  const trigger = page.locator('button[aria-label="Settings trigger"]').first();
  await trigger.waitFor({ state: "visible", timeout: 20_000 });
  await trigger.click(); // toggle the settings popover open
  await page.waitForTimeout(800);

  // Always land on the Image tab (role="radio" toggle group).
  await ensureRadio(radio(page, /^image/i), "Image tab");

  // Model family: the chip shows the current one; only open the menu if needed.
  const chip = () => trigger.innerText().then((t) => t.replace(/\s+/g, " ").trim());
  if (chipHasModel(await chip(), opts.model)) {
    note(`    model already ${opts.model}`);
  } else {
    await page.locator('button[aria-label="Select model family"]').first().click();
    await page.waitForTimeout(800);
    const item = page.getByRole("menuitem").filter({ hasText: new RegExp(`${opts.model.replace(/[/\\^$*+?.()|[\]{}]/g, "\\$&")}\\s*$`, "i") }).first();
    await item.click({ timeout: 10_000 });
    await page.waitForTimeout(800);
    if (!chipHasModel(await chip(), opts.model)) {
      throw new Error(`model chip does not show ${opts.model} after selection (chip: "${await chip()}")`);
    }
  }

  await ensureRadio(radio(page, new RegExp(`^x${opts.count}$`)), `count x${opts.count}`);
  // Generation resolution: only Nano Banana 3 exposes the 1k/2k radio;
  // download() fetches the generated original, so where the radio exists
  // generate at exactly the requested --scale. Where it does not (2.1 /
  // 2 Lite generate at 1K), download() upscales via the menu for 2k.
  const resRadio = radio(page, new RegExp(`^${opts.scale}$`, "i"));
  const resolutionSelectable = await resRadio.isVisible().catch(() => false);
  if (resolutionSelectable) {
    await ensureRadio(resRadio, `${opts.scale} resolution`);
  }
  // Thinking level: offered by Nano Banana 3 and 2.1 (not 2 Lite). Unset
  // (--thinking not passed) leaves Flow's per-model default untouched.
  if (opts.thinking) {
    const tRadio = radio(page, new RegExp(`^${opts.thinking}$`, "i"));
    if (await tRadio.isVisible().catch(() => false)) {
      await ensureRadio(tRadio, `thinking level ${opts.thinking}`);
    } else {
      warn(`--thinking ignored: ${opts.model} has no thinking level`);
    }
  }
  // Aspect ratio moved from a radio group to a dropdown button labelled
  // "Aspect ratio: <current>" opening menuitemradio options ("16:9
  // Widescreen", ...). Selection and confirmation key on the button's
  // exact-ratio label: several ratios share one chip crop tag
  // (crop_landscape / crop_portrait), so the chip cannot confirm the
  // exact pick.
  const ratioBtn = page.locator('button[aria-label^="Aspect ratio"]').first();
  const labelRatio = async (): Promise<string | null> =>
    (await ratioBtn.getAttribute("aria-label").catch(() => null))?.match(/^Aspect ratio:\s*(\S+)/i)?.[1] ?? null;
  if ((await labelRatio()) !== opts.ratio) {
    const ratioEsc = opts.ratio.replace(/[/\\^$*+?.()|[\]{}]/g, "\\$&");
    await ratioBtn.click();
    await page.waitForTimeout(800);
    const item = page.locator('[role="menuitemradio"]').filter({ hasText: new RegExp(`^${ratioEsc}\\s`, "i") }).first();
    await item.click({ timeout: 10_000 });
    await page.waitForTimeout(800);
  }
  if ((await labelRatio()) !== opts.ratio) {
    throw new Error(`aspect ratio ${opts.ratio} not applied (label: "${await labelRatio()}", chip: "${await chip()}")`);
  }
  note(`    chip: "${await chip()}"`);
  await debugPause(opts, "settings configured");

  // Close the popover by toggling the trigger again; the panel is closed
  // when the model-family row inside it disappears.
  await trigger.click();
  const modelRow = page.locator('button[aria-label="Select model family"]').first();
  if (await modelRow.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
  }
  if (await modelRow.isVisible().catch(() => false)) {
    throw new Error("settings popover did not close");
  }
  return resolutionSelectable;
}

/** Upload reference images and attach each to the prompt ("ingredients").
 *  Flow's panel accepts every file in one file chooser, but "Add to prompt"
 *  attaches only the active item - so we add them one by one. */
async function addReferences(page: Page, opts: Options): Promise<void> {
  step(`adding ${opts.refs.length} reference image${opts.refs.length === 1 ? "" : "s"}`);
  const uploadBtn = page.locator("button").filter({ hasText: /upload media/i }).first();
  if (!(await uploadBtn.isVisible().catch(() => false))) {
    await page.locator('button[aria-label="Add ingredients to the prompt box"]').first().click();
  }
  await uploadBtn.waitFor({ state: "visible", timeout: 10_000 });
  const chooserP = page.waitForEvent("filechooser", { timeout: 20_000 });
  await uploadBtn.click();
  (await chooserP).setFiles(opts.refs.map((r) => path.resolve(r)));

  // Wait until every file is listed and none still says "Uploading".
  // Falling through after the deadline would let the attach phase below
  // silently substitute the first remaining option — fail instead.
  const upDeadline = Date.now() + 60_000;
  let uploaded = false;
  while (Date.now() < upDeadline) {
    const done = await page.evaluate(
      `((n) => {
        const items = [...document.querySelectorAll('[role="option"]')];
        return items.length >= n && !items.some((el) => /uploading/i.test(el.innerText || ''));
      })(${opts.refs.length})`,
    ).catch(() => false);
    if (done) { uploaded = true; break; }
    await page.waitForTimeout(1000);
  }
  if (!uploaded) {
    throw new Error(`reference upload did not finish within 60s (${opts.refs.map((r) => path.basename(r)).join(", ")})`);
  }

  // Attach one reference per round, in command-line order. The panel's
  // option list does NOT preserve upload order, so match each round's
  // option by filename instead of position. The "Add to prompt" button
  // exists in a fresh-upload panel; a reopened panel attaches directly on
  // the option click - click the button only when actually visible.
  const uploadBtn2 = page.locator("button").filter({ hasText: /upload media/i }).first();
  for (let i = 0; i < opts.refs.length; i++) {
    const name = path.basename(opts.refs[i]!);
    if (!(await uploadBtn2.isVisible().catch(() => false))) {
      await page.locator('button[aria-label="Add ingredients to the prompt box"]').first().click();
      await page.waitForTimeout(800);
    }
    let opt = page.getByRole("option").filter({ hasText: name }).first();
    if (!(await opt.isVisible().catch(() => false))) {
      warn(`no panel option named '${name}' - attaching the first remaining`);
      opt = page.getByRole("option").first();
      if (!(await opt.isVisible().catch(() => false))) {
        throw new Error(`reference '${name}' cannot be attached - no remaining options`);
      }
    }
    await opt.click();
    await page.waitForTimeout(500);
    const addBtn = page.locator("button").filter({ hasText: /add to prompt/i }).first();
    if (await addBtn.isVisible().catch(() => false)) {
      await addBtn.click();
      await page.waitForTimeout(1500);
    } else {
      await page.waitForTimeout(1000); // reopened panel attaches on click
    }
    note(`    attached ${i + 1}/${opts.refs.length}: ${name}`);
    await debugPause(opts, `reference ${name} attached to the prompt`);
  }

  // Close the + panel: while it is open, its overlay backdrop intercepts
  // clicks on the prompt box (seen live - box.click() hung on it).
  if (await uploadBtn2.isVisible().catch(() => false)) {
    await page.locator('button[aria-label="Add ingredients to the prompt box"]').first().click();
    await page.waitForTimeout(800);
  }
  if (await uploadBtn2.isVisible().catch(() => false)) {
    await page.keyboard.press("Escape");
    await page.waitForTimeout(500);
  }
  if (await uploadBtn2.isVisible().catch(() => false)) {
    throw new Error("could not close the reference panel - the prompt would be blocked");
  }

  // Best-effort post-check: chips in the composer (geometry-filtered imgs).
  const chipCount = await page.evaluate<number>(`(() => [...document.querySelectorAll("img")]
    .filter((el) => {
      const r = el.getBoundingClientRect();
      return r.y > 700 && r.height > 12 && r.height < 80
        && (el.src.startsWith("blob:") || el.src.startsWith("http") || el.src.startsWith("data:"));
    }).length)()`);
  if (chipCount < opts.refs.length) {
    warn(`only ${chipCount} of ${opts.refs.length} reference chips visible in the composer`);
  }
}

async function sendPrompt(page: Page, prompt: string, opts: Options): Promise<string[]> {
  step("entering the prompt");
  const box = page.locator("div.ProseMirror").first();
  await box.click();
  await box.fill(prompt);
  await debugPause(opts, "prompt filled, about to send");

  step("sending");
  // Reference images are themselves img.image tiles, so "any ready tile"
  // would fire instantly. Only tiles whose media-id did not exist before
  // the send count as generated results.
  const idsBefore = JSON.stringify(await page.evaluate(
    `(() => [...document.querySelectorAll('img.image[data-media-id]')].map((i) => i.getAttribute('data-media-id')))()`,
  ));
  const send = page.locator('button[aria-label="Start generation"]').first();
  const sendDeadline = Date.now() + 15_000;
  while (Date.now() < sendDeadline) {
    if (await send.isEnabled().catch(() => false)) break;
    await page.waitForTimeout(500);
  }
  await send.click();

  step(`waiting for ${opts.count} image${opts.count === 1 ? "" : "s"} to finish generating`);
  opts.onProgress?.("waiting for generation to finish");
  // Generation lifecycle (verified live): a .loading-percentage counter
  // climbs, the tile <img.image> appears with an asb proxy URL on
  // flow.google.com, an 'unblurring' class runs while it materializes, then clears.
  //
  // Failure lifecycle (Flow's refusals, e.g. "Failed: This prompt might
  // violate our policies ..."): a visible notice appears where the tile
  // would have, and no tile ever materializes - the percentage either
  // never appears or clears with nothing to show for it. Polling only for
  // tiles turned every refusal into a silent 10-minute wait ending in a
  // misleading "timed out", so watch for all three failure shapes too.
  const newReadyTiles = () =>
    page.evaluate(`((known) => {
      const imgs = [...document.querySelectorAll('img.image[data-media-id]')]
        .filter((i) => !known.includes(i.getAttribute('data-media-id'))
          && (i.src.startsWith('https://flow.google.com/asb/') || i.src.startsWith('https://flow-content.google'))
          && !i.className.includes('unblurring') && i.complete && i.naturalWidth > 0);
      return imgs.map((i) => i.getAttribute('data-media-id'));
    })(${idsBefore})`) as Promise<string[]>;

  // The refusal notice, when Flow shows one: any visible short text about
  // failing/violations/policies in an alert, error, snackbar, or overlay.
  // The composer is deliberately not scanned - the user's own prompt may
  // contain words like "fail".
  const refusalJs = `(() => {
    const els = document.querySelectorAll(
      '[role="alert"],[class*="error"],[class*="snack"],.cdk-overlay-container *');
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const t = (el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (t && t.length < 200 && /fail|violate|polic/i.test(t)) return t;
    }
    return null;
  })()`;
  const percentJs = `document.querySelector('.loading-percentage')?.textContent ?? null`;
  const STALL_MS = 3 * 60_000;      // a healthy counter updates every ~2s
  const ENDED_GRACE_MS = 15_000;    // the counter can flicker as tiles land

  const genDeadline = Date.now() + GEN_TIMEOUT_MS;
  let mediaIds: string[] = [];
  let percentSeen = false;         // the counter rendered at least once
  let lastPercent = "";            // its last value (for the stall message)
  let lastMove = Date.now();       // last sign of life: counter change or new tile
  let lastTileCount = 0;           // tiles counted at the previous poll
  let endedAt: number | null = null; // when the counter vanished before enough tiles
  while (Date.now() < genDeadline) {
    const refusal = await page.evaluate<string | null>(refusalJs).catch(() => null);
    if (refusal) throw new Error(`Google refused to generate this prompt: "${refusal}"`);
    mediaIds = await newReadyTiles().catch(() => []);
    if (mediaIds.length >= opts.count) break;
    if (mediaIds.length > lastTileCount) lastMove = Date.now(); // a tile trickled in
    lastTileCount = mediaIds.length;
    const percent = await page.evaluate<string | null>(percentJs).catch(() => null);
    if (percent !== null) {
      if (percent !== lastPercent) { percentSeen = true; lastPercent = percent; lastMove = Date.now(); opts.onProgress?.(`generating... ${percent.trim()}`); }
      endedAt = null;
    } else if (percentSeen) {
      endedAt ??= Date.now(); // generation ended - the counter only clears then
    }
    if (endedAt !== null && Date.now() - endedAt > ENDED_GRACE_MS) {
      const rest = opts.count - mediaIds.length;
      throw new Error(
        `generation ended after ${mediaIds.length} of ${opts.count} image${opts.count === 1 ? "" : "s"}` +
        ` - Flow produced no result${rest === 1 ? "" : "s"} for the remaining ${rest} ` +
        `(usually a policy refusal; see the error screenshot and rephrase the prompt)`,
      );
    }
    if (Date.now() - lastMove > STALL_MS) {
      throw new Error(
        `generation stalled - no progress for 3 minutes` +
        (percentSeen ? ` (stuck at ${lastPercent.trim() || "an empty counter"})` : " (the progress counter never appeared)") +
        "; see the error screenshot",
      );
    }
    await page.waitForTimeout(1000);
  }
  if (mediaIds.length < opts.count) {
    throw new Error(`timed out: only ${mediaIds.length} of ${opts.count} images appeared`);
  }
  await page.waitForTimeout(2000);
  await debugPause(opts, `${opts.count} image${opts.count === 1 ? "" : "s"} generated`);
  return mediaIds;
}

/** Pull the reason code out of a rejected batchexecute envelope:
 *  ["wrb.fr","SPrCad",null,null,null,[7,null,[[errorInfoType,["REASON"]]]],"generic"] */
export function rpcRejectReason(envelope: unknown[]): string | null {
  const arr = (v: unknown): unknown[] | undefined => (Array.isArray(v) ? v : undefined);
  const frame = arr(envelope[0]);
  // The error object sits at index 6 in some envelope shapes, 5 in others
  // (download() falls back e0[6] ?? e0[5] the same way); try both.
  for (const errObj of [arr(frame?.[6]), arr(frame?.[5])]) {
    const info = arr(arr(errObj?.[2])?.[0]); // ["...google.rpc.ErrorInfo",["REASON"]]
    const reason = arr(info?.[1])?.[0];
    if (typeof reason === "string") return reason;
  }
  return null;
}

/** A detected image format: the extension a default (or extensionless)
 *  output name takes, and the MIME type MCP inline images carry. */
export interface DetectedImageFormat { ext: string; mime: string; }

/** Sniff an image's format from its magic bytes, or null for anything
 *  else. Flow serves JPEG for opaque images and PNG for
 *  transparent-background images (Nano Banana 3 native transparency);
 *  WebP is accepted defensively since Flow's tile previews are WebP. */
export function detectImageFormat(bytes: Uint8Array): DetectedImageFormat | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { ext: ".jpeg", mime: "image/jpeg" };
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { ext: ".png", mime: "image/png" };
  if (bytes.length >= 12
    && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF"
    && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return { ext: ".webp", mime: "image/webp" };
  return null;
}


/** Saved path for image `i` of `count`: the caller's --out (with its
 *  extension kept verbatim when given), else the default
 *  ./flowworks-<stamp> name taking the served format's extension - so a
 *  transparent PNG lands as .png, not mislabeled .jpeg. With several
 *  images, -1..-N is inserted before the extension. */
export function outputPathFor(out: string, i: number, count: number, format: DetectedImageFormat, stamp = Date.now()): string {
  const resolved = out ? path.resolve(out) : path.resolve(`flowworks-${stamp}`);
  const ext = path.extname(resolved);
  const stem = ext ? resolved.slice(0, resolved.length - ext.length) : resolved;
  const finalExt = ext || format.ext;
  return count === 1 ? `${stem}${finalExt}` : `${stem}-${i + 1}${finalExt}`;
}

/** Download the generated images at the requested --scale.
 *  Where the model generates at the requested resolution (Nano Banana 3
 *  via its settings radio, or 1K on any model), the tile <img> src - a
 *  session-bound asb proxy URL ending in a size suffix ("...=s1600-rw":
 *  a WebP preview at display size) - is fetched in-page with credentials
 *  after rewriting the suffix to =s4096 and dropping the -rw WebP
 *  rewrite, serving the generated original at native size: JPEG for
 *  opaque images, PNG for transparent-background ones (Nano Banana 3's
 *  native transparency). The format is sniffed from the bytes, never
 *  assumed - an extensionless or default output name takes the served
 *  format's extension, while an explicit --out name is kept verbatim
 *  (with a note when its extension denotes a different format).
 *  --scale 2k on models without a resolution radio (2.1 / 2 Lite, which
 *  generate at 1K) instead clicks the Download menu's "2K Upscaled"
 *  entry and captures the image from its SPrCad RPC response, falling
 *  back to the 1K original with a warning. (The native browser downloads
 *  those menu clicks used to trigger are cancelled by the new UI.) */
async function download(page: Page, opts: Options, mediaIds: string[], resolutionSelectable: boolean): Promise<string[]> {
  step(`downloading ${mediaIds.length} image${mediaIds.length === 1 ? "" : "s"} at ${opts.scale.toUpperCase()}`);
  opts.onProgress?.(`downloading images at ${opts.scale.toUpperCase()}`);
  const tileSrcs = (await page.evaluate(`((ids) => ids.map((id) => {
    const img = document.querySelector('img.image[data-media-id="' + id + '"]');
    return img ? img.src : null;
  }))(${JSON.stringify(mediaIds)})`)) as (string | null)[];
  if (tileSrcs.some((s) => !s)) throw new Error("a generated image tile has no fetchable URL");

  const stamp = Date.now(); // one default-name timestamp for the whole batch
  const resolvedOut = opts.out ? path.resolve(opts.out) : path.resolve(`flowworks-${stamp}`);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  const userExt = opts.out ? path.extname(resolvedOut).toLowerCase() : "";
  const outs: string[] = [];
  let mismatchNoted = false;
  const save = (i: number, bytes: Buffer): void => {
    const format = detectImageFormat(bytes);
    if (!format) {
      throw new Error(`image ${i + 1}: download did not return a JPEG, PNG, or WebP image (got ${bytes.length} bytes)`);
    }
    if (userExt && userExt !== format.ext && !(format.ext === ".jpeg" && userExt === ".jpg") && !mismatchNoted) {
      mismatchNoted = true;
      note(`    note: Flow served ${format.mime}; saving under your requested ${userExt}`);
    }
    const outPath = outputPathFor(opts.out, i, mediaIds.length, format, stamp);
    fs.writeFileSync(outPath, bytes);
    outs[i] = outPath;
  };

  const fetchOriginal = async (i: number): Promise<Buffer> => {
    const url = tileSrcs[i]!.replace(/=s\d+[^/]*$/, "=s4096");
    const b64 = (await page.evaluate(`(async (u) => {
      const r = await fetch(u, { credentials: "include" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const buf = new Uint8Array(await r.arrayBuffer());
      let bin = "";
      for (let j = 0; j < buf.length; j += 0x8000) bin += String.fromCharCode(...buf.subarray(j, j + 0x8000));
      return btoa(bin);
    })(${JSON.stringify(url)})`)) as string;
    return Buffer.from(b64, "base64");
  };

  const upscale = opts.scale === "2k" && !resolutionSelectable;
  for (let i = 0; i < mediaIds.length; i++) {
    if (!upscale) { save(i, await fetchOriginal(i)); continue; }
    let twoKB64: string | null = null;
    let rpcError: string | null = null;
    const onResponse = async (res: Response) => {
      if (twoKB64 || rpcError || !res.url().includes("batchexecute") || !res.url().includes("SPrCad")) return;
      try {
        const line = (await res.text()).split("\n").find((l) => l.trim().startsWith("["));
        if (!line) return;
        const envelope = JSON.parse(line) as unknown[];
        const e0 = Array.isArray(envelope[0]) ? (envelope[0] as unknown[]) : null;
        if (!e0) return;
        const raw = e0[2];
        const inner = typeof raw === "string" ? (JSON.parse(raw) as unknown[]) : null;
        if (Array.isArray(inner) && typeof inner[1] === "string" && inner[1].length > 1000) {
          twoKB64 = inner[1];
          return;
        }
        rpcError = rpcRejectReason(envelope)
          ?? `the upscale RPC returned no image (server said: ${JSON.stringify(e0[6] ?? e0[5] ?? null).slice(0, 200)})`;
      } catch { /* not the response we want; keep waiting */ }
    };
    try {
      const spot = await page.evaluate(`((id) => {
        const img = document.querySelector('img.image[data-media-id="' + id + '"]');
        if (!img) return null;
        const r = img.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
      })(${JSON.stringify(mediaIds[i]!)})`) as { x: number; y: number } | null;
      if (!spot) throw new Error("the generated image tile is not reachable");
      page.on("response", onResponse);
      await page.mouse.click(spot.x, spot.y, { button: "right" });
      await page.getByRole("menuitem").filter({ hasText: /download/i }).first().click();
      const item = page.getByRole("menuitem").filter({ hasText: /^2K\s+Upscaled/i }).first();
      await item.waitFor({ state: "visible", timeout: 10_000 });
      await item.click();
      step(`waiting for the 2K upscale (${i + 1}/${mediaIds.length})`);
      const deadline = Date.now() + UPSCALE_TIMEOUT_MS;
      while (Date.now() < deadline && !twoKB64 && !rpcError) {
        await page.waitForTimeout(500).catch(() => {});
      }
    } catch (e) {
      rpcError ??= (e as Error).message.split("\n")[0]!;
    } finally {
      page.off("response", onResponse);
    }
    const bytes = twoKB64 ? Buffer.from(twoKB64, "base64") : null;
    if (bytes && detectImageFormat(bytes)) {
      save(i, bytes);
    } else {
      const hint = rpcError === "PUBLIC_ERROR_UNUSUAL_ACTIVITY"
        ? " - Google's abuse check rejected the upscale (usually transient; retry later)"
        : "";
      warn(`image ${i + 1}: 2K upscale failed (${rpcError ?? "no upscale response"}${hint})`);
      warn(`image ${i + 1}: saving the 1K original instead`);
      save(i, await fetchOriginal(i));
    }
  }
  return outs;
}

/** Reopen the run's project in a fresh tab and delete it via the
 *  in-project menu (safer than dashboard card actions). Best-effort: the
 *  image is already saved, so failure here only warns. */
async function deleteProject(ctx: BrowserContext, projectUrl: string): Promise<void> {
  step("deleting the project");
  const p = await ctx.newPage();
  try {
    await p.goto(projectUrl, { waitUntil: "domcontentloaded" });
    const menuButton = p.locator('button[aria-label="More options for the project"]').first();
    await menuButton.waitFor({ state: "visible", timeout: 30_000 });
    await p.waitForTimeout(1000); // let the header finish rendering
    await menuButton.click();
    const deleteItem = p
      .getByRole("menuitem")
      .filter({ hasText: /delete/i })
      .filter({ hasNotText: /trash/i }) // the menu also has "View trash"
      .first();
    await deleteItem.waitFor({ state: "visible", timeout: 10_000 });
    await deleteItem.click();
    const confirm = p.getByRole("button").filter({ hasText: "Delete project" }).first();
    await confirm.waitFor({ state: "visible", timeout: 10_000 });
    await confirm.click();
    await p.waitForURL((u) => !u.pathname.includes("/project"), { timeout: 20_000 });
  } finally {
    await p.close().catch(() => {});
  }
}
// ---------------------------------------------------------------- main
/** Delete the run's project, relaunching Chrome if the previous instance
 *  died (the 2K download reliably kills it - Chrome 152 bug). */
async function cleanupProject(ctx: BrowserContext, projectUrl: string, opts: Options): Promise<void> {
  try {
    await deleteProject(ctx, projectUrl);
    return;
  } catch (e) {
    note(`    (${(e as Error).message.split("\n")[0]}) - relaunching the browser to clean up`);
  }
  // Release the profile lock before relaunching onto the same profile:
  // the failed instance may still be dying, and launching onto a locked
  // profile fails (the same race ensureSignedIn's relock wait covers).
  await ctx.close().catch(() => {});
  const relock = Promise.withResolvers<void>();
  setTimeout(relock.resolve, 2000);
  await relock.promise;
  const fresh = await launch(opts.hidden, opts.browser).catch(() => null);
  if (!fresh) throw new Error("could not relaunch the browser for cleanup");
  try {
    await deleteProject(fresh, projectUrl);
  } finally {
    await fresh.close().catch(() => {});
  }
}

/** Screenshot of the failed step plus the shared suffix, used by every
 *  transport's error path (CLI stderr, MCP tool error text). */
async function errorScreenshot(page: Page): Promise<string | null> {
  return page
    .screenshot({ path: ERROR_SHOT, fullPage: true })
    .then(() => ERROR_SHOT)
    .catch((e) => {
      note(`    (screenshot failed: ${e.message.split("\n")[0]})`);
      return null; // e.g. the browser itself died - no new screenshot exists
    });
}

function failureMessage(err: unknown, shot: string | null): string {
  return `${(err as Error).message}\n    (${shot ? `screenshot: ${shot}` : "no screenshot - the browser had already died"}; rerun with --debug to step through)`;
}

function firstLine(err: unknown): string {
  return (err as Error).message.split("\n")[0]!;
}

/** One generation run: launch, sign in (per opts), create/configure/send,
 *  download, always delete the Flow project. Shared by the CLI and the MCP
 *  server; throws instead of exiting so no transport owns the error path.
 *  Resolves with the saved files' absolute paths. */
async function runGeneration(opts: Options): Promise<string[]> {
  let ctx = await launch(opts.hidden, opts.browser)
    .catch((e) => { throw new Error(firstLine(e)); }); // discovery/launch errors read best as one line
  let page = ctx.pages()[0] ?? (await ctx.newPage());
  page.setDefaultTimeout(30_000);
  note(`    browser: ${ctx.executablePath}`);
  let projectUrl: string | null = null;
  try {
    opts.onProgress?.("checking sign-in");
    ({ ctx, page } = await ensureSignedIn(ctx, page, opts)); // a hidden-run sign-in swaps in a new context/page
    opts.onProgress?.("creating a new Flow project");
    await createProject(page, opts);
    projectUrl = page.url(); // captured before generation/download: the
    // download step can kill the page (Chrome 152 blob-download crash), but
    // cleanup only needs this URL in a fresh tab
    opts.onProgress?.("configuring model, ratio, and resolution");
    const resolutionSelectable = await configureSettings(page, opts);
    if (opts.refs.length > 0) {
      opts.onProgress?.("attaching reference images");
      await addReferences(page, opts);
    }
    opts.onProgress?.("sending the prompt");
    const mediaIds = await sendPrompt(page, opts.prompt, opts);
    opts.onProgress?.("generation finished - downloading");
    return await download(page, opts, mediaIds, resolutionSelectable);
  } catch (err) {
    const shot = await errorScreenshot(page);
    throw err instanceof NotSignedInError
      ? new NotSignedInError(failureMessage(err, shot))
      : new Error(failureMessage(err, shot));
  } finally {
    // Always clean up the run's project - on failure too, so Flow's project
    // list never accumulates throwaway flowworks projects.
    if (projectUrl) {
      opts.onProgress?.("deleting the temporary Flow project");
      await cleanupProject(ctx, projectUrl, opts).catch((e) =>
        warn(`could not delete the temporary project (${firstLine(e)}) - remove it manually in Flow`));
    }
    if (opts.keepOpen) { note("(browser left open: --keep-open)"); ctx.detach(); }
    else await ctx.close().catch(() => {});
  }
}

// ---------------------------------------------------------------- MCP server
// Hand-rolled MCP over stdio, following decision 0001's zero-dependency
// rationale: the used surface is initialize / ping / tools/list /
// tools/call plus progress notifications, small enough to implement
// directly instead of adding an SDK dependency. stdout carries only
// JSON-RPC messages; all human-facing output stays on stderr via the
// step/note/... helpers above. Tool calls block until done (progress
// notifications when the client sends a progressToken), and every
// browser-touching call is serialized through one queue because a single
// automation profile cannot serve concurrent runs.

interface McpToolResult {
  content: Array<Record<string, unknown>>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export class McpToolError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

const MCP_PROTOCOL_VERSIONS = ["2025-03-18", "2024-11-05"];

const MCP_TOOLS = [
  {
    name: "generate_image",
    description:
      "Generate image(s) with a Google Flow Nano Banana model from a text prompt, optionally guided by reference images. " +
      "Runs hidden; when the automation profile is signed out it returns the not_signed_in error instead of opening a window - call login first. " +
      "Returns the saved files' absolute paths; set return_image to also receive each image inline.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "The image prompt text." },
        model: { type: "string", enum: Object.keys(VALID_MODELS), default: "Nano Banana 3", description: "Nano Banana model (aliases 'Nano Banana 2' and 'Nano Banana Pro' are also accepted)." },
        ratio: { type: "string", enum: Object.keys(VALID_RATIOS), default: "16:9" },
        count: { type: "integer", minimum: 1, maximum: 4, default: 1, description: "Images to generate in this one run." },
        scale: { type: "string", enum: ["1k", "2k"], default: "1k", description: "Generation resolution. 2K is native on Nano Banana 3; on 2.1 / 2 Lite it triggers Flow's 2K upscale (which may fall back to 1K with a warning)." },
        thinking: { type: "string", enum: ["low", "medium", "high"], description: "Thinking level where the model offers one; omit for the model's own default." },
        ref_paths: { type: "array", items: { type: "string" }, description: "Local png/jpg/webp file paths attached in the given order." },
        out: { type: "string", description: "Output path and filename (relative or absolute). Default: ./flowworks-<timestamp>.jpeg (or .png when Flow returns a transparent PNG); with count > 1, -1..-N is inserted before the extension." },
        return_image: { type: "boolean", default: false, description: "Also return each saved image as inline image content (default false: paths only)." },
      },
      required: ["prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "check_login",
    description: "Report whether the per-browser automation profile (~/.flowworks/profile/) holds a signed-in Google session. Opens no visible window.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "login",
    description:
      "Open a visible browser window and wait (up to 10 minutes) for the human to sign in to their Google account there. " +
      "Credentials are typed only into the browser window - never through this tool - and only the browser profile's session cookies persist. " +
      "Blocks until sign-in completes or times out; progress notifications report the wait.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

let mcpQueueTail: Promise<void> = Promise.resolve();
let mcpActive = false;
let mcpWaiting = 0;

/** Serialize browser-touching work. onQueued receives how many calls are
 *  ahead of this one (only when it actually has to wait). */
function enqueueSerialized<T>(fn: () => Promise<T>, onQueued?: (ahead: number) => void): Promise<T> {
  const ahead = mcpWaiting + (mcpActive ? 1 : 0);
  mcpWaiting++;
  if (ahead > 0) onQueued?.(ahead);
  const task = mcpQueueTail.then(async () => {
    mcpWaiting--;
    mcpActive = true;
    try { return await fn(); } finally { mcpActive = false; }
  });
  mcpQueueTail = task.then(() => undefined, () => undefined);
  return task;
}

/** Validate generate_image arguments into the shared Options shape, with
 *  the same defaults/valid values as the CLI flags. Throws McpToolError. */
export function toolOptions(params: Record<string, unknown>): { opts: Options; returnImage: boolean } {
  const prompt = params.prompt;
  if (typeof prompt !== "string" || !prompt.trim()) throw new McpToolError("prompt is required");
  const modelRaw = params.model === undefined ? "Nano Banana 3" : params.model;
  if (typeof modelRaw !== "string") throw new McpToolError("model must be a string");
  const modelKey = canonicalModel(modelRaw);
  if (!modelKey) throw new McpToolError(`invalid model '${modelRaw}' (use one of ${Object.keys(VALID_MODELS).join(", ")})`);
  const ratio = params.ratio === undefined ? "16:9" : params.ratio;
  if (typeof ratio !== "string") throw new McpToolError("ratio must be a string");
  const count = params.count === undefined ? 1 : params.count;
  if (typeof count !== "number") throw new McpToolError("count must be a number");
  const scale = params.scale === undefined ? "1k" : typeof params.scale === "string" ? params.scale.toLowerCase() : "";
  const thinking = params.thinking === undefined ? "" : typeof params.thinking === "string" ? params.thinking.toLowerCase() : "invalid";
  const refsRaw = params.ref_paths === undefined ? [] : params.ref_paths;
  if (!Array.isArray(refsRaw) || refsRaw.some((r) => typeof r !== "string")) throw new McpToolError("ref_paths must be an array of file path strings");
  const refs = refsRaw as string[];
  const out = params.out === undefined ? "" : params.out;
  if (typeof out !== "string") throw new McpToolError("out must be a string path");
  const returnImage = params.return_image === undefined ? false : params.return_image;
  if (typeof returnImage !== "boolean") throw new McpToolError("return_image must be a boolean");
  const opts = defaultOptions();
  opts.prompt = prompt;
  opts.model = modelKey;
  opts.ratio = ratio;
  opts.count = count;
  opts.scale = scale as "1k" | "2k";
  opts.thinking = thinking;
  opts.refs = refs;
  opts.out = out;
  opts.hidden = true;   // MCP generation never pops a window...
  opts.noLogin = true;  // ...and never signs in mid-call: login is its own tool
  const validationError = validateGenerationOptions(opts);
  if (validationError) throw new McpToolError(validationError);
  return { opts, returnImage };
}

async function toolGenerateImage(params: Record<string, unknown>, onProgress?: (msg: string) => void, browser = ""): Promise<McpToolResult> {
  const { opts, returnImage } = toolOptions(params);
  opts.browser = browser; // the server-level --browser, parsed before mcp mode
  opts.onProgress = onProgress; // runGeneration's step progress goes to the MCP client
  try {
    const files = await runGeneration(opts);
    const content: Array<Record<string, unknown>> = [{ type: "text", text: files.join("\n") }];
    if (returnImage) {
      // The served format is sniffed from the saved bytes (JPEG normally,
      // PNG for transparent images - see download()), whatever extension
      // the caller asked to save under.
      for (const f of files) {
        const bytes = fs.readFileSync(f);
        content.push({ type: "image", data: bytes.toString("base64"), mimeType: detectImageFormat(bytes)?.mime ?? "image/jpeg" });
      }
    }
    onProgress?.("done");
    return { content, structuredContent: { files } };
  } catch (err) {
    if (err instanceof NotSignedInError) {
      return {
        content: [{ type: "text", text: `not_signed_in: ${err.message}` }],
        structuredContent: { error: "not_signed_in", signed_in: false },
        isError: true,
      };
    }
    return { content: [{ type: "text", text: (err as Error).message }], isError: true };
  }
}

async function toolCheckLogin(onProgress?: (msg: string) => void, browser = ""): Promise<McpToolResult> {
  onProgress?.("checking sign-in");
  const ctx = await launch(true, browser).catch((e) => { throw new McpToolError(firstLine(e)); });
  try {
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    page.setDefaultTimeout(30_000);
    const signedIn = await flowSignedIn(page);
    onProgress?.(signedIn ? "signed in" : "not signed in");
    return {
      content: [{ type: "text", text: signedIn ? "signed_in" : "not_signed_in" }],
      structuredContent: { signed_in: signedIn },
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function toolLogin(onProgress?: (msg: string) => void, browser = ""): Promise<McpToolResult> {
  let ctx = await launch(false, browser).catch((e) => { throw new McpToolError(firstLine(e)); });
  let page = ctx.pages()[0] ?? (await ctx.newPage());
  page.setDefaultTimeout(30_000);
  try {
    const opts = defaultOptions();
    opts.mode = "login";
    opts.browser = browser; // sign-in relaunches keep the server-level browser
    opts.onProgress = onProgress;
    onProgress?.("signed in");
    return {
      content: [{ type: "text", text: "signed_in" }],
      structuredContent: { signed_in: true },
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function runMcpServer(browser = ""): Promise<void> {
  const send = (obj: unknown): void => { process.stdout.write(JSON.stringify(obj) + "\n"); };
  const sendResult = (id: unknown, result: unknown): void => send({ jsonrpc: "2.0", id, result });
  const sendError = (id: unknown, code: number, message: string): void => send({ jsonrpc: "2.0", id, error: { code, message } });

  const handleMessage = async (msg: Record<string, unknown>): Promise<void> => {
    const id = msg.id;
    const method = msg.method;
    if (typeof method !== "string") {
      if (id !== undefined) sendError(id, -32600, "Invalid Request: missing method");
      return;
    }
    if (id === undefined) { // notification
      if (method === "notifications/cancelled") {
        note("    mcp: client cancelled a call; letting it finish cleanly (browser close and project deletion included)");
      }
      return;
    }
    switch (method) {
      case "initialize": {
        const params = (msg.params ?? {}) as Record<string, unknown>;
        const requested = params.protocolVersion;
        const version = typeof requested === "string" && MCP_PROTOCOL_VERSIONS.includes(requested) ? requested : MCP_PROTOCOL_VERSIONS[0];
        sendResult(id, {
          protocolVersion: version,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "flowworks", title: "flowworks", version: VERSION },
        });
        break;
      }
      case "ping":
        sendResult(id, {});
        break;
      case "tools/list":
        sendResult(id, { tools: MCP_TOOLS });
        break;
      case "tools/call": {
        const params = (msg.params ?? {}) as Record<string, unknown>;
        const name = params.name;
        if (typeof name !== "string") { sendError(id, -32602, "Invalid params: tools/call needs a tool name"); break; }
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        const meta = (params._meta ?? {}) as Record<string, unknown>;
        const token = meta.progressToken;
        let progress = 0;
        const onProgress = token === undefined || token === null
          ? undefined
          : (message: string) => send({
              jsonrpc: "2.0", method: "notifications/progress",
              params: { progressToken: token, progress: ++progress, message },
            });
        const queued = (ahead: number) => onProgress?.(`queued behind ${ahead} other call${ahead === 1 ? "" : "s"}`);
        try {
          let result: McpToolResult;
          if (name === "generate_image") result = await enqueueSerialized(() => toolGenerateImage(args, onProgress, browser), queued);
          else if (name === "check_login") result = await enqueueSerialized(() => toolCheckLogin(onProgress, browser), queued);
          else if (name === "login") result = await enqueueSerialized(() => toolLogin(onProgress, browser), queued);
          else { sendError(id, -32602, `Unknown tool: ${name}`); break; }
          sendResult(id, result);
        } catch (err) {
          if (err instanceof McpToolError) {
            sendResult(id, {
              content: [{ type: "text", text: err.message }],
              ...(err.code ? { structuredContent: { error: err.code } } : {}),
              isError: true,
            });
          } else {
            sendResult(id, { content: [{ type: "text", text: (err as Error).message }], isError: true });
          }
        }
        break;
      }
      default:
        sendError(id, -32601, `Method not found: ${method}`);
    }
  };

  const rl = readline.createInterface({ input: process.stdin });
  const { promise: stdinClosed, resolve: stdinClosedResolve } = Promise.withResolvers<void>();
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg: Record<string, unknown>;
    try { msg = JSON.parse(line); }
    catch { sendError(null, -32700, "Parse error"); return; }
    void handleMessage(msg);
  });
  rl.on("close", stdinClosedResolve);
  await stdinClosed;
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.mode === "help") { console.log(usage()); return; }
  if (opts.mode === "version") { console.log(VERSION); return; }
  if (opts.mode === "mcp") { await runMcpServer(opts.browser); return; }
  if (opts.mode === "login") {
    let ctx = await launch(opts.hidden, opts.browser)
      .catch((e) => fail(firstLine(e))); // discovery/launch errors read best as one line
    let page = ctx.pages()[0] ?? (await ctx.newPage());
    page.setDefaultTimeout(30_000);
    note(`    browser: ${ctx.executablePath}`);
    try {
      ({ ctx, page } = await ensureSignedIn(ctx, page, opts));
      good(`Signed in. Profile saved in ${ctx.userDataDir}`);
    } catch (err) {
      fail(failureMessage(err, await errorScreenshot(page)));
    } finally {
      if (opts.keepOpen) { note("(browser left open: --keep-open)"); ctx.detach(); }
      else await ctx.close().catch(() => {});
    }
    return;
  }
  try {
    const files = await runGeneration(opts);
    for (const f of files) console.log(f); // stdout: one path per saved file,
    // last line = the final image
  } catch (err) {
    fail((err as Error).message);
  }
}

// Run only when executed directly (bun/node/compiled entry), not when
// imported by tests: Bun sets import.meta.main; Node has no such property,
// so fall back to matching the entry path.
const metaMain: unknown = typeof import.meta === "object" && import.meta !== null && "main" in import.meta ? import.meta.main : undefined;
const isDirectRun = typeof metaMain === "boolean" ? metaMain : /(^|[\\/])cli\.(ts|js)$/.test(process.argv[1] ?? "");
if (isDirectRun) await main();
