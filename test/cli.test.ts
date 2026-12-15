import { describe, expect, test } from "bun:test";
import { parseArgs, toolOptions, rpcRejectReason, detectImageFormat, outputPathFor, McpToolError } from "../src/cli.ts";
import { browserKey, CdpConnection } from "../src/cdp.ts";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

// parseArgs exits the process on invalid input (fail()), so only valid-input
// and pure-function paths are exercised here; invalid cases go through
// toolOptions, which throws instead.
describe("parseArgs", () => {
  test("defaults: Nano Banana 3, 16:9, x1, 1k, prompt joined from words", () => {
    const o = parseArgs(["a", "cat", "astronaut"]);
    expect(o.mode).toBe("generate");
    expect(o.prompt).toBe("a cat astronaut");
    expect(o.model).toBe("Nano Banana 3");
    expect(o.ratio).toBe("16:9");
    expect(o.count).toBe(1);
    expect(o.scale).toBe("1k");
  });

  test("aliases canonicalize; --flag=value forms parse", () => {
    expect(parseArgs(["p", "--model", "Nano Banana Pro"]).model).toBe("Nano Banana 3");
    expect(parseArgs(["p", "--model=nano banana 2"]).model).toBe("Nano Banana 2.1");
    const o = parseArgs(["p", "--ratio=9:16", "--count=3", "--scale=2K", "--thinking=High"]);
    expect(o.ratio).toBe("9:16");
    expect(o.count).toBe(3);
    expect(o.scale).toBe("2k");
    expect(o.thinking).toBe("high");
  });

  test("modes: login / mcp / help / version", () => {
    expect(parseArgs(["login"]).mode).toBe("login");
    expect(parseArgs(["mcp"]).mode).toBe("mcp");
    expect(parseArgs(["--help"]).mode).toBe("help");
    expect(parseArgs(["--version"]).mode).toBe("version");
  });

  test("reference images must exist and be png/jpg/webp", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fw-test-"));
    const img = path.join(dir, "ref.png");
    fs.writeFileSync(img, "x");
    expect(parseArgs(["p", "--ref", img]).refs).toEqual([img]);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test("help/version skip validation (F6)", () => {
    expect(parseArgs(["--help", "--model", "bogus"]).mode).toBe("help");
    expect(parseArgs(["--version", "--count", "99"]).mode).toBe("version");
  });
});

describe("toolOptions", () => {
  test("defaults match the CLI and force hidden + no-login", () => {
    const { opts, returnImage } = toolOptions({ prompt: "a fox" });
    expect(opts.model).toBe("Nano Banana 3");
    expect(opts.ratio).toBe("16:9");
    expect(opts.count).toBe(1);
    expect(opts.scale).toBe("1k");
    expect(opts.hidden).toBe(true);
    expect(opts.noLogin).toBe(true);
    expect(returnImage).toBe(false);
  });

  test("aliases canonicalize", () => {
    expect(toolOptions({ prompt: "p", model: "Nano Banana Pro" }).opts.model).toBe("Nano Banana 3");
    expect(toolOptions({ prompt: "p", model: "Nano Banana 2" }).opts.model).toBe("Nano Banana 2.1");
  });

  test("invalid values throw McpToolError", () => {
    expect(() => toolOptions({})).toThrow(McpToolError);
    expect(() => toolOptions({ prompt: "p", count: 5 })).toThrow("count");
    expect(() => toolOptions({ prompt: "p", count: 1.5 })).toThrow("count");
    expect(() => toolOptions({ prompt: "p", ratio: "1:2" })).toThrow("ratio");
    expect(() => toolOptions({ prompt: "p", ref_paths: ["/nonexistent/x.png"] })).toThrow("not found");
  });
});

describe("rpcRejectReason", () => {
  test("extracts the reason from a rejected SPrCad envelope", () => {
    const envelope: unknown[] = [
      ["wrb.fr", "SPrCad", null, null, null,
        [7, null, [["google.rpc.ErrorInfo", ["PUBLIC_ERROR_UNUSUAL_ACTIVITY"]]]],
        "generic"],
    ];
    expect(rpcRejectReason(envelope)).toBe("PUBLIC_ERROR_UNUSUAL_ACTIVITY");
  });

  test("returns null when no reason is present", () => {
    expect(rpcRejectReason([])).toBeNull();
    expect(rpcRejectReason([["wrb.fr", "SPrCad", "not-json"]])).toBeNull();
  });
});

describe("browserKey", () => {
  test("Chrome vs Chromium disambiguation and normalization", () => {
    // browserKey consumes host-native exe paths, so feed it the host's own
    // separators (a Windows path on POSIX makes basename a no-op — CI runs
    // Linux, development runs Windows).
    if (process.platform === "win32") {
      expect(browserKey("C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe")).toBe("chrome");
      expect(browserKey("C:\\Chromium\\Application\\chrome.exe")).toBe("chromium");
    } else {
      expect(browserKey("/opt/google/chrome/chrome")).toBe("chrome");
      expect(browserKey("/opt/chromium/chrome")).toBe("chromium");
    }
    expect(browserKey("msedge")).toBe("msedge");
  });
});

// Minimal WebSocket stand-in: emits "open", optionally answers sends.
class FakeWebSocket {
  #listeners = new Map<string, Array<(ev?: unknown) => void>>();
  #respond: boolean;
  constructor(_url: string, respond = false) {
    this.#respond = respond;
    queueMicrotask(() => this.#emit("open"));
  }
  addEventListener(type: string, h: (ev?: unknown) => void): void {
    const list = this.#listeners.get(type) ?? [];
    list.push(h);
    this.#listeners.set(type, list);
  }
  removeEventListener(): void {}
  send(data: string): void {
    if (!this.#respond) return;
    const { id } = JSON.parse(data) as { id: number };
    queueMicrotask(() => this.#emit("message", { data: JSON.stringify({ id, result: { ok: true } }) }));
  }
  close(): void {}
  #emit(type: string, ev?: unknown): void {
    for (const h of this.#listeners.get(type) ?? []) h(ev);
  }
}

describe("CdpConnection.send timeout (F3)", () => {
  test("rejects when the browser never answers, then fails fast", async () => {
    const real = globalThis.WebSocket;
    globalThis.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    try {
      const conn = await CdpConnection.connect("ws://fake");
      await expect(conn.send("Runtime.evaluate", {}, undefined, 25)).rejects.toThrow(/timed out after 25ms/);
      // Connection is disposed after a timeout: later calls reject immediately.
      await expect(conn.send("Page.enable")).rejects.toThrow(/timed out after 25ms/);
    } finally {
      globalThis.WebSocket = real;
    }
  });

  test("resolves when the browser answers", async () => {
    const real = globalThis.WebSocket;
    globalThis.WebSocket = class extends FakeWebSocket {
      constructor(url: string) { super(url, true); }
    } as unknown as typeof WebSocket;
    try {
      const conn = await CdpConnection.connect("ws://fake");
      await expect(conn.send("Page.enable")).resolves.toEqual({ ok: true });
      conn.dispose();
    } finally {
      globalThis.WebSocket = real;
    }
  });
});

describe("detectImageFormat", () => {
  test("sniffs JPEG, PNG (transparent), and WebP magic bytes", () => {
    expect(detectImageFormat(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toEqual({ ext: ".jpeg", mime: "image/jpeg" });
    expect(detectImageFormat(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toEqual({ ext: ".png", mime: "image/png" });
    const webp = new Uint8Array(12);
    webp.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
    webp.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP
    expect(detectImageFormat(webp)).toEqual({ ext: ".webp", mime: "image/webp" });
  });

  test("rejects non-images and truncated headers", () => {
    expect(detectImageFormat(new TextEncoder().encode("<html>not an image</html>"))).toBeNull();
    expect(detectImageFormat(new Uint8Array([]))).toBeNull();
    expect(detectImageFormat(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBeNull(); // RIFF alone
  });
});

describe("outputPathFor", () => {
  const png = { ext: ".png", mime: "image/png" };
  const jpeg = { ext: ".jpeg", mime: "image/jpeg" };

  test("default and extensionless names take the served format's extension", () => {
    expect(path.basename(outputPathFor("", 0, 1, jpeg, 123))).toBe("flowworks-123.jpeg");
    expect(path.basename(outputPathFor("", 0, 1, png, 123))).toBe("flowworks-123.png");
    expect(path.basename(outputPathFor("art/logo", 0, 1, png, 123))).toBe("logo.png");
  });

  test("an explicit --out extension is kept verbatim", () => {
    expect(path.basename(outputPathFor("art/logo.png", 0, 1, png, 123))).toBe("logo.png");
    expect(path.basename(outputPathFor("art/logo.jpg", 0, 1, jpeg, 123))).toBe("logo.jpg");
    expect(path.basename(outputPathFor("art/logo.jpeg", 0, 1, png, 123))).toBe("logo.jpeg");
  });

  test("count > 1 inserts -1..-N before the extension", () => {
    expect(path.basename(outputPathFor("", 0, 3, png, 123))).toBe("flowworks-123-1.png");
    expect(path.basename(outputPathFor("art/logo", 2, 3, png, 123))).toBe("logo-3.png");
    expect(path.basename(outputPathFor("art/logo.png", 1, 3, png, 123))).toBe("logo-2.png");
  });
});

describe("valid ratios", () => {
  test("every dropdown ratio passes generation-option validation", () => {
    for (const ratio of ["8:1", "4:1", "21:9", "16:9", "3:2", "4:3", "5:4", "1:8", "1:4", "9:16", "2:3", "3:4", "4:5", "1:1"]) {
      expect(toolOptions({ prompt: "x", ratio }).opts.ratio).toBe(ratio);
    }
  });
});
