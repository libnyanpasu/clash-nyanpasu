# nyanpasu-widget

The network statistic widget: a small frameless, always-on-top window that
shows the traffic totals and speeds the application sends it. It runs in its
own process so the main window's webview and GPU state never load into it,
and it is written in [Slint](https://slint.dev) with the software renderer on
Windows and macOS to stay under 30 MB of working set.

It has three looks in two sizes, and the application tells it which to show:

| Style     | Content                                                      | `large`  | `small`  |
| --------- | ------------------------------------------------------------ | -------- | -------- |
| `numbers` | speeds and totals beside the cat                             | 236 × 60 | 104 × 36 |
| `curve`   | the download speed of the last minute as a curve             | 212 × 92 | 116 × 38 |
| `tinted`  | the surface takes a theme color while the proxy or TUN is on | 220 × 64 | 182 × 28 |

A click opens the application, dragging moves the window, and a right click
opens a menu to switch the proxy, the mode and the size. Wayland has no menu,
since a client cannot place a window there.

## Running

The application starts the widget as `clash-nyanpasu statistic-widget`;
`nyanpasu-statistic-widget` runs the same code standalone. Either way the process connects back to the application before it
opens a window:

1. the parent creates a `nyanpasu-local-channel` one-shot server and passes
   its bootstrap in `NYANPASU_LOCAL_CHANNEL` (`Bootstrap::ENV`);
2. the widget connects with a blocking client, so the widget binary links no
   async runtime;
3. the parent sends `Message::Init` with the layout, the theme, the texts, the
   proxy state and the logo, then what changes about them, and finally
   `Message::Stop`. A closed channel counts as `Stop`;
4. the widget sends a `WidgetEvent` for what the user asks for, and the parent
   answers one that did not work with `Message::ActionFailed`.

`nyanpasu_widget_protocol::ipc` wraps both ends: the `ipc` feature is the
widget's, `ipc-host` adds the application's Tokio server.

Without the variable, or without a server to connect to, the widget never
opens a window: the standalone binary returns the error (exit code 1), and the
application's subcommand panics with it (exit code 101).

The renderer is `software` on Windows and macOS and `femtovg` (OpenGL) on
Linux. `SLINT_BACKEND` overrides it, e.g. `SLINT_BACKEND=winit-software` on
Linux where no GL driver is usable.

## Tests

`cargo test -p nyanpasu-widget` covers the value formatting, the curve and the
menu, and renders every layout headless. The render test checks that the
widest values fit, that the corners are transparent, that an image logo is
drawn exactly as `logo::rasterize` produced it, and the click, state and
failure feedback. With `NYANPASU_MATERIAL_SNAPSHOT_DIR` set, it saves its renders
there.

See [DESIGN.md](DESIGN.md) for the resource budget, the renderer choice per
platform, the macOS measurements and the open Linux work.
