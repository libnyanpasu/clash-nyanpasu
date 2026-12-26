# Tray icons

Every platform shows the same colored cats: white or black while no proxy is
on, pink for the system proxy, blue for TUN and, on Linux with Mihomo, navy for
the transparent proxy. TUN wins over the transparent proxy, which wins over the
system proxy.

The normal cat follows the `tray_normal_icon_tone` setting. On Windows, `auto`
shows the black cat on a light taskbar and the white cat on a dark one, read
from `SystemUsesLightTheme`, and repaints when it changes. Linux cannot tell a
panel's color, and macOS does not offer automatic black/white switching or the
black cat, so both show the white cat. A normal icon the user stored replaces
the cat whatever the tone.

On macOS the tray cache centers the icon in a transparent 22 pt square at 18 pt,
as menu bar items expect; Windows and Linux fill a 32 px square. The cache is
rendered for the largest display scale factor.

## Presets

The tray settings offer the cats (automatic, white or black) and the mascot
through the existing custom-icon upload RPC. A cat preset removes the stored
icons so the bundled ones show; the mascot preset uploads its artwork into every
state, the Linux transparent proxy state taking the TUN artwork. Each state can
still be customized afterwards. The uploads are sequential: a failed upload may
leave earlier states changed; the settings refresh the saved icons even after
failure.

| Preset | Normal              | TUN              | System proxy              |
| ------ | ------------------- | ---------------- | ------------------------- |
| Mascot | `mascot/normal.png` | `mascot/tun.png` | `mascot/system-proxy.png` |

The mascot assets are 192 × 192 RGBA PNGs, resized from `new-tray/win-normal.png`,
`new-tray/win-tun.png`, and `new-tray/win-sys.png` with macOS `sips -z 192 192`.
They preserve the source artwork and fit the existing 1 MiB upload limit. The
backend generates the DPI-scaled tray cache with its existing Lanczos3 resizer.

## Generated cat icons

The `cat/*.png` icons are generated from the frontend logos in
`frontend/nyanpasu/src/assets/image/`; do not edit them by hand. After changing a
logo, run `pnpm run ops gen tray-icons` and commit the PNGs; `pnpm run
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

## Easter egg window icons

The same command renders `icons/easter-eggs/<look>.png`, the window icons of
the logo's holiday looks, from `logo.svg` and the accessory art in
`frontend/nyanpasu/src/assets/image/easter-eggs/`. Each is 512 × 512 on the
canvas of the original Christmas icon (`logo-christmas.png`): the cat keeps the
app icon's size, and the accessories must stay inside that canvas, which
`lint:tray-icons` and its tests check. The tray does not wear the looks yet.

Each look also has a 1024 × 1024 macOS Dock icon,
`icons/easter-eggs/macos/<look>.png`. macOS neither rounds nor pads an icon it is
given, so the canvas above is scaled onto a white tile with the shape of Apple's
icon template (the iOS 27 Icon Templates), inside the same margin as the bundled
`icon.icns`, so the Dock icon is as large as that one. The cat keeps the size it
has there, and is centered optically on the tile, where the template's grid
crosses: down by the extent of the cat with its accessory, across by the cat's
body, which the accessory pulls half of the way towards the middle of the body and
the accessory together, and the tail does not count. The generator reads the tile from
`scripts/src/generate/tray-icons/macos-icon-tile.png`: the alpha of an Icon
Composer export of the template, so the corners are Apple's own. The app sets the
icon as its application icon, and the bundled icon returns when the logo wears no
look.
