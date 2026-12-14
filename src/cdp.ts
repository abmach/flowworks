/**
 * cdp.ts - a minimal Chrome DevTools Protocol layer for flowworks.
 *
 * Replaces Playwright: it discovers and launches whatever Chromium-based
 * browser the user has installed and drives it directly over the DevTools
 * WebSocket, exposing just the Playwright-shaped surface flowworks needs
 * (Page, Locator, response/filechooser events). Built on plain runtime
 * APIs - child_process, fs, and the global WebSocket - so
 * `bun build --compile` produces a working standalone executable.
 * Runs under Bun and under Node >= 22 (global WebSocket).
 */
import { spawn, execSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import * as path from "node:path";

export type TextFilter = string | RegExp;

export interface LaunchOptions {
  headless: boolean;
  /** Headed, but the window is parked off-screen and removed from the
   *  taskbar and alt-tab (WS_EX_TOOLWINDOW on Windows) - invisible to the
   *  user while presenting Google's risk engines a fully rendered browser. */
  hidden?: boolean;
  browser?: string;                          // preferred executable path or short name (edge, brave, ...)
  userDataDir: string;                       // profile base; a per-browser subfolder is created inside
  viewport: { width: number; height: number; screenWidth?: number; screenHeight?: number };
  args?: string[];                           // extra Chromium flags
}

// ---------------------------------------------------------------- discovery
// Find a user-installed Chromium-based browser, mainstream ones first
// (Google's login wall is pickiest about unusual builds).

const FLOWWORKS_ENV = "FLOWWORKS_BROWSER";

/** Windows App Paths registry lookup - catches custom install locations. */
function registryBrowser(exe: string): string | null {
  const roots = ["HKCU", "HKLM\\SOFTWARE", "HKLM\\SOFTWARE\\WOW6432Node"];
  for (const root of roots) {
    try {
      const out = execSync(
        `reg query "${root}\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\${exe}" /ve`,
        { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" },
      ) as string;
      const p = out.match(/REG_SZ\s+(.+)/)?.[1]?.trim();
      if (p && existsSync(p)) return p;
    } catch { /* not registered */ }
  }
  return null;
}
function windowsCandidates(): string[] {
  const roots = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LocalAppData]
    .filter((d): d is string => !!d);
  const rels = [
    ["Google", "Chrome", "Application", "chrome.exe"],
    ["Microsoft", "Edge", "Application", "msedge.exe"],
    ["BraveSoftware", "Brave-Browser", "Application", "brave.exe"],
    ["Chromium", "Application", "chrome.exe"],
    ["Vivaldi", "Application", "vivaldi.exe"],
    ["Programs", "Opera", "opera.exe"],
  ];
  const found: string[] = [];
  for (const rel of rels) for (const r of roots) found.push(path.join(r, ...rel));
  // registry first: catches installs outside the standard directories
  found.unshift(registryBrowser("chrome.exe")!, registryBrowser("msedge.exe")!, registryBrowser("brave.exe")!);
  return found.filter(Boolean);
}

function macCandidates(): string[] {
  const apps: Array<[string, string]> = [
    ["Google Chrome", "Google Chrome"], ["Microsoft Edge", "Microsoft Edge"],
    ["Brave Browser", "Brave Browser"], ["Chromium", "Chromium"],
    ["Vivaldi", "Vivaldi"], ["Opera", "Opera"],
  ];
  const out: string[] = [];
  for (const base of ["/Applications", path.join(homedir(), "Applications")])
    for (const [dir, bin] of apps)
      out.push(path.join(base, `${dir}.app`, "Contents", "MacOS", bin));
  return out;
}

const LINUX_BINS = [
  "google-chrome", "google-chrome-stable", "microsoft-edge", "microsoft-edge-stable",
  "chromium", "chromium-browser", "brave-browser", "vivaldi", "vivaldi-stable", "opera",
];

function fromPath(names: string[]): string[] {
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ""] : [""];
  const out: string[] = [];
  for (const n of names) for (const d of dirs) for (const e of exts) out.push(path.join(d, n + e));
  return out;
}

/** All discoverable browsers, mainstream ones first, existing or not. */
function discoverCandidates(): string[] {
  return process.platform === "win32"
    ? [...windowsCandidates(), ...fromPath(["chrome", "msedge", "brave"])]
    : process.platform === "darwin" ? macCandidates() : fromPath(LINUX_BINS);
}

/** Resolve the browser to launch. Precedence: an explicit `preferred`
 *  (the --browser flag; a full executable path, or a short name like
 *  "edge" or "brave" matched against install paths), then the
 *  FLOWWORKS_BROWSER env var, then the first discovered browser. */
export function findBrowserExecutable(preferred?: string): string {
  if (preferred) {
    if (existsSync(preferred)) return preferred;
    const wanted = preferred.toLowerCase();
    const match = discoverCandidates().find((c) => c.toLowerCase().includes(wanted) && existsSync(c));
    if (match) return match;
    throw new Error(
      `no browser matching '${preferred}' found - pass a full executable path, a short name (chrome, edge, brave, chromium, vivaldi, opera), or unset it to use auto-discovery`);
  }
  const env = process.env[FLOWWORKS_ENV];
  if (env) {
    if (existsSync(env)) return env;
    throw new Error(`${FLOWWORKS_ENV} points to '${env}', which does not exist`);
  }
  for (const c of discoverCandidates()) if (existsSync(c)) return c;
  throw new Error(
    `no Chromium-based browser found (looked for Chrome, Edge, Brave, Chromium, Vivaldi, Opera) - set ${FLOWWORKS_ENV} to your browser's executable path`);
}

/** Stable per-browser folder name under the profile base directory.
 *  Different browsers must never share profile data: mixing engines (or
 *  hitting a version downgrade) risks corrupted sessions and restore
 *  prompts, and which browser gets picked can change silently. */
export function browserKey(exe: string): string {
  const full = exe.toLowerCase();
  const base = path.basename(full).replace(/\.exe$/, "");
  // Chromium's Windows binary is also chrome.exe - disambiguate by path
  if (base === "chrome" && !full.includes("google") && full.includes("chromium")) return "chromium";
  return base.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// ---------------------------------------------------------------- connection

function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

async function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  const { promise: timeout, reject } = Promise.withResolvers<never>();
  const t = setTimeout(() => reject(new Error(msg)), ms);
  try { return await Promise.race([p, timeout]); } finally { clearTimeout(t); }
}

/** True when the error means the browser/page is gone - flowworks's
 *  crash-recovery keys on this word ("closed"). */
function isClosed(e: unknown): boolean {
  return /closed/i.test(String((e as Error | undefined)?.message ?? e));
}

/** CDP payloads are loose JSON; each consumer narrows via the result
 *  interface it passes as the generic to send()/evaluate(). */
type CdpParams = Record<string, unknown>;
type CdpEventHandler = (params: CdpParams, sessionId?: string) => void;

/** One WebSocket to the browser's DevTools endpoint: request/response
 *  routed by id, event fan-out by method (per-session dispatch is done
 *  by BrowserContext, which knows each page's sessionId). */
class CdpConnection {
  #ws: WebSocket;
  #nextId = 1;
  #pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  #handlers = new Map<string, Set<CdpEventHandler>>();
  #dead: Error | null = null;

  private constructor(ws: WebSocket) {
    this.#ws = ws;
    this.#listen();
  }

  static async connect(url: string): Promise<CdpConnection> {
    const ws = new WebSocket(url);
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error(`could not connect to the browser at ${url}`)), { once: true });
    await promise;
    return new CdpConnection(ws);
  }

  #listen(): void {
    this.#ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data as string) as { id?: number; method?: string; params?: CdpParams; sessionId?: string; result?: unknown; error?: { message?: string } };
      if (msg.id !== undefined) {
        const p = this.#pending.get(msg.id);
        if (!p) return;
        this.#pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
        else p.resolve(msg.result);
      } else if (msg.method) {
        this.#handlers.get(msg.method)?.forEach((h) => h(msg.params ?? {}, msg.sessionId));
      }
    });
    this.#ws.addEventListener("close", () => this.#die(new Error("browser connection closed")));
    this.#ws.addEventListener("error", () => this.#die(new Error("browser connection error")));
  }

  #die(err: Error): void {
    if (!this.#dead) this.#dead = err;
    for (const [, p] of this.#pending) p.reject(this.#dead);
    this.#pending.clear();
  }

  send<T = unknown>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    if (this.#dead) return Promise.reject(this.#dead);
    const id = this.#nextId++;
    const msg: Record<string, unknown> = { id, method, params };
    if (sessionId) msg.sessionId = sessionId;
    const { promise, resolve, reject } = Promise.withResolvers<T>();
    this.#pending.set(id, { resolve, reject });
    this.#ws.send(JSON.stringify(msg));
    return promise;
  }

  on(method: string, h: CdpEventHandler): void {
    let set = this.#handlers.get(method);
    if (!set) { set = new Set(); this.#handlers.set(method, set); }
    set.add(h);
  }

  off(method: string, h: CdpEventHandler): void {
    this.#handlers.get(method)?.delete(h);
  }

  dispose(): void {
    this.#die(new Error("browser connection closed"));
    try { this.#ws.close(); } catch { /* already down */ }
  }
}

// ---------------------------------------------------------------- launch

const DEVTOOLS_RE = /DevTools listening on (ws:\/\/\S+)/;

/** Spawn the browser and resolve once its DevTools endpoint is up. */
async function spawnBrowser(exe: string, args: string[]): Promise<{ child: ChildProcess; wsUrl: string }> {
  const child = spawn(exe, args, { stdio: ["ignore", "ignore", "pipe"] });
  const { promise, resolve, reject } = Promise.withResolvers<{ child: ChildProcess; wsUrl: string }>();
  let buf = "";
  const finish = (err?: Error, wsUrl?: string) => {
    clearTimeout(timer);
    child.stderr?.off("data", onData);
    child.off("exit", onExit);
    child.stderr?.resume(); // keep draining startup noise silently
    err ? reject(err) : resolve({ child, wsUrl: wsUrl! });
  };
  const onData = (d: Buffer) => {
    buf += d.toString("utf8");
    const m = buf.match(DEVTOOLS_RE);
    if (m) finish(undefined, m[1]);
  };
  const onExit = () => {
    const tail = buf.trim().split("\n").slice(-3).join(" | ");
    finish(new Error(`the browser exited during startup${tail ? ` (${tail})` : ""}`));
  };
  const timer = setTimeout(() => {
    child.kill();
    const tail = buf.trim().split("\n").slice(-2).join(" | ");
    finish(new Error(`the browser did not expose a DevTools endpoint within 30s${tail ? ` (stderr: ${tail})` : " (no stderr output)"}`));
  }, 30_000);
  child.stderr?.on("data", onData);
  child.on("exit", onExit);
  return promise;
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    if (process.platform === "win32") spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGKILL");
  } catch { /* already gone */ }
}

/** Windows-only: give every visible top-level window of `pid` the
 *  WS_EX_TOOLWINDOW style, which removes it from the taskbar and alt-tab
 *  while leaving it fully rendered. PowerShell instead of an npm FFI
 *  dependency; a no-op elsewhere. */
function hideWindowsFromShell(pid: number): void {
  if (process.platform !== "win32") return;
  const ps = `
Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices;
public class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern IntPtr SetWindowLongPtr(IntPtr h, int i, IntPtr v);
}'
$found = New-Object System.Collections.Generic.List[IntPtr]
$cb = [W+EnumProc]{ param($h, $l)
  $procId = [uint32]0
  [void][W]::GetWindowThreadProcessId($h, [ref]$procId)
  if ($procId -eq ${pid} -and [W]::IsWindowVisible($h)) { $found.Add($h) }
  return $true
}
[void][W]::EnumWindows($cb, [IntPtr]::Zero)
foreach ($h in $found) {
  $ex = [W]::GetWindowLongPtr($h, -20)
  [void][W]::SetWindowLongPtr($h, -20, [IntPtr]($ex.ToInt64() -bor 0x80))
}
Write-Output ("styled " + $found.Count)`;
  const encoded = Buffer.from(ps, "utf16le").toString("base64"); // -EncodedCommand sidesteps all quoting
  try {
    execSync(`powershell -NoProfile -EncodedCommand ${encoded}`, { stdio: ["ignore", "ignore", "ignore"], windowsHide: true });
  } catch { /* styling is cosmetic - never fail the launch over it */ }
}

/** Launch the user's Chromium-based browser with a persistent profile and
 *  return a context whose API mirrors the Playwright subset flowworks uses. */
export async function launchBrowser(opts: LaunchOptions): Promise<BrowserContext> {
  const exe = findBrowserExecutable(opts.browser);
  const dataDir = path.join(opts.userDataDir, browserKey(exe));
  mkdirSync(dataDir, { recursive: true });
  const args = [
    `--user-data-dir=${dataDir}`,
    "--remote-debugging-port=0", // Chrome picks a free port and reports it on stderr
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-crash-restore-bubble", // the crash-relaunch path must not meet a "Restore pages?" bubble
    `--window-size=${opts.viewport.width},${opts.viewport.height}`,
    ...(opts.headless ? ["--headless"] : []), // Chrome 132+: --headless is the new headless
    ...(opts.hidden
      ? ["--window-position=-32000,-32000", "--disable-backgrounding-occluded-windows"] // off-screen, but never treated as occluded/hidden
      : ["--window-position=100,100"]), // visible runs: explicit position beats the profile's stored -32000 placement from hidden runs
    ...(opts.args ?? []),
    "about:blank",
  ];
  const { child, wsUrl } = await spawnBrowser(exe, args);
  if (opts.hidden) hideWindowsFromShell(child.pid!); // after the handshake the main window exists
  const conn = await CdpConnection.connect(wsUrl);
  const ctx = new BrowserContext(conn, child, exe, dataDir, opts.viewport);
  await ctx.init();
  return ctx;
}

// ---------------------------------------------------------------- context

/** CDP events BrowserContext routes to the page that owns the session. */
const ROUTED_EVENTS = [
  "Page.frameNavigated", "Page.navigatedWithinDocument",
  "Page.domContentEventFired", "Page.loadEventFired",
  "Page.fileChooserOpened",
  "Page.downloadWillBegin", "Page.downloadProgress",
  "Network.requestWillBeSent",
  "Network.responseReceived", "Network.loadingFinished", "Network.loadingFailed",
];

export class BrowserContext {
  readonly executablePath: string;
  /** The actual per-browser profile dir that was handed to --user-data-dir. */
  readonly userDataDir: string;
  #downloadDir: string | null = null;
  #conn: CdpConnection;
  #child: ChildProcess;
  #viewport: { width: number; height: number; screenWidth?: number; screenHeight?: number };
  #pages = new Map<string, Page>();    // sessionId -> Page
  #byTarget = new Map<string, Page>(); // targetId -> Page
  #onExit!: () => void;
  #onSigInt!: () => void;
  #onSigTerm!: () => void;

  constructor(conn: CdpConnection, child: ChildProcess, exe: string, dataDir: string, viewport: { width: number; height: number; screenWidth?: number; screenHeight?: number }) {
    this.#conn = conn;
    this.#child = child;
    this.executablePath = exe;
    this.userDataDir = dataDir;
    this.#viewport = viewport;
    // a crash (e.g. the Chrome 152 download bug) must fail every in-flight
    // send with a "closed" error, not hang the CLI
    child.once("exit", () => conn.dispose());
    this.#onExit = () => killTree(this.#child);
    this.#onSigInt = () => { killTree(this.#child); process.exit(130); };
    this.#onSigTerm = () => { killTree(this.#child); process.exit(143); };
    process.once("exit", this.#onExit);
    process.once("SIGINT", this.#onSigInt);
    process.once("SIGTERM", this.#onSigTerm);
  }

  /** Route the browser's native downloads into `dir` (instead of the user's
   *  Downloads folder) and turn on Page.downloadWillBegin/downloadProgress. */
  async setDownloadDir(dir: string): Promise<void> {
    await this.#conn.send("Browser.setDownloadBehavior",
      { behavior: "allow", downloadPath: dir, eventsEnabled: true });
    this.#downloadDir = dir;
  }

  /** @internal - where BrowserContext.setDownloadDir routed downloads. */
  downloadDirectory(): string | null { return this.#downloadDir; }

  pages(): Page[] { return [...this.#byTarget.values()]; }

  async newPage(): Promise<Page> {
    const { targetId } = await this.#conn.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
    return await this.#attach(targetId);
  }

  async close(): Promise<void> {
    this.#removeHooks();
    try { await this.#conn.send("Browser.close"); } catch { /* already dead */ }
    const { promise, resolve } = Promise.withResolvers<void>();
    const t = setTimeout(resolve, 5000);
    this.#child.once("exit", () => { clearTimeout(t); resolve(); });
    await promise; // graceful exit if it comes, force otherwise
    killTree(this.#child);
    this.#conn.dispose();
  }

  /** Leave the browser running when this process exits (--keep-open). */
  detach(): void { this.#removeHooks(); }

  /** @internal - a page closed itself; drop it from the lookup tables. */
  forget(page: Page): void {
    for (const [sid, p] of this.#pages) if (p === page) this.#pages.delete(sid);
    for (const [tid, p] of this.#byTarget) if (p === page) this.#byTarget.delete(tid);
  }

  /** @internal - wire event routing and adopt the browser's first tab. */
  async init(): Promise<void> {
    for (const m of ROUTED_EVENTS)
      this.#conn.on(m, (params, sessionId) => {
        if (sessionId) this.#pages.get(sessionId)?.handleEvent(m, params);
      });
    const { targetInfos } = await this.#conn.send<{ targetInfos: Array<{ targetId: string; type: string }> }>("Target.getTargets");
    for (const t of targetInfos) if (t.type === "page") await this.#attach(t.targetId);
  }

  async #attach(targetId: string): Promise<Page> {
    const { sessionId } = await this.#conn.send<{ sessionId: string }>(
      "Target.attachToTarget", { targetId, flatten: true });
    const page = new Page(this.#conn, this, sessionId, targetId, this.#viewport);
    this.#pages.set(sessionId, page);
    this.#byTarget.set(targetId, page);
    await page.init();
    return page;
  }

  #removeHooks(): void {
    process.off("exit", this.#onExit);
    process.off("SIGINT", this.#onSigInt);
    process.off("SIGTERM", this.#onSigTerm);
  }
}

// ---------------------------------------------------------------- page

/** CDP event payloads this layer listens for (trusted protocol shapes). */
interface FrameEvent { frame: { id: string; parentId?: string; url: string } }
interface NavigatedWithinDocumentEvent { frameId: string; url: string }
interface FileChooserEvent { backendNodeId?: number }
interface DownloadWillBeginEvent { suggestedFilename: string }
interface DownloadProgressEvent { state: "inProgress" | "completed" | "canceled" }
interface RequestWillBeSentEvent { request: { url: string; method?: string; postData?: string } }
interface ResponseReceivedEvent { requestId: string; response?: { url: string } }
interface NetworkDoneEvent { requestId: string }

export class Page {
  #conn: CdpConnection;
  #ctx: BrowserContext;
  #sessionId: string;
  #targetId: string;
  #viewport: { width: number; height: number; screenWidth?: number; screenHeight?: number };
  #mainFrameId: string | null = null;
  #url = "about:blank";
  #cdpWaiters = new Map<string, Set<(params: CdpParams) => void>>(); // temporary (goto)
  #handlers = new Map<string, Set<(arg: unknown) => void>>();       // user-facing ("response")
  #chooserWaiters: Array<(fc: FileChooser) => void> = [];
  #dlInfo: { suggestedFilename: string } | null = null; // from downloadWillBegin
  #dlWaiters: Array<(d: Download | Error) => void> = []; // resolved on completed/canceled
  #netState = new Map<string, "headers" | "done" | "failed">();
  #netWaiters = new Map<string, Set<(state: "done" | "failed") => void>>();
  defaultTimeout = 30_000;

  constructor(conn: CdpConnection, ctx: BrowserContext, sessionId: string, targetId: string, viewport: { width: number; height: number; screenWidth?: number; screenHeight?: number }) {
    this.#conn = conn;
    this.#ctx = ctx;
    this.#sessionId = sessionId;
    this.#targetId = targetId;
    this.#viewport = viewport;
  }

  /** @internal - commands are scoped to this page's target session. */
  send<T = unknown>(method: string, params: object = {}): Promise<T> {
    return this.#conn.send<T>(method, params, this.#sessionId).catch((err: unknown) => {
      const m = String((err as Error).message ?? err);
      // a dead session must surface as "closed" - flowworks's crash-recovery
      // (relaunch and retry) keys on that word
      if (/session|target/i.test(m) && /not found|invalid|closed/i.test(m))
        throw new Error(`target closed (${m})`);
      throw err;
    });
  }

  /** @internal */
  async init(): Promise<void> {
    await this.send("Page.enable");
    await this.send("Network.enable");
    await this.send("Page.setInterceptFileChooserDialog", { enabled: true });
    await this.#emulateViewport();
    const tree = await this.send<{ frameTree: { frame: { id: string; url: string } } }>("Page.getFrameTree");
    this.#mainFrameId = tree.frameTree.frame.id;
    this.#url = tree.frameTree.frame.url;
  }

  url(): string { return this.#url; }

  async waitForTimeout(ms: number): Promise<void> { await sleep(ms); }

  setDefaultTimeout(ms: number): void { this.defaultTimeout = ms; }

  async #emulateViewport(): Promise<void> {
    // Pin the viewport like Playwright's context viewport (geometry filters
    // in flowworks rely on the 1440x900 layout); scale 0 keeps the window's
    // device pixel ratio. Screen size is only overridden when explicitly
    // asked for: headed/hidden windows report the real screen, which is
    // exactly what a fingerprint comparison expects.
    const params: Record<string, unknown> = {
      width: this.#viewport.width, height: this.#viewport.height,
      deviceScaleFactor: 0, mobile: false,
    };
    if (this.#viewport.screenWidth !== undefined) params.screenWidth = this.#viewport.screenWidth;
    if (this.#viewport.screenHeight !== undefined) params.screenHeight = this.#viewport.screenHeight;
    await this.send("Emulation.setDeviceMetricsOverride", params);
  }

  /** @internal - route one CDP event to state updates and listeners. */
  handleEvent(method: string, params: CdpParams): void {
    switch (method) {
      case "Page.frameNavigated": {
        const p = params as unknown as FrameEvent;
        if (!p.frame.parentId) { this.#mainFrameId = p.frame.id; this.#url = p.frame.url; }
        return;
      }
      case "Page.navigatedWithinDocument": {
        const p = params as unknown as NavigatedWithinDocumentEvent;
        if (p.frameId === this.#mainFrameId) this.#url = p.url;
        return;
      }
      case "Page.domContentEventFired":
      case "Page.loadEventFired":
        // page-level markers for the main frame's DOMContentLoaded / load
        this.#cdpWaiters.get(method)?.forEach((h) => h(params));
        return;
      case "Page.fileChooserOpened": {
        const p = params as unknown as FileChooserEvent;
        const waiter = this.#chooserWaiters.shift();
        waiter?.(new FileChooser(this, p.backendNodeId));
        return;
      }
      case "Page.downloadWillBegin": {
        const p = params as unknown as DownloadWillBeginEvent;
        this.#dlInfo = { suggestedFilename: p.suggestedFilename };
        return;
      }
      case "Page.downloadProgress": {
        const p = params as unknown as DownloadProgressEvent;
        if (!this.#dlInfo || p.state === "inProgress") return;
        const info = this.#dlInfo;
        this.#dlInfo = null;
        let notify: (d: Download | Error) => void;
        while ((notify = this.#dlWaiters.shift()!)) {
          if (p.state === "completed") notify(new Download(this, info.suggestedFilename));
          else notify(new Error("the browser download was canceled"));
        }
        return;
      }
      case "Network.requestWillBeSent": {
        const p = params as unknown as RequestWillBeSentEvent;
        const hs = this.#handlers.get("request");
        if (hs) for (const h of hs) h(new CapturedRequest(p.request.url, p.request.method, p.request.postData));
        return;
      }
      case "Network.responseReceived": {
        const p = params as unknown as ResponseReceivedEvent;
        if (!p.response || this.#netState.has(p.requestId)) return;
        this.#netState.set(p.requestId, "headers");
        const hs = this.#handlers.get("response");
        if (hs) for (const h of hs) h(new Response(this, p.requestId, p.response.url));
        return;
      }
      case "Network.loadingFinished":
      case "Network.loadingFailed": {
        const p = params as unknown as NetworkDoneEvent;
        const state = method === "Network.loadingFinished" ? "done" : "failed";
        this.#netState.set(p.requestId, state);
        this.#netWaiters.get(p.requestId)?.forEach((h) => h(state));
        this.#netWaiters.delete(p.requestId);
        return;
      }
    }
  }

  async goto(url: string, opts: { waitUntil?: "domcontentloaded" | "load"; timeout?: number } = {}): Promise<void> {
    const timeout = opts.timeout ?? 30_000;
    // domContentEventFired / loadEventFired fire with Page.enable alone;
    // the nicer Page.lifecycleEvent stream needs setLifecycleEventsEnabled.
    const event = opts.waitUntil === "load" ? "Page.loadEventFired" : "Page.domContentEventFired";
    const settled = Promise.withResolvers<void>();
    const onFired = (): void => { settled.resolve(); };
    this.#cdpOn(event, onFired);
    try {
      const nav = await this.send<{ errorText?: string; sameDocumentNavigation?: boolean }>("Page.navigate", { url });
      if (nav.errorText) throw new Error(`could not load ${url} (${nav.errorText})`);
      if (!nav.sameDocumentNavigation)
        await withTimeout(settled.promise, timeout, `timed out loading ${url}`);
      await this.#emulateViewport(); // cross-process navigations drop the override
    } finally {
      this.#cdpOff(event, onFired);
    }
  }

  async evaluate<T = unknown>(expression: string): Promise<T> {
    const r = await this.send<{ result?: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>(
      "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails)
      throw new Error(`page.evaluate failed: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`.split("\n")[0]);
    return r.result?.value as T; // returnByValue: the expression's own result
  }

  on(kind: "response", h: (res: Response) => void): void;
  on(kind: "request", h: (req: CapturedRequest) => void): void;
  on(kind: string, h: (arg: unknown) => void): void {
    let set = this.#handlers.get(kind);
    if (!set) { set = new Set(); this.#handlers.set(kind, set); }
    set.add(h as (arg: unknown) => void);
  }

  off(kind: "response", h: (res: Response) => void): void;
  off(kind: "request", h: (req: CapturedRequest) => void): void;
  off(kind: string, h: (arg: unknown) => void): void {
    this.#handlers.get(kind)?.delete(h as (arg: unknown) => void);
  }

  #cdpOn(method: string, h: (params: CdpParams) => void): void {
    let set = this.#cdpWaiters.get(method);
    if (!set) { set = new Set(); this.#cdpWaiters.set(method, set); }
    set.add(h);
  }

  #cdpOff(method: string, h: (params: CdpParams) => void): void {
    this.#cdpWaiters.get(method)?.delete(h);
  }

  get keyboard(): { press(key: string): Promise<void> } {
    const codes: Record<string, { code: string; vk: number }> = {
      Escape: { code: "Escape", vk: 27 },
    };
    return {
      press: (key: string): Promise<void> => {
        const k = codes[key];
        if (!k) throw new Error(`keyboard.press('${key}') is not supported by the CDP layer`);
        const base = { key, code: k.code, windowsVirtualKeyCode: k.vk, nativeVirtualKeyCode: k.vk };
        return (async (): Promise<void> => {
          await this.send("Input.dispatchKeyEvent", { ...base, type: "keyDown" });
          await this.send("Input.dispatchKeyEvent", { ...base, type: "keyUp" });
        })();
      },
    };
  }

  get mouse(): { click(x: number, y: number, o?: { button?: "left" | "right" }): Promise<void> } {
    return { click: (x: number, y: number, o?: { button?: "left" | "right" }): Promise<void> =>
      this.dispatchMouse(x, y, o?.button ?? "left") };
  }

  /** @internal - trusted input events, what Playwright's clicks send. */
  async dispatchMouse(x: number, y: number, button: "left" | "right"): Promise<void> {
    const buttons = button === "right" ? 2 : 1; // bitmask: left=1, right=2
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, buttons, clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, buttons, clickCount: 1 });
  }

  async waitForEvent(kind: "filechooser", opts: { timeout?: number } = {}): Promise<FileChooser> {
    if (kind !== "filechooser") throw new Error(`waitForEvent('${kind}') is not supported by the CDP layer`);
    const { promise, resolve } = Promise.withResolvers<FileChooser>();
    this.#chooserWaiters.push(resolve);
    return withTimeout(promise, opts.timeout ?? 10_000, "timed out waiting for a file chooser");
  }

  /** Resolve when the page's next native download completes - requires
   *  BrowserContext.setDownloadDir to have been called. */
  async waitForDownload(opts: { timeout?: number } = {}): Promise<Download> {
    const { promise, resolve, reject } = Promise.withResolvers<Download>();
    this.#dlWaiters.push((d) => (d instanceof Download ? resolve(d) : reject(d)));
    return withTimeout(promise, opts.timeout ?? 60_000, "timed out waiting for the browser download");
  }

  /** The context this page belongs to. */
  context(): BrowserContext { return this.#ctx; }

  /** @internal - for Download.path() to resolve against. */
  downloadDirectory(): string | null { return this.#ctx.downloadDirectory(); }

  async waitForURL(pred: (u: URL) => boolean, opts: { timeout?: number } = {}): Promise<void> {
    const deadline = Date.now() + (opts.timeout ?? 30_000);
    while (Date.now() < deadline) {
      // evaluate fails mid-navigation; that just means "keep polling"
      const href = await this.evaluate<string>("location.href").catch(() => null);
      if (href !== null && pred(new URL(href))) return;
      await sleep(300);
    }
    throw new Error("timed out waiting for the page URL to match");
  }

  async screenshot(opts: { path: string; fullPage?: boolean }): Promise<void> {
    const params: Record<string, unknown> = { format: "png" };
    if (opts.fullPage) {
      const m = await this.evaluate<{ w: number; h: number }>(`(() => ({
        w: Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0),
        h: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
      }))()`);
      params.clip = { x: 0, y: 0, width: m.w, height: m.h, scale: 1 };
      params.captureBeyondViewport = true;
    }
    const { data } = await this.send<{ data: string }>("Page.captureScreenshot", params);
    writeFileSync(opts.path, Buffer.from(data, "base64"));
  }

  async close(): Promise<void> {
    this.#ctx.forget(this);
    await this.send("Target.closeTarget", { targetId: this.#targetId }).catch(() => {});
  }

  /** @internal - resolve when the response body finished loading. */
  async waitNetDone(requestId: string, timeout: number): Promise<"done" | "failed"> {
    const st = this.#netState.get(requestId);
    if (st === "done" || st === "failed") return st;
    const { promise, resolve } = Promise.withResolvers<"done" | "failed">();
    let set = this.#netWaiters.get(requestId);
    if (!set) { set = new Set(); this.#netWaiters.set(requestId, set); }
    set.add(resolve);
    try { return await withTimeout(promise, timeout, "timed out waiting for the response body"); }
    finally { set.delete(resolve); }
  }

  locator(selector: string): Locator {
    return new Locator(this, { selector });
  }

  getByRole(role: string, opts: { name?: TextFilter } = {}): Locator {
    return new Locator(this, { roleSel: ROLE_SELECTORS[role] ?? `[role="${role}"]`, name: serialize(opts.name) });
  }
}

const ROLE_SELECTORS: Record<string, string> = {
  button: 'button, [role="button"]',
  link: 'a, [role="link"]',
  menuitem: '[role="menuitem"]',
  option: '[role="option"], option',
};

// ---------------------------------------------------------------- captured responses

/** One captured network response, Playwright-shaped (url() + text()). */
export class Response {
  #page: Page;
  #requestId: string;
  #url: string;

  constructor(page: Page, requestId: string, url: string) {
    this.#page = page;
    this.#requestId = requestId;
    this.#url = url;
  }

  url(): string { return this.#url; }

  async text(): Promise<string> {
    const state = await this.#page.waitNetDone(this.#requestId, 30_000);
    if (state === "failed") throw new Error(`the response body for ${this.#url} was not loaded`);
    const r = await this.#page.send<{ body: string; base64?: boolean }>(
      "Network.getResponseBody", { requestId: this.#requestId });
    return r.base64 ? Buffer.from(r.body, "base64").toString("utf8") : r.body;
  }
}

/** One captured network request (requestWillBeSent), for inspection. */
export class CapturedRequest {
  #url: string;
  #method: string;
  #postData: string | null;

  constructor(url: string, method: string | undefined, postData: string | undefined) {
    this.#url = url;
    this.#method = method ?? "GET";
    this.#postData = postData ?? null;
  }

  url(): string { return this.#url; }
  method(): string { return this.#method; }
  postData(): string | null { return this.#postData; }
}

/** Intercepted <input type=file> chooser: hand it local files. */
export class FileChooser {
  #page: Page;
  #backendNodeId?: number;

  constructor(page: Page, backendNodeId?: number) {
    this.#page = page;
    this.#backendNodeId = backendNodeId;
  }

  async setFiles(paths: string[]): Promise<void> {
    if (this.#backendNodeId === undefined) throw new Error("this file chooser has no settable input");
    await this.#page.send("DOM.setFileInputFiles",
      { files: paths.map((p) => path.resolve(p)), backendNodeId: this.#backendNodeId });
  }
}

/** A completed native browser download, moved into place by the caller. */
export class Download {
  #page: Page;
  #name: string;

  constructor(page: Page, suggestedFilename: string) {
    this.#page = page;
    this.#name = suggestedFilename;
  }

  suggestedFilename(): string { return this.#name; }

  /** Where the file landed: the configured download dir + suggested name. */
  path(): string {
    const dir = this.#page.downloadDirectory();
    if (dir === null) throw new Error("no download directory was configured");
    return path.join(dir, this.#name);
  }
}

// ---------------------------------------------------------------- locators

/** Runs inside the page: find the first element matching the serialized
 *  spec (role selector + name/hasText/hasNotText filters) and extract
 *  whatever the caller's op needs. Regexes arrive as {__rx, source, flags}. */
const QUERY = `function (spec) {
  const norm = (s) => (s == null ? "" : String(s)).replace(/\\s+/g, " ").trim();
  const isRe = (f) => !!f && typeof f === "object" && !!f.__rx;
  const label = (el) => norm(el.getAttribute("aria-label") || el.innerText || el.textContent);
  const text = (el) => norm(el.innerText || el.textContent);
  const match = (el, f, kind) => {
    if (!f) return true;
    const s = kind === "name" ? label(el) : text(el);
    return isRe(f) ? new RegExp(f.source, f.flags).test(s) : s.toLowerCase().includes(norm(f).toLowerCase());
  };
  const sel = spec.selector || spec.roleSel;
  let el = null;
  for (const cand of document.querySelectorAll(sel)) {
    if (!match(cand, spec.name, "name")) continue;
    if (!match(cand, spec.hasText, "text")) continue;
    if (spec.hasNotText && match(cand, spec.hasNotText, "text")) continue;
    el = cand;
    break;
  }
  if (!el) return null;
  switch (spec.op) {
    case "probe": {
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { visible: r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none",
               disabled: el.matches(":disabled") || el.getAttribute("aria-disabled") === "true" };
    }
    case "spot": {
      el.scrollIntoView({ block: "center", inline: "center" });
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      // hit-target check: the point must land on the element or on
      // something it contains / that contains it (label spans, wrappers)
      const hit = document.elementFromPoint(x, y);
      const ok = !!hit && (hit === el || el.contains(hit) || hit.contains(el));
      return { x, y, ok };
    }
    case "text": return el.innerText;
    case "attr": return el.getAttribute(spec.arg);
    default: return {};
  }
}`;

interface SerializedSpec {
  selector?: string;
  roleSel?: string;
  name?: { __rx: true; source: string; flags: string } | string;
  hasText?: { __rx: true; source: string; flags: string } | string;
  hasNotText?: { __rx: true; source: string; flags: string } | string;
  op?: string;
  arg?: string;
}

export class Locator {
  #page: Page;
  #spec: SerializedSpec;

  constructor(page: Page, spec: SerializedSpec) {
    this.#page = page;
    this.#spec = spec;
  }

  /** Locators here always resolve to the first matching element. */
  first(): Locator { return this; }

  filter(f: { hasText?: TextFilter; hasNotText?: TextFilter }): Locator {
    return new Locator(this.#page, {
      ...this.#spec,
      hasText: serialize(f.hasText) ?? this.#spec.hasText,
      hasNotText: serialize(f.hasNotText) ?? this.#spec.hasNotText,
    });
  }

  page(): Page { return this.#page; }

  toString(): string {
    const bits = [this.#spec.selector ?? this.#spec.roleSel];
    for (const f of [this.#spec.name, this.#spec.hasText, this.#spec.hasNotText]) {
      if (f === undefined) continue;
      bits.push(typeof f === "string" ? JSON.stringify(f) : `/${f.source}/${f.flags}`);
    }
    return bits.join(" ");
  }

  /** Caller-supplied generic: the shape of whatever the op extracts. */
  async #run<T = Record<string, unknown> | null>(op: string, arg?: string): Promise<T> {
    return this.#page.evaluate<T>(`(${QUERY})(${JSON.stringify({ ...this.#spec, op, arg })})`);
  }

  async #probe(): Promise<Probe | null> {
    try { return await this.#run<Probe | null>("probe"); }
    catch (e) { if (isClosed(e)) throw e; return null; } // nav in progress, etc.
  }

  async isVisible(): Promise<boolean> {
    const p = await this.#probe();
    return p?.visible === true;
  }

  async isEnabled(): Promise<boolean> {
    const p = await this.#probe();
    if (!p) throw new Error(`element not found: ${this}`);
    return p.disabled !== true;
  }

  async innerText(): Promise<string> {
    return (await this.#run<string | null>("text").catch(() => null)) ?? "";
  }

  async getAttribute(name: string): Promise<string | null> {
    return await this.#run<string | null>("attr", name).catch(() => null);
  }

  async waitFor(state: { state: "visible"; timeout?: number }): Promise<void> {
    const deadline = Date.now() + (state.timeout ?? this.#page.defaultTimeout);
    for (;;) {
      const p = await this.#probe(); // rethrows when the browser died
      if (p?.visible === true) return;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${this} to become visible`);
      await sleep(250);
    }
  }

  async click(opts: { timeout?: number } = {}): Promise<void> {
    const deadline = Date.now() + (opts.timeout ?? this.#page.defaultTimeout);
    for (;;) {
      const probe = await this.#probe(); // rethrows when the browser died
      if (probe?.visible) {
        const first = await this.#spot();
        if (first?.ok) {
          // Playwright's stability check: moving elements (menus opening,
          // panels repositioning) must be at rest before we dispatch
          await sleep(100);
          const second = await this.#spot();
          if (second?.ok && Math.abs(second.x - first.x) < 2 && Math.abs(second.y - first.y) < 2) {
            await this.#page.dispatchMouse(second.x, second.y, "left");
            return;
          }
        }
      }
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${this} to be clickable`);
      await sleep(100);
    }
  }

  async #spot(): Promise<{ x: number; y: number; ok: boolean } | null> {
    return await this.#run<{ x: number; y: number; ok: boolean } | null>("spot")
      .catch((e: unknown) => { if (isClosed(e)) throw e; return null; });
  }

  async fill(text: string): Promise<void> {
    await this.click(); // focus the editable element
    // trusted ctrl+A + IME-style insert: the exact keystrokes behind
    // Playwright's fill(), accepted by any contenteditable editor
    const ctrl = { key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17, nativeVirtualKeyCode: 17 };
    const a = { key: "a", code: "KeyA", windowsVirtualKeyCode: 65, nativeVirtualKeyCode: 65 };
    const page = this.#page;
    await page.send("Input.dispatchKeyEvent", { ...ctrl, type: "keyDown", modifiers: 2 });
    await page.send("Input.dispatchKeyEvent", { ...a, type: "keyDown", modifiers: 2 });
    await page.send("Input.dispatchKeyEvent", { ...a, type: "keyUp", modifiers: 2 });
    await page.send("Input.dispatchKeyEvent", { ...ctrl, type: "keyUp" });
    await page.send("Input.insertText", { text });
  }
}

interface Probe { visible: boolean; disabled: boolean }

function serialize(f: TextFilter | undefined): SerializedSpec["name"] {
  if (f === undefined) return undefined;
  return f instanceof RegExp ? { __rx: true, source: f.source, flags: f.flags } : f;
}
