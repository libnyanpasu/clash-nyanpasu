# Tray icon presets

Windows settings offer two presets through the existing custom-icon upload RPC.
Applying a preset replaces the saved normal, TUN, and system-proxy icons; each
state can still be customized afterwards. Reset restores the original cat icon.
The three uploads are sequential: a failed upload may leave earlier states changed;
the settings refresh the saved icons even after failure.

| Preset      | Normal              | TUN              | System proxy              |
| ----------- | ------------------- | ---------------- | ------------------------- |
| Minimal cat | `cat/normal.png`    | `cat/tun.png`    | `cat/system-proxy.png`    |
| Mascot      | `mascot/normal.png` | `mascot/tun.png` | `mascot/system-proxy.png` |

The mascot assets are 192 × 192 RGBA PNGs, resized from `new-tray/win-normal.png`,
`new-tray/win-tun.png`, and `new-tray/win-sys.png` with macOS `sips -z 192 192`.
They preserve the source artwork and fit the existing 1 MiB upload limit. The
backend generates the DPI-scaled tray cache with its existing Lanczos3 resizer.

macOS continues to use `macos/template.png` as a template image. The entire tray
icon customization UI is hidden there: passing colored round mascot artwork through template
rendering would lose its internal color detail. A future macOS mascot option
needs a separately designed monochrome glyph or explicit non-template rendering;
it must also handle startup and subsequent tray refreshes consistently.

## Generated cat icons

The `cat/*.png` icons are generated from the frontend logos in
`frontend/nyanpasu/src/assets/image/`; do not edit them by hand. After changing a
logo, run `pnpm run generate:tray-icons` and commit the PNGs; `pnpm run
lint:tray-icons` fails when they no longer match their logos.

| Logo             | Icon                    | Fill      |
| ---------------- | ----------------------- | --------- |
| `logo-white.svg` | `normal.png`            | `#FFFFFF` |
| `logo-black.svg` | `normal-dark.png`       | `#141414` |
| `logo-pink.svg`  | `system-proxy.png`      | `#E91E63` |
| `logo-blue.svg`  | `tun.png`               | `#1867C0` |
| `logo-navy.svg`  | `transparent-proxy.png` | `#283593` |

Each icon is a 192 × 192 RGBA PNG with the cat filling its height and centered
across, the size of the hand-exported icons it replaces. Any margin would only
shrink the cat in the tray, which scales the whole square to its slot; on
macOS the tray loader adds the menu bar's padding itself. The tray loader reads
the PNGs; application and installer icons remain at `icons/`.
