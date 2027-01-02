# Design language and color system

Clash Nyanpasu follows **Material 3 Expressive (2025 spec)** and the **Android 17** tonal surface language. Surface hierarchy is expressed through tonal contrast (`surface-container-*`) rather than drop shadows, hairline dividers, or opacity hacks.

## Package ownership

| Layer                              | Owning path                                                                                                                     | Responsibility                                                                                                                                                                                                                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dynamic color engine & design spec | `nyanpasu-color` and `nyanpasu-theme` in [nyanpasu-slint](https://github.com/libnyanpasu/nyanpasu-slint), `frontend/theme/src/` | Compute 49 M3E color roles and the syntax colors from a source color (Rust), and turn them into CSS variables, the machine-readable design spec (`SURFACE_LADDER`, `SHAPE_SCALE`, `M3E_MOTION_SPEC`, `CONTRAST_PAIRS`), fallback CSS variables and shared Tailwind v4 `@theme` tokens (`tokens.css`). |
| App Tailwind & motion entry        | `frontend/nyanpasu/src/assets/styles/tailwind.css`                                                                              | Import `@nyanpasu/theme/styles/tokens.css` and `@nyanpasu/ui/styles.css`, and add app-specific row animations and logo rules.                                                                                                                                                                         |
| Theme provider & cache             | `frontend/nyanpasu/src/components/providers/theme-provider.tsx`                                                                 | Resolve `light`/`dark`/`system` mode, inject generated CSS variables, and persist the validated palette (`theme-v3`, `utils/theme-cache.ts`), which `main.tsx` applies before React renders.                                                                                                          |
| Reusable UI primitives             | `frontend/ui/src/`, `frontend/ui/src/styles.css`                                                                                | Enforce semantic surface, state-layer, glass, animation, and accessibility rules across all controls while preserving `data-slot` contracts.                                                                                                                                                          |
| Living UI Gallery & spec explorer  | `frontend/gallery/src/`                                                                                                         | Standalone M3E/A17 workbench (`pnpm run gallery:dev`) consuming `@nyanpasu/theme` and `@nyanpasu/ui` as a pure external consumer.                                                                                                                                                                     |
| App chrome & pages                 | `frontend/nyanpasu/src/`                                                                                                        | Compose screens using the standardized tonal staircase below without introducing custom surface aliases or dark-mode role inversions.                                                                                                                                                                 |

## Dynamic color engine and spec selection

`nyanpasu-theme`, a Rust port of the `DynamicScheme` styles of Material Color Utilities, is the only code that computes theme colors. TypeScript formats what it returns and computes no colors of its own:

- **Who runs it:** the application asks its backend over RPC (`generate_themes`, and `get_hct_color` and `get_colors_from_hct` for the color picker), the same for the desktop window and the Web UI. The gallery has no backend and builds the same crate to WebAssembly (`@nyanpasu/theme/wasm`, `pnpm run ops gen theme-wasm`).
- **Consistency:** `@material/material-color-utilities` is the reference, only in tests. The vector files of the Rust tests are written from it, and `wasm.test.ts` compares both over random inputs.
- **Default scheme:** `tonal_spot` with `specVersion: '2025'` and `contrastLevel: 0` (default source `#1867c0`, `DEFAULT_SOURCE`). It stays faithful to the user's color and keeps neutral surfaces calm for dense productivity screens (tables, logs, settings, editors).
- **Options:** a `ThemeRequest` takes a source color, one of nine variants (`tonal_spot`, `expressive`, `fidelity`, `content`, `neutral`, `monochrome`, `vibrant`, `rainbow`, `fruit_salad`), a contrast level and the `'2025'` or `'2021'` spec.
- **Emitted roles:** All 49 M3E color roles are generated for both `light` and `dark`, including `surface-dim`, `surface-bright`, the 5-level `surface-container-{lowest,low,default,high,highest}` scale, `surface-tint`, and all `primary`/`secondary`/`tertiary` `*-fixed*` roles.
- **Fallback and caching:** `frontend/theme/src/styles/default-theme.css` ships the theme of the default source for the first paint and tests; `default-theme.test.ts` generates it. `utils/theme-cache.ts` validates the cached palette with `isValidThemePalette()` so stale or incomplete caches fall back safely.

## Standardized A17 tonal surface ladder

Every adjacent region in the application steps monotonically across M3E surface tones so chrome, navigation, canvas, and cards separate cleanly in both modes without border clutter:

| UI region                                                  | Light mode (tone)                | Dark mode (tone)                 | Tailwind classes                                        |
| ---------------------------------------------------------- | -------------------------------- | -------------------------------- | ------------------------------------------------------- |
| Window titlebar (`WindowHeader`)                           | `primary-container` (80)         | `primary-container` (35)         | `bg-primary-container text-on-primary-container`        |
| Top navigation bar & editor toolbar (`AppNavbar`, toolbar) | `secondary-container` (90)       | `secondary-container` (25)       | `bg-secondary-container text-on-secondary-container`    |
| Collapsible navigation rail (`NavigationSidebar`)          | `surface-container` (94)         | `surface-container-low` (10)     | `bg-surface-container dark:bg-surface-container-low`    |
| Page canvas & split-pane sidebars                          | `surface-container-low` (96)     | `surface` (6)                    | `bg-surface-container-low dark:bg-surface`              |
| Cards, grouped rows, tiles & inactive switches             | `surface-container-lowest` (100) | `surface-container` (14)         | `bg-surface-container-lowest dark:bg-surface-container` |
| Nested sub-cards / inner wells inside a card               | `surface-container` (94)         | `surface-container-high` (17)    | `bg-surface-container dark:bg-surface-container-high`   |
| Tool-page side panes (Inspector / Global transforms)       | `surface-container-low` (96)     | `surface-container-low` (10)     | `bg-surface-container-low`                              |
| Elevated popovers, menus, dialogs & raised cards           | `surface-container-high` (92)    | `surface-container-high` (17)    | `bg-surface-container-high`                             |
| Filled inputs, search fields, tracks & neutral badges      | `surface-container-highest` (90) | `surface-container-highest` (22) | `bg-surface-container-highest`                          |
| Code, YAML & diff editor ground                            | `surface-container-lowest` (100) | `surface-container-lowest` (0)   | `bg-surface-container-lowest`                           |
| Modal & drawer backdrop scrim                              | `scrim` at 32%                   | `scrim` at 32%                   | `bg-scrim/32`                                           |
| Tooltips & transient high-contrast feedback                | `inverse-surface`                | `inverse-surface`                | `bg-inverse-surface text-inverse-on-surface`            |

### Why light and dark polarity differ on cards

In light mode, pure-white `surface-container-lowest` cards float crisply over a bright `surface-container-low` canvas with zero drop shadows. In dark mode, `surface-container` cards lift clearly above a near-black `surface` canvas. Both directions mirror Android 17 Settings while keeping neighboring chrome tiers (`WindowHeader` -> `AppNavbar` -> `NavigationSidebar` -> canvas) distinct without hairline borders.

## Color pairing, states, and borders

- **Pair `X` with `on-X`:** Always pair `primary` with `on-primary`, `primary-container` with `on-primary-container`, `secondary-container` with `on-secondary-container`, `tertiary-container` with `on-tertiary-container`, `error-container` with `on-error-container`, and `surface-container-*` with `on-surface` / `on-surface-variant`.
- **Active navigation and selection pills:** On the brand-tinted `AppNavbar` (`bg-secondary-container`), use `bg-primary-container text-on-primary-container` for the active pill. Inside neutral workspace navigation rails and lists (`NavigationSidebar`, `NavigationList`), use `bg-secondary-container text-on-secondary-container` for active items. Reserve `bg-primary text-on-primary` and `bg-primary-container text-on-primary-container` for primary CTAs, FABs, and active toggles.
- **State layers:** Use `hover:bg-on-surface/8` for neutral interactive hover states instead of swapping to `bg-surface-variant` or `bg-primary-container`. Use `bg-on-surface/12` and `text-on-surface/38` for disabled controls.
- **Hover on white surfaces:** The light canvas is `surface-container-low` (96), so a card, row or tile resting on `surface-container-lowest` (100) must darken past it. Hover with `surface-container-high` (92) and press with `surface-container-highest` (90). Do not use `surface-container-low`, `brightness-95` or an 8% layer there: they land on the canvas tone and the surface disappears. Where the feedback has to be a translucent layer over the surface (an overlay link, an inset shadow), use `on-surface` at 12% in light mode.
- **Outline roles:** Use `border-outline-variant` (or `/40`–`/50`) for decorative dividers and subtle card/menu frames. Use `border-outline` for meaningful interactive boundaries such as outlined buttons, text fields, checkboxes, and unchecked switches.
- **Button layout:** `Button` defaults to `inline-flex items-center justify-center gap-2 whitespace-nowrap` with non-shrinking icons (`[&_svg]:shrink-0`) so icon + label buttons stay on a single line without wrapping. Opt into `whitespace-normal` only for explicit multi-line controls.

## M3E 10-step shape scale and Tailwind radius utilities

`@nyanpasu/theme/styles/tokens.css` resets Tailwind CSS v4's default `--radius-*` scale (`--radius-*: initial;`) and replaces it with the canonical 10-step Material 3 Expressive corner scale plus matching shorthand aliases. Legacy Tailwind sizes (`2px`, `6px`, `24px`) and legacy class names (`rounded-2xl`, `rounded-3xl`, `rounded-4xl`) are intentionally removed.

| M3E token             | Value    | Canonical Tailwind class        | Shorthand alias  | Typical usage                                             |
| --------------------- | -------- | ------------------------------- | ---------------- | --------------------------------------------------------- |
| `none`                | `0px`    | `rounded-none`                  | —                | Full-bleed bars, sharp tables, code gutters               |
| `extraSmall`          | `4px`    | `rounded-extra-small`           | `rounded-xs`     | Tight chips, grouped list inner corners, filled field top |
| `small`               | `8px`    | `rounded-small`                 | `rounded-sm`     | Text fields, menus, pressed small buttons                 |
| `medium`              | `12px`   | `rounded-medium`                | `rounded-md`     | Standard cards, small FABs, compact tiles                 |
| `large`               | `16px`   | `rounded-large`                 | `rounded-lg`     | FABs, grouped settings sections, drawers                  |
| `largeIncreased`      | `20px`   | `rounded-large-increased`       | `rounded-lg-inc` | Expressive split panels and spacious tiles                |
| `extraLarge`          | `28px`   | `rounded-extra-large`           | `rounded-xl`     | Dialogs, bottom sheets, large FABs, cards, hero panels    |
| `extraLargeIncreased` | `32px`   | `rounded-extra-large-increased` | `rounded-xl-inc` | Expressive hero containers and floating modal sheets      |
| `extraExtraLarge`     | `48px`   | `rounded-extra-extra-large`     | `rounded-exl`    | Maximum expressive hero framing                           |
| `full`                | `9999px` | `rounded-full`                  | —                | Buttons, pills, floating docks, switches, nav indicators  |

- All directional variants (`rounded-t-*`, `rounded-b-*`, `rounded-l-*`, `rounded-r-*`, `rounded-tl-*`, etc.) work with both the canonical names and shorthand aliases, and `@nyanpasu/utils` (`cn`) registers every token with `extendTailwindMerge`.
- Note that shorthand aliases map to **M3E values**, not Tailwind defaults (for example `rounded-xs` is `4px`, `rounded-xl` is `28px`, and `rounded-exl` is `48px`). Prefer the canonical full names in shared UI primitives and specs, and never reintroduce `rounded-2xl`, `rounded-3xl`, `rounded-4xl`, or arbitrary pixel radii where an M3E step applies.

## Android 17 frosted translucency

Floating chrome overlays (such as the `DataPage` bottom dock and floating pill controls) use `glassSurfaceVariants` from `@nyanpasu/ui/glass-surface`:

- Dynamic-tinted translucency (`supports-[backdrop-filter]:bg-surface-container-high/76 supports-[backdrop-filter]:backdrop-blur-xl`) with a subtle `border-outline-variant/40` edge.
- Mandatory solid `bg-surface-container-high` fallbacks for browsers without `backdrop-filter`, `prefers-reduced-transparency: reduce`, and `prefers-contrast: more`, plus `motion-reduce:backdrop-blur-none`.
- Never apply frosted blur to opaque reading panes, settings lists, or full-screen modal scrims.

## Unsaved-change actions

A page that edits a draft and saves it as a whole shows its save actions in `FloatingSaveDock` from `@/components/floating-save-dock`: a glass pill centered at the bottom of the content region (the routed outlet, not the whole window) that rises with the first edit and leaves once nothing is pending. It animates with the spring the dashboard's edit dock uses, so every floating action pill moves the same way; do not give a new one its own position or motion.

- Do not pin a save bar to the bottom of the page (`sticky bottom-0`) and do not put Save and Discard in the page flow.
- The dock holds the discard and save buttons only. Do not add status text such as "unsaved changes" or "applying"; the pill appearing is the signal, and the save button shows its own loading state. Compose it with `visible`, the handlers and a `slot` name; the dock names its parts `${slot}`, `${slot}-discard` and `${slot}-apply`.
- Controls that are not part of saving, such as opening a YAML editor, are not in the dock. Give them their own group and item at the bottom of the page content, not a button in the `PageTitle` actions.
- Leave room under the last control (`pb-20`) so the dock never covers it.

## Dialog and modal actions

Applies to the footers and bodies of `Dialog`, `AlertDialog`, `Modal` cards and drawers.

- Build a dialog from the `Dialog` parts, not from a `Card` inside `ModalContent`.
- Give the surface no padding or gap of its own. The header is `p-4 pb-2`, the body `px-4 py-2` and the footer `p-2`, which keeps the 20px pill buttons concentric with the 28px corner. `Card` uses the same three values.
- A scrolling body is `DialogBody className="p-0"` around a `ScrollArea`, with `px-4 py-2` on the content inside, so the scrollbar sits at the edge while title and actions stay put. Mark the scroll edges with either `ScrollArea fade` or the dialog's `divider` lines, never both.
- Do not use the `stroked` button variant. The primary action is `flat`, Cancel/Close and other footer actions are `basic`, and an action inside the body is `tonal`.
- When a footer holds more than the confirm/cancel pair, keep that pair trailing, move the others to the leading edge and separate the two groups with a `flex-1` spacer.
- Make a secondary action whose icon is unambiguous (reset, copy, open externally) an icon-only button with `aria-label` and `title`.

## Two-target rows

A grouped list row has one target unless a second, independent control belongs beside it:

- **`ItemAction`** — one target. The whole row opens a subpage, dialog, or action, with a chevron at the trailing edge.
- **`ItemSplitSwitch`** — two targets. The row opens the feature's detail page and the trailing `Switch` turns it on or off (blocking the detail target while off unless `allowActionWhenUnchecked` is set).
- **`ItemSplitAction`** — two targets. The row opens a subpage and the trailing zone holds the one next action for that item (a `Button`, separated by a vertical divider). Pointer input on the control zone never triggers the row or its ripple, and disabling the button never disables the row.

Follow these rules when composing two-target rows:

- Give the trailing action buttons in a list equal minimum width (`min-w-24` on `size="sm"` tonal buttons) so the vertical dividers line up down the group, and keep their labels visible on narrow windows.
- Omit `trailing` when there is no next action (for example on an already active item or when the caller lacks permission): a one-target row shows no divider, and the chevron sits at the trailing edge.
- Use a dedicated subpage instead of a dialog when a row opens a choice list that has its own actions, notices, or unsaved-draft flow (`FloatingSaveDock` and `UnsavedLeaveGuard`).

## Layout stability

Nothing in a live list or status card should pop in, pop out, or shift surrounding rows abruptly:

- Animate every height or width change, appearance, and disappearance. Use `AnimatedItem` inside `AnimatePresence` for vertical expansion and collapse (progress areas, alerts, notices, inline action bars), `AnimatedHeight` around text that may start or stop wrapping, `ActionSwap` / `ActionSwapText` for labels or buttons replaced in place, and `M3E_MOTION` springs for width or scale transitions such as a split-row control zone entering or leaving.
- Key a swap by what the content means, not by its text: a byte counter ticks in place, and only the next step of the download rolls in.
- Put the gap of a collapsible block inside it (`<div className="pt-4">`), not in the parent's `gap-*`, which would snap when the block unmounts.
- Keep `initial={false}` on `AnimatePresence` so initial mounts settle directly in place without replaying entrance transitions.
- Respect `prefers-reduced-motion`: collapse spatial and height transitions to `M3E_MOTION.instant` (`duration: 0`) rather than leaving motion running.
- Reserve `Skeleton` placeholders for the first load when no value is known yet. During a refresh or update check, keep the known content in place at its settled height and dim it subtly (`opacity-60`) instead of swapping in skeletons.

## Floating actions and FAB hierarchy

Keep floating corner and bottom actions on four distinct tiers (mirrored live in `frontend/gallery` under `#patterns/floating-actions`):

| Tier                      | Typical use                                                                                                                                                                               | Visual contract                                                                                                                   | Size & shape                                                                                 | Anchor & clearance                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Primary FAB / `FabMenu`   | Single constructive action (Import, Create)                                                                                                                                               | `variant="fab"` (`primary-container` / `on-primary-container`)                                                                    | `56×56px`, `rounded-large`                                                                   | Bottom-trailing, `bottom-[calc(var(--app-bottom-inset,0px)+16px)]`    |
| Utility FAB               | Single recurring page action (Delay Test, Refresh)                                                                                                                                        | `variant="fab"` solid or `floatingSurfaceVariants({ surface: 'glass' })`; transient `green-container` / `error-container`         | `56×56px`, `rounded-large`                                                                   | Bottom-trailing, `inset + 16px`; **Tooltip required**, max 1 per view |
| Scroll-to-Bottom / Follow | Transient stream navigation on lists without a bottom dock (pages with a single-row dock place follow-latest inline in the dock row; see [Single-row page docks](#single-row-page-docks)) | `variant="tonal"` (`secondary-container` / `on-secondary-container`), optional `Badge size="count" variant="primary"` (`99+` cap) | `56×56px`, `rounded-extra-large` (`28px`) + `[corner-shape:round]` (`active:rounded-medium`) | Same `flex flex-col items-center gap-3` stack; **Tooltip required**   |
| Centered Floating Dock    | Contextual toolbars or draft Save / Discard actions                                                                                                                                       | `FloatingToolbar surface="glass"` (`FloatingSaveDock` for drafts)                                                                 | `h-14` pill, `rounded-full`                                                                  | Bottom-center, `inset + 16–32px`; never pair two FABs for Save/Reset  |

- Put stacked trailing actions inside one `flex flex-col items-center gap-3` container at `right-4 bottom-[calc(var(--app-bottom-inset,0px)+16px)]` so their vertical centerlines stay aligned. Only drop a Scroll-to-Bottom button to `48×48px` (`size-12`) when it stands alone or stays centered inside that same column.
- **Delay Test morph choreography (proposed in gallery):** On click, the `DelayTestFab` morphs concentrically in place (anchored at `right-4 bottom-4 size-14`, no upward drift) into a `256×256` bottom-right translucent `z-0` `MaterialShape` watermark (`depth: 0 -> 5`, `petals={12}`, `spinDuration={16}`, subtle ~`0.12` opacity, matching `core-manager-card.tsx`) with a soft pulsing upright `<BoltRounded />` centered on the trigger anchor. During a **batch/group** test, individual node pills stay calm (dimmed slightly, **no per-node spinner or watermark**); during a **single-node** test, that node's delay pill hides (`opacity: 0, scale: 0.72`) and a `size-20` `MaterialShape` watermark expands at the card's bottom-right corner (`-right-8 -bottom-8`, ~135° arc, `depth: 0 -> 5`, `petals={12}`, `spinDuration={16}`, `opacity` driven on the wrapper) plus a card-scoped `<Ripple />` sharing the same tuning parameters. On completion, the shape coasts to symmetry, triggers the shared `<Ripple />` shader (`useRipple().trigger(...)`) from the measured shape center with **`target="touch"`** (never drifting to host center) and restrained intensity (`opacity` ~`0.09`, `sparkleOpacity` ~`0.45`, `radiusScale` ~`0.85`, `text-ok` green on success / `text-error` on failure), tweens updated latency numbers with `tabular-nums` (`ease [0.22, 1, 0.36, 1]`), and folds back into its resting trigger (`bg-green-container text-on-green-container` on FAB success).
- Anchor corner actions with `--app-bottom-inset` inside the floating boundary rather than hard-coded `top-[calc(100vh-...)]` offsets.
- Do not use raw alpha blur hacks (`bg-primary-container/35 backdrop-blur`) or hardcoded status hues (`bg-green-500/30`); route glass surfaces through `floatingSurfaceVariants` so `prefers-reduced-transparency` fallbacks stay intact.
- Leave `pb-20` (or `pb-24` with stacked actions) under scrollable content so the final row clears every floating control.

## Adaptive width tiers

The window width picks one of three layouts, shown in gallery under `#patterns/adaptive-layout`. In the app, `settings`, `proxies`, `profiles`, `more` and `connections` use the medium tier; other pages lay out as compact below 900px. `useIsMobile` means below 900px (bottom bar, no top navbar) and `useIsCompact` means a single pane, below 600px.

| Tier     | Width     | Panes                                                                                      | Navigation                                         |
| -------- | --------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| Compact  | `< 600px` | One. A list item opens its detail as a subpage with a back button.                         | Bottom bar, which slides away on a subpage         |
| Medium   | `600-899` | List and detail side by side, each scrolling on its own with clearance for the bottom bar. | Bottom bar, which stays when the selection changes |
| Expanded | `>= 900`  | The two-pane desktop layout.                                                               | Top navbar, no bottom bar                          |

The bottom bar is the floating glass pill with icon-only items: `64px` high, `16px` from the bottom, at most `440px` wide and centered, with `16px` side margins when the window is narrower. Items share its width equally. Medium windows use this bar, not a navigation rail. A corner FAB sits at `16px` from the bottom on the bar's line, which the capped width leaves free from `600px` up.

Below `900px`, a page's filter and sort choices go into one bottom drawer opened by a filter button; search and actions on the whole list stay outside it (except single-row dock pages like `logs`, which move Clear and source/file/filter sub-pages into the drawer so the compact bottom row stays uncluttered). A choice applies at once and the drawer stays open. The button is marked when a filter narrows the list. `connections`, the nodes of a proxy group, the rules list, the logs lists and traffic use this.

## Single-row page docks

Streaming and list `DataPage` views (such as Logs; live specimen in gallery under `#patterns/page-dock`) consolidate all controls into **one non-wrapping bottom row** on desktop (`>= 900px`) with **nothing stacked above the content**:

- **Stable trailing anchors:** Place the flat source/view `SegmentedButton` (`variant="glass"`) and whole-list action (such as Clear) at the trailing end of the row. Keep an unavailable whole-list action visible and disabled rather than removing it so the trailing anchors never shift horizontally across sources, errors, or follow states.
- **Flexible leading search:** Place `SearchField` (`variant="glass"`, `flex-1 min-w-0`) at the leading end to absorb every width change. When a source has no search (such as Meow Logbook), leave the leading space empty rather than collapsing the anchors leftward.
- **Context tools grow from the anchors:** Mount source-specific tools inside a single `GlassControlGroup` (opening menus and filter `Popover`s upwards) and transient follow-latest controls (`secondary-container` pill with down arrow and unread count capped at `99+`) directly left of the source tabs. Animate appearance, disappearance, and width changes smoothly with `M3E_MOTION.expressive.defaultSpatial` + `defaultEffects` (opacity-only under `prefers-reduced-motion`) without changing dock height per frame. This includes content that changes in place: a label whose text changes (file name, channel, unread count) springs to its new width while the text crossfades, a different tool group slides out as the next slides in, and search fades when a source replaces or drops it. Keep `8px` of padding inside the clip box of an animated slot so the group's shadow is not cut off square.
- **Status lives in the search field:** After the 400 ms slow-loading delay, swap the leading magnifier for an indeterminate `CircularProgress` with `role="status"` / `title`. When an error occurs while rows are already visible, slide an `error-container` chip (icon, short label, Retry) into `SearchField`'s trailing slot, collapsing the short text via a container query when the field narrows. When an error occurs with no rows, render a centered `EmptyState` (icon, heading, message, tonal Retry) in the list region instead of the chip.
- **Collapse labels before wrapping:** Mark the dock as a container (`@container/dock`) and hide secondary trigger labels (file name, active channel) to icon-only before anything wraps—even at the `900px` desktop minimum with all sources visible.
- **Compact row and sub-page drawer (`< 900px`):** Keep one bottom row (`[search or paging][follow-latest][marked drawer button]`) and keep only back, title, and a quiet source/detail summary in the scrolling title region. Inside one persistent `Drawer` (mounted outside remounting source viewers), present sources in a 2-column grid of min-48px shape-morphing `RadioCard` (`variant="tile"`, odd last tile spanning the row), levels or categories as a horizontally scrolling chip row, grouped `ItemAction` rows that slide horizontally into in-drawer sub-pages (file list, filter form) with animated sheet height, and Clear at the bottom. Predictive back and `Escape` return from a sub-page to the drawer root before dismissing the drawer.

## Context menus

`ContextMenu` has one style, modeled on the menu the AOSP launcher opens on a long press of the home screen: an opaque `surface-container-high` panel whose rows span its full width, with no inner padding, gaps or per-item cards. It has no `variant` or `surface` prop; do not restyle it per page. The live specimen is in gallery under `#components/overlays`.

| Density       | Opened with    | Row height | Panel corner | Icon | Minimum width |
| ------------- | -------------- | ---------- | ------------ | ---- | ------------- |
| `compact`     | Mouse          | `36px`     | `20px`       | `18` | `176px`       |
| `comfortable` | Touch or a pen | `52px`     | `28px`       | `20` | `216px`       |

- The density follows the pointer that opens the menu, not the window width or the OS, so a touchscreen laptop gets the right one each time. Do not pass `density` in the app; the prop exists to pin one in a specimen or test.
- Put the icon and the label directly in the item (`<EditRounded /><span>Edit</span>`). The menu sizes the icons, so do not give them a size class.
- The menu grows from the pointer without the slide other popups have, because a row that passes under the pointer is selected when the button is released.
- Separate groups of actions with `ContextMenuSeparator`, not with extra spacing.

## Popup reveal motion

Floating overlays (`Popover`, `DropdownMenu`, `ContextMenu`, `Menubar`, `SplitButton`, `Select`, and `HoverCard`) share `getPopupRevealMotion()` from `@nyanpasu/ui/m3e-motion`. It animates GPU-composited `scaleX` / `scaleY`, directional `x` / `y`, and `opacity` from the collision-resolved `data-side` transform-origin, intentionally avoiding `clip-path: inset(... round ...)` so `corner-shape: superellipse(1.25)` borders and outer drop shadows are never clipped.

- Use `speed: 'default'` (`expressive.defaultSpatial` / `defaultEffects`) for large panels such as the titlebar Activity Center `Popover`.
- Use `speed: 'fast'` (`expressive.fastSpatial` / `fastEffects`) for compact menus, `Select`, and `HoverCard`.
- Honor `prefers-reduced-motion` by skipping spatial morphing and collapsing to instant opacity changes.
- **Activity entry SVG choreography (`ActivityEntryButton`):** Replaces the outer `CircularProgress` ring with pure `motion` SVG states driven by props — a calm outline bell when idle, a damped pendulum-ringing bell with subtle soundwave arcs when unread or counted, and an animated hourglass while running (continuous seamless `180°` drain-and-flip cycle for unknown-duration tasks when `value` is omitted, draining/filling sand level when determinate) — morphing smoothly between states via `AnimatePresence` + M3E expressive springs with static `prefers-reduced-motion` fallbacks.
- **Activity Center shade direction (proposed in gallery):** ChromeOS / launcher-menu style with **no enclosing shade card**: the `PopoverContent` shell is fully transparent (`overflow-visible rounded-none border-0 bg-transparent shadow-none backdrop-blur-none`, matching `DropdownMenu variant="launcher"`), and every item — header pill, section label pills, notification cards, running-task card, and the bottom shelf — floats individually over the backdrop with its own tonal lift (`surface-container-lowest` light / `surface-container-high` dark), soft shadow, and borderless glass (`backdrop-blur-2xl`, translucent only under `supports-[backdrop-filter]`) or solid fill, with full `prefers-reduced-transparency` and `contrast-more` solid fallbacks. Cards keep `gap-0.5` with launcher-group corners (`rounded-extra-large` outer / `rounded-small` inner), circular semantic icon badges, and a header `DropdownMenu` filter pill (instead of a horizontal chip strip). The header pill and the **`NotificationShelf`** (mirroring AOSP `NotificationShelf.java`, `NotificationIconContainer.java`, and `NotificationStackScrollLayout.java`) are pinned _outside_ a `<ScrollArea fade="vertical" hideScrollbar>` container with `overscroll-none`, so trackpad rubber-band overscroll never displaces them; wheel input over them is forwarded to the scroller. The built-in `ScrollArea` viewport mask fades floating items smoothly behind the pinned header and shelf; as cards scroll past the shelf line they also subtly scale and fade, and their icons slide into the shelf's icon strip in step with scroll progress (clickable to scroll back into view), crossfading with the `N in history` count. **`Clear all`** is a tonal pill with the standard press morph; it runs a staggered bottom-to-top sweep-out (each card, then the `Today` label, slides right and fades with emphasized-accelerate easing while its shelf icon drops away, the button leaving with the last item) and commits the clear only when the sweep ends — or immediately under `prefers-reduced-motion`, or if the panel unmounts mid-sweep — with an `Undo` snackbar that remounts clean items.

## Gesture- and scroll-driven motion

Tie continuous interactions (scrolling, dragging, swiping, resizing, pressing) **directly to the user's input progress** rather than firing detached threshold animations after the fact:

- **Follow input 1:1:** Interpolate position, width, scale, opacity, and mask edge continuously from scroll/drag progress (`0..1`) so reversing or pausing mid-gesture reverses or pauses the animation immediately. Avoid binary cutoff flags (`overlap > 0.08`) that pop elements in and out.
- **Keep frame updates off React state:** Drive per-frame updates through direct DOM style writes in a single `requestAnimationFrame` pass or `motion/react` `MotionValue`s — never call `useState` setters inside scroll/pointer frame loops.
- **Measure stable layout coordinates:** Compute scroll thresholds from untransformed layout metrics (`offsetTop`, `offsetHeight`, `scrollTop`, `clientHeight`) rather than `getBoundingClientRect()`, which folds in active `scale()` transforms and ancestor opening animations and creates feedback loops.
- **Pin headers outside the scroller:** Pinned or collapsing headers (and bottom shelves) sit outside the `overscroll-none` scroll container as absolutely positioned siblings, not `sticky` children, so trackpad rubber-band overscroll never displaces them. Pad the scrolled content by the header height so the resting layout is unchanged, and forward `wheel` input over the pinned chrome to the scroller.
- **Clip softly without breaking `superellipse(1.25)`:** Use `@nyanpasu/ui`'s `ScrollArea` (with built-in `fade="top" | "bottom" | "vertical"`, `fadeSize`, `fadeTopOffset`, `fadeBottomOffset`, and `hideScrollbar`) for all scrollable regions so edge fades live directly on the scroll viewport via CSS `mask-image` — never `clip-path: inset(... round ...)`, and avoid ad-hoc raw `overflow-y-auto` divs with duplicated inline masks.
- **Clear transient hints when settled:** Remove inline transforms, masks, and `will-change` when elements leave the active transition range so resting surfaces stay crisp and cheap to composite.
- **Keep an accessible fallback:** Under `prefers-reduced-motion`, replace continuous scaling, sliding, and feathered motion with crisp static clipping and discrete state switches (e.g. swapping at the `0.5` midpoint).
- **Reference specimens in gallery:** `#patterns/activity-center` (`NotificationShelf` scroll-driven tuck & icon handoff) and `#components/navigation` (scroll-driven collapsing Settings / `PageTitle` header: one title scaling `30px → 20px` while fading in the sticky glass bar surface across `0..88px`).

## Dashboard widgets and Android home-screen widgets

Dashboard widgets share one restrained language that also has to carry over to Android home-screen widgets. Judge the result by how it looks, not by how many M3E features it uses.

- **Base color:** In light mode a card is either neutral (`surface-container-lowest`) or solid `primary`. Do not use `primary-container` or a grey-lavender surface (`surface-dim`, `surface-container-*`) as the base of a whole card or of the home-screen backdrop; they turn muddy. `primary-container` is for local fills only: a water level, the selected option, the area under a curve.
- **Accent:** `primary` marks what is on, selected or measured, never decoration. An error is a neutral card with a red shape and red status text, not a red card.
- **Charts:** Use the filled smooth `Sparkline` and thin progress bars. No bar charts, dotted lines or dashed "full" lines.
- **Tap target:** The whole card is the button. Do not put an oversized button inside it.
- **State shape:** A corner shape that reports a state is a `StatusShape` from `@nyanpasu/ui`, not a hand-driven `MaterialShape`. Its motion follows the state and never runs on its own:

| State     | Use                               | Motion                                                  |
| --------- | --------------------------------- | ------------------------------------------------------- |
| `idle`    | Off, disconnected                 | Small and still                                         |
| `active`  | On, connected, running normally   | One slow turn in `16s`                                  |
| `running` | Connecting, restarting, switching | One turn in `6s`, deeper petals                         |
| `error`   | Crashed, failed                   | Stops and shakes once; fewer, deeper petals; red ripple |

- When work finishes, one ripple spreads from the shape over the card, as in the delay test; turning something off does not ripple. A tile that is being turned on keeps its neutral surface and turns `primary` on success.
- A home-screen widget cannot run the endless turn or the ripple shader. Show the still shape of the state there and leave press feedback to the system.

## Profile cards

- **Action hierarchy (`40px` buttons):** On the active config card, the leading tonal button is the primary recovery or refresh action (`Update`, `Retry` on update failure, or `Restart Core` on core error), followed by a `basic` `Details` text link (which becomes the tonal button when the profile has no subscription) and a quiet muted `Deactivate` text button on the trailing edge. Inactive config cards pair a leading tonal `Activate` button with trailing icon buttons (`Update` for remote profiles and `Details`); editing config content stays on the detail page, while script/transform cards keep their inline edit action.
- **Quota bars:** Every quota meter on active cards, inactive cards, composition member rows, and the detail overview card uses the flat M3E `LinearProgress` (`variant="flat"`, `size="sm"`, with its gap and stop dot). Do not use the wavy variant on profile quota bars.

## Data overview grids and filter docks

Dashboard overview pages (proposed in gallery under `#patterns/traffic-overview`) keep KPI cards, breakdowns, sidebar navigation, and floating filters on one coherent grid:

- **One shared column rhythm:** Avoid stacking mismatched grids directly over each other (for example a 4-column KPI row above a 5-column counter row). Align primary metrics (`6 + 3 + 3 = 12`), secondary breakdowns (a single `col-span-12` unified 5-segment strip container), and ranking cards (`4 + 4 + 4 = 12`) to the same 12-column outer boundary and `gap-3` gutter.
- **Widget card anatomy:** Match dashboard `WidgetTitle` / `WidgetMetric` / `WidgetMeta` — `rounded-extra-large` (`28px`) corners, a bare `size-5` icon beside a bold title (`font-bold text-on-surface text-sm`, no square badge box around the icon), bold `tabular-nums text-shadow-md` primary figures, and `text-shadow-xs` secondary meta lines — rather than tiny muted labels or `48px`-tall clamped stadium pills.
- **Full-bleed background charts:** Reuse `@nyanpasu/ui`'s `<Sparkline>` directly as `className="pointer-events-none absolute inset-0 z-0"` inside `relative overflow-hidden` cards (behind `relative z-10` typography), keeping its canonical theme fills and built-in sliding-window animation (matching `widget-sparkline.tsx`). Do not wrap it in custom height boxes, disable its default animation, or override `.area`/`.line` styles ad hoc. Ranking rows follow the same background-meter language with soft full-height fill bars behind the label and value.
- **Grouped navigation rail:** Separate `NavigationSidebar` sections (`Overview`, `Analysis`, `Rankings`) with subtle hairline dividers when collapsed and compact uppercase labels when expanded.
- **Unified centered filter dock (overview pages):** On dashboard overview pages (`traffic/overview`), keep scope, metric, range, and live actions inside one centered floating glass/solid pill dock (with solid fallbacks for `prefers-reduced-transparency`), and float active `FilterChip` items in a spring-animated strip directly above it so adding filters never shifts the main controls. Keep empty states framed inside the grid with concrete recovery actions (expand range, clear filters, or load sample data). List `DataPage` views with search follow [Single-row page docks](#single-row-page-docks) instead.

## Scrollable regions

Prefer `@nyanpasu/ui` `ScrollArea` (and `AppContentScrollArea` for full-page outlets) for **all scrollable regions** instead of raw `overflow-y-auto` divs, keeping scrollbars visually consistent across platforms. Use the built-in viewport mask props (`fade="top" | "bottom" | "vertical"`, `fadeSize`, `fadeTopOffset`, `fadeBottomOffset`, `hideScrollbar`, `viewportRef`, `viewportClassName`) whenever content scrolls beneath pinned headers, floating shelves, or docks. Offset-free fades stay hidden at rest edges (`isTop` / `isBottom`) so initial rows remain razor crisp; explicit offsets remain active for pinned chrome.

## Transient feedback hierarchy (unified Toast pill vs NoticeCard)

**Use `Toast` sparingly.** Prefer inline state changes, button feedback, or loading indicators whenever the triggering control is already in view. Separate rectangular Snackbar bars are deprecated and removed; all transient feedback uses the **single unified Android-style pill `Toast` design** (`rounded-full`, morphing width via `layout` spring, light-surface pill in light mode and elevated dark pill with crisp white text in dark mode, or `bg-error-container text-on-error-container` for errors).

| Primitive                                     | Behavior                                                                                                                                 | Appropriate use                                             | Avoid                                                     |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------- |
| **`Toast` (pill)** (`toast.show`)             | Single-slot serial queue, non-interactive (`pointer-events-none`), `short` (`2s`) / `long` (`3.5s`), deduped & capped                    | Rare passive confirmations (e.g. "Copied to clipboard")     | Errors, background poll spam, long multi-line text        |
| **`Toast` (action alias)** (`toast.snackbar`) | Same rounded-full pill surface with inline `title`, `actionLabel` (`Undo` / `Retry`), no close button, and `strategy: 'replace'` default | Actionable transient outcomes inside the unified Toast host | Separate rectangular Snackbar bars or duplicate viewports |
| **`NoticeCard`** / Activity                   | Persistent/dismissible card routed into Activity Center                                                                                  | Failures, updates, subscription warnings, system events     | Trivial micro-confirmations like copying text             |

- **Compatibility alias:** `@nyanpasu/ui/snackbar` (`SnackbarProvider`, `useSnackbar`, `Snackbar`) forwards directly to `ToastProvider` / `useToast` with zero legacy Snackbar styling or extra viewports.
- **Anti-spam contract (`ToastProvider`):** At most one `Toast` is visible at once. Duplicate `key` / `message` calls refresh the active timer and play a subtle tactile pulse (or no-op when queued). Queue depth is capped (`maxQueue = 3` by default), dropping burst overflow silently.

### Toast copy

**A toast is one sentence: pass `message` only.** The pill is small and draws `title`
on the same line as `message`, so a title that names the feature or the action makes
the user read it twice:

| Toast                       | Renders as                                          |
| --------------------------- | --------------------------------------------------- |
| `title` + `message` (wrong) | **Developer Mode** Developer mode has been enabled. |
| `message` only (correct)    | Developer mode has been enabled.                    |

Pass `title` only when it carries information the message does not, and the message
cannot be read without it. Activity notices are the example: the title says what
happened (or how many items are grouped) and the message names the affected source.
A title that repeats the message, names the control the user just used, or is a
generic word such as "Success" or "Notice" adds nothing.

When a dialog or native notification becomes a toast, do not carry its title over:
those surfaces need a heading, a pill does not. Rewrite the message so it stands
alone, and delete the title's i18n key from every locale if nothing else uses it.

## Floating layer stacking and automatic bottom clearance

Viewport-fixed bottom chrome registers with **`FloatingInsetProvider`** (`useFloatingObstacle(id, ref, { tier, gap })` in `@nyanpasu/ui/floating-inset`) so higher layers dynamically clear whatever is currently mounted, visible, or wrapped across lines:

| Tier    | Role                                                               | `z-index` | Clearance rule                                                                                          |
| ------- | ------------------------------------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------- |
| `bar`   | Persistent bottom bar (mobile `BottomNavigationBar`)               | `30`      | Base floor (`--app-bottom-inset`)                                                                       |
| `fab`   | Corner utility / primary FAB stack                                 | `35`      | Clears active `bar` obstacles; only pushes centered `toast` on compact viewports (`< 640px`)            |
| `dock`  | Centered floating docks (`FloatingStudioDock`, `FloatingSaveDock`) | `40`      | Clears active `bar` obstacles                                                                           |
| `toast` | Unified `Toast` pill host (`ToastProvider`)                        | `50`      | `max(calc(var(--app-bottom-inset, 0px) + 24px), maxObstacleTop + 12px)` with smooth `bottom` transition |

## Native windows

The statistic widget, the native tray menu, the shortcut toast and the startup
and crash windows are drawn with Slint, outside the webview. They follow the
same color engine, corner scale and component states, with these differences:

- Components, color roles and the press ripple come from `nyanpasu-material` in
  [nyanpasu-slint](https://github.com/libnyanpasu/nyanpasu-slint). Extend it
  there instead of styling a control in one window. Custom CSS does not reach
  these windows.
- Overlays have no shadow and no blur. A 1 px `outline-variant` border and the
  tonal steps separate them from what is behind.
- Submenus cascade in windows of their own. They never replace the menu they
  open from.
- The startup and crash windows may open while the settings cannot be read, so
  they always use the default colors.

## Permitted non-dynamic color exceptions

The following colors intentionally stay outside the dynamic surface ladder:

1. **Fixed per-item icon hues:** `--color-md-{red,orange,yellow,green,cyan,blue,purple,pink}-container` (and `on-*-container`) in `frontend/theme/src/styles/theme.css`, used so navigation icon badges stay visually distinct regardless of the chosen seed color.
2. **Harmonized syntax highlighting:** `--syntax-*` variables generated by `getSyntaxColors()` in `@nyanpasu/theme` for Monaco and Shiki.
3. **Status and data visualization:** `--color-tc`, `--color-ok`, and `--color-warn` in `tailwind.css`, topology/traffic charts, and provider/brand icons; the categorical `--color-series-1…5` tokens in `tokens.css` for categorical data such as the storage usage bar (`StorageBar`), whose legends must always show each category's name and value because several light-mode hues fall below 3:1 on white.
4. **Color-picker swatches:** Literal swatch colors and contrast rings inside `HctColorPicker`.

## Must not (anti-patterns)

- **No dark-mode role inversions:** Never use `bg-primary-container dark:bg-on-primary`, `bg-primary dark:bg-primary-container`, or `bg-inverse-on-surface dark:bg-surface` as surfaces.
- **No raw neutral literals:** Do not use `bg-zinc-*`, `bg-gray-*`, `bg-slate-*`, `text-zinc-*`, `bg-white`, `bg-black`, or hardcoded `#hex` backgrounds in UI components or app chrome.
- **No ad-hoc surface aliases:** Do not reintroduce `--color-mixed-background`, `--color-pane`, `--color-code`, or `--background-color` / `--scroller-color` root variables; use canonical M3E surface roles directly.
- **No `bg-surface-variant` surface hacks:** Keep `text-on-surface-variant` for muted copy, but use `surface-container-*` for container fills and `outline-variant` for borders.
