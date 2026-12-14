# Project Context

## Purpose

flowworks generates images with Google Flow's Nano Banana models (Nano Banana 3,
Nano Banana 2.1, Nano Banana 2 Lite) from the command line. Each run creates a
fresh Flow project, configures model/count/aspect ratio, sends the prompt,
waits for the result, saves the image (1K or 2K), and deletes its project.
It prints each saved file's absolute path as the last lines of stdout so shell
scripts can capture the result: file=$(flowworks "a cat astronaut").
It also serves the same generation flow to MCP hosts as a local stdio MCP
server (`flowworks mcp`) exposing `generate_image`, `check_login`, and `login`
tools.

## Scope

- Included: text-to-image generation through Google Flow, optional reference
  images, 1K download and 2K upscale download, per-browser sign-in profiles,
  and a local stdio MCP server exposing the same generation to MCP hosts
  (credentials never pass through MCP tool arguments).
- Excluded: Flow's video generation; storing or typing Google credentials
  (only the browser's own session cookies persist, in the automation profile).

## Architecture and relationships

- **src/cli.ts** — everything: CLI parsing, the MCP server (stdio JSON-RPC),
  the shared generation/sign-in core both transports call, the Flow steps
  (project creation, settings-chip configuration, prompt entry, generation
  wait, downloads, project cleanup), and all user-facing output.
- **src/cdp.ts** — hand-rolled Chrome DevTools Protocol layer: browser discovery
  and launch, a Playwright-shaped Page/Locator API over the DevTools WebSocket.
- No other source files; package.json declares no dependencies.
