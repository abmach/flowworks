---
id: 0003
status: accepted
significance: architectural
date: 2026-12-11
---

# Download the generated original in-page; generate at the requested resolution

## Context

Flow's Dec 2026 redesign removed every download mechanism gflow relied on:
tile <img> srcs became session-bound asb proxy URLs serving WebP previews
(plain HTTP GET returns an HTML page, not the image), the Download menu's
"Original size" click fires an RPC with no image payload and starts no
browser download, and "2K Upscaled" native downloads are cancelled — though
its SPrCad RPC still returns the image as base64. Generation resolution
became a per-model setting: only Nano Banana 3 exposes a 1k/2k radio;
Nano Banana 2.1 and 2 Lite always generate at 1K. The Download menu's
4K/8K entries are paid tiers.

## Decision

Set Nano Banana 3's generation resolution from --scale and download the
generated original by fetching the tile's asb URL in-page with credentials,
rewriting its size suffix to =s4096 and dropping the -rw WebP rewrite,
which serves the JPEG at native size. On models without a resolution
radio, fetch the 1K original the same way, except --scale 2k, which clicks
"2K Upscaled" and writes the SPrCad RPC's base64 image, falling back to
the 1K original with a warning on rejection.

## Rationale

Verified live 2026-12-11 at both tiers (details in system.md): the
in-page fetch returns the generated JPEG (e.g. 1344×756 at 1K settings,
2720×1530 at 2K on Nano Banana 3), and SPrCad returns a 2752×1536 image
for 2.1 at --scale 2k. The alternatives — Node-side fetch of the tile URL
and menu-click native downloads — return HTML and cancelled downloads
respectively under the new UI.

## Alternatives considered

- Node-side fetch of the tile URL — returns the Flow app HTML, not an image.
- Menu "Original size" click + native download — download is cancelled.
- Menu "2K Upscaled" for every 2K request including Nano Banana 3 —
  unnecessary where the model generates at 2K natively, and its menu
  entry does not exist for a 2K generation (only 4K/8K, paid).

## Consequences

- --scale semantics changed on Nano Banana 3: it selects generation
  resolution, so a 2K request produces a 2K generation (no 1K download
  of it exists), at 2K generation cost/time.
- The asb URL suffix contract (=s<n>-rw) is an observed live-UI fact,
  not an API; a future Flow redesign can break it, as this one broke
  its predecessor. Rewriting to =s4096 caps at the source size.
