# TypeScript and React code style

Follow this guide for handwritten TS/TSX. Keep generated bindings and generated
routes under their existing generation workflows. Application calls follow the
[unified RPC rules](rpc.md); tests follow [testing and review](testing.md).
Frontend package ownership and allowed dependency directions are defined in
[Frontend packages](frontend-packages.md).

## Existing formatter and lint conventions

- Prettier uses two spaces, LF, single quotes, no semicolons, and trailing commas.
  It also sorts imports and Tailwind classes through the configured plugins.
- Keep imports at the top, avoid duplicate imports, and use the configured package
  aliases and relative paths for local modules. Keep components/types in PascalCase,
  hooks prefixed with `use`, and files in the surrounding kebab-case convention.
- Prefer `const` unless reassignment is necessary. Use strict comparisons, except
  the configured `== null`/`!= null` check for both null and undefined.
- Respect strict TypeScript checking in each package's `tsconfig.json`. Shared
  frontend packages export source through root index entries and package subpaths and typecheck with
  `noEmit`; they do not publish build output. The root `tsconfig.json` is a
  project-reference index, not a `tsc -b` build pipeline. `pnpm typecheck` checks
  each package, then the Vite/Node configuration, performance, and test projects. See
  [Frontend packages](frontend-packages.md). Use explicit
  domain types, `as const` for literal values where appropriate, and `unknown` plus
  narrowing for untrusted input. Avoid adding `any` or file-wide typecheck bypasses.
- Follow the existing Oxlint React checks: valid hooks, stable list keys, no duplicate
  props, no direct state mutation, self-closing empty components, shorthand boolean
  props, and shorthand fragments. Review dependency warnings rather than suppressing
  them to force an effect's schedule.
- `.oxlintrc.json` uses explicit rules and path overrides, not every recommended
  category. Some existing TypeScript rules are warnings; documentation does not
  silently raise their severity. Keep lint suppressions narrow and explain why.

## Group code by responsibility

Use one blank line between distinct responsibilities: query-client access, query
setup, mutation setup, derived values, effects/handlers, and the final return. Keep
related statements together; do not insert a blank line after every declaration.
Separate a return from preceding setup or computation, and attach comments to the
group they explain. Preserve compact single-purpose early-return branches.

For example, `useReleaseChannel` should keep these groups separate:

```ts
const queryClient = useQueryClient()

const query = useQuery({
  queryKey,
  queryFn: async () => await rpc.getReleaseChannel(),
})

const mutation = useMutation({
  mutationFn: async (channel: ReleaseChannel) =>
    await rpc.setReleaseChannel(channel),
  onSuccess: (_, channel) => queryClient.setQueryData(queryKey, channel),
})

return { query, mutation }
```

This illustrates grouping; preserve the hook's actual lifecycle callbacks when
editing it. [use-proxy-mode.ts](../../frontend/query/src/ipc/use-proxy-mode.ts)
also demonstrates spacing between inputs, derived state, handlers, and output.
Prettier preserves useful blank lines but cannot identify these responsibilities.

## Reuse constants and environment checks

Before adding a literal, environment check, or named constant, search for an existing
definition and its callers. Inspect the owning package's constants/utilities and
the dependency's public API first. Shared immutable values belong in
`@nyanpasu/constants`; OS detection and shared OS flags live in
`@nyanpasu/platform`. Tauri
provides an `isTauri()` API.

- Reuse definitions that mean the same thing. Do not duplicate browser/Tauri
  detection in pages/hooks or create competing `isDesktop` interpretations.
- If a local constant is useful to multiple modules, consider promoting it to the
  smallest shared scope: feature module or `@nyanpasu/constants`. Pure helpers
  belong in `@nyanpasu/utils`; reusable React hooks belong in `@nyanpasu/hooks`.
  Update the related callers together. Shared packages must not import the app.
- Use [es-toolkit](https://es-toolkit.dev) for general-purpose helpers such as
  `debounce`, `throttle`, `isEqual`, `groupBy`, or `clamp` instead of writing your
  own or adding another utility library. Import from `es-toolkit`; use
  `es-toolkit/compat` only when you need lodash-compatible behavior. A package
  that uses it declares the dependency itself, at the version the other frontend
  packages pin.
- Keep one-use implementation details local. Similar literals with different
  meanings do not need a common constant, and speculative reuse is insufficient.
- Distinguish native Tauri execution, OS identity, and viewport size. Define what
  `isDesktop` means before reusing it. Runtime-varying values need a function/hook
  or subscribed state, rather than a stale module-level boolean.
- Shared constants must be immutable and safe to import in their supported runtime.
  Avoid turning constant extraction into hidden mutable services or eager native calls.

## Name component parts with data-slot

Prefer a stable, descriptive `data-slot` on component roots and meaningful parts
that reach the DOM. It identifies structure for readers, inspection, and custom
CSS independently of changing layout classes. Use lowercase kebab-case names that
describe purpose, such as `proxy-mode-container`, `modal-content`, or `button-loading`.
Scope generic part names under the component root when writing CSS.

- Use a component name for its root and a component/part name for internal elements.
  Avoid layout-dependent names, generated IDs, translated text, and array indexes.
- Reuse slots supplied by `@nyanpasu/ui` rather than renaming them accidentally.
  Wrappers must forward `data-*` props or place the slot on their actual DOM root.
- Fragments and logic-only components have no DOM slot. Do not add a wrapper solely
  to attach one, or require a slot on every decorative element.
- Treat established slots used by custom CSS as a styling contract: preserve them
  during refactors or explicitly account for selector changes. Slots do not replace
  accessible names, semantic HTML, or React list keys.

The [system settings route](<../../frontend/nyanpasu/src/pages/(main)/main/settings/system/route.tsx>)
and its composed settings components demonstrate this convention.

## Build UI from project components

Search `@nyanpasu/ui` before implementing an interactive UI control. Its public API
uses a root `index.ts` entry (`import { Button, Card } from '@nyanpasu/ui'`)
and component subpaths for lazy loading. Compose those components in app features
and pages.
The visual result must follow Material 3 Expressive (M3E), Android 17 surface
and adaptive design conventions, and the project's typography, spacing, shape,
motion, and semantic color tokens (`primary`, `surface`, `surface-container-*`,
`on-surface`, etc.). When designing or refactoring frontend UI, consult the
workspace agent skills in
[`.agents/skills/m3-expressive-ui/SKILL.md`](../../.agents/skills/m3-expressive-ui/SKILL.md)
and
[`.agents/skills/modern-web-guidance/SKILL.md`](../../.agents/skills/modern-web-guidance/SKILL.md).
Preserve dark-mode, focus, disabled, loading, and keyboard behavior; avoid a
parallel design system.

Text fields use the outlined variant, which is the `Input` and `Textarea`
default; do not pass a `variant` to get one. Use the underlined or filled
variant only when an outline cannot fit, such as an inline edit inside a dense
row, and say why at the call site. Do not hand-build a text field with its own
border or underline: compose `Input`, passing a leading or trailing element as
its children.

Use `cva()` from `class-variance-authority` for reusable class definitions, including
styles without variants. Name these definitions in camelCase with a `Variants`
suffix and call them at the use site. Do not extract class strings into
`*_CLASS` or `*_CLASSES` constants. Keep one-use layout classes inline; use `cn()`
to merge generated classes with caller overrides, not to define reusable styles.

Split long Tailwind class lists into readable lines, grouped by responsibility
(layout, colors, interaction states, and motion). Do not leave an oversized string
on one line or rely on Prettier to split it. In JSX, use multiple string arguments
to `cn()`; in `cva()`, pass an array as the first argument. Long class lists inside
variants also use arrays. Keep short class lists inline, and do not introduce
`*_CLASS` or `*_CLASSES` constants just to break lines.

```tsx
const menuItemVariants = cva([
  'flex min-h-10 items-center gap-2 rounded-lg px-3 py-2',
  'text-on-surface text-sm outline-none',
  'data-highlighted:bg-surface-variant',
  'data-disabled:pointer-events-none data-disabled:opacity-38',
])

<div
  className={cn(
    'flex min-h-0 flex-1 flex-col gap-4 overflow-hidden',
    'bg-surface text-on-surface rounded-xl border p-4',
    className,
  )}
/>
```

Dashboard widgets must not contain internal scrollbars. Keep content within the
widget's allocated size with `min-h-0` and `overflow-hidden`; do not use
`overflow-auto` or `overflow-scroll` to accommodate widget content. Reduce visible
ranking rows to fit the available height and fold hidden rows into the existing
other total. Clip any remaining overflow rather than creating a scrollable area.
Apply this rule to compact, expanded, loading, empty, and error states.

Menu items align their content to the start: an icon, then the label, with
nothing pushed to the far edge. Only a trailing element that the menu component
itself owns, such as a submenu arrow, sits at the end. Do not add
`justify-between` or `ml-auto` to a menu item or its label to place text at the
end.

If a needed component is missing, check Radix UI for a suitable primitive first.
When one exists, wrap and style it in the UI package, expose the appropriate
props and slots, and reuse that wrapper. If no primitive fits, implement a focused
accessible project component there. Plain semantic layout elements can remain local.

Oxlint enforces this boundary with `no-restricted-imports`: `radix-ui` and
`@radix-ui/*` imports belong inside `frontend/ui/`, not feature/page modules.
This prevents bypassing project styling; it cannot judge Material You fidelity or
whether a new component should have reused an existing one.

### Account for unlayered normalize.css rules

Both `frontend/nyanpasu/src/main.tsx` and `frontend/gallery/src/main.tsx` import
`@csstools/normalize.css/normalize.css` and `@csstools/normalize.css/opinionated.css`
outside any CSS cascade layer. Under CSS Cascade Layers, unlayered rules override
every rule inside Tailwind v4's `@layer utilities` regardless of selector
specificity—even zero-specificity `:where(...)` selectors:

- `:where(h1)` forces `font-size: 2em` and `margin-block: 0.67em`, overriding
  plain utilities like `text-base` and `m-0`.
- `::-webkit-input-placeholder` forces `color: inherit; opacity: 0.54`,
  overriding plain placeholder color utilities.
- `:where(html)`, `:where(small)`, `:where(code, kbd, pre, samp)`, and
  `:where(dialog)` similarly outrank layered utilities.

When styling affected elements (such as `<h1>` headings) with Tailwind utilities
while `normalize.css` remains unlayered, append `!` to the overridden utilities
(for example `m-0! text-base!`) with a brief comment explaining why, or use a
non-heading element when heading semantics are unnecessary. Browser tests that
assert heading typography or other styles affected by `normalize.css` should
import `@csstools/normalize.css/normalize.css` and
`@csstools/normalize.css/opinionated.css` too; importing only `tailwind.css`
will hide this cascade bug.

## Compose components around their responsibilities

- For compound controls, keep the meaningful parts visible in JSX and follow the
  existing project/Radix composition, such as `Select`, `SelectTrigger`,
  `SelectContent`, and `SelectItem`. Prefer this over one opaque component whose
  props describe every part of the control.
- Add a wrapper when it owns reusable behavior, accessibility, a styling contract,
  or a domain concept. Do not add layers that only rename a component, forward the
  same props, or introduce another layout element. Reuse the existing UI wrapper
  directly when it already provides the needed behavior and styling. Even when
  intermediate components have their own purpose, avoid serially forwarding the
  same state and callbacks through each layer when their descendants can read
  shared values from an appropriately scoped context.
- Keep component props focused on that component's responsibility. Do not make a
  single component switch between unrelated layouts or behaviors through a large
  collection of optional props. Compose focused components at the page or feature
  boundary instead; keep one-off composition local.
- Keep state with the nearest component that owns it. When several descendants
  need the same feature state or callbacks, provide them through a feature-scoped
  context and a named hook in the nearest shared module. Keep state and callbacks
  as direct props when they serve only one child; do not create broad application
  context for page-specific state. Keep transient interaction state, such as hover
  or dialog-open state, local to the component that uses it.

For example, compose a select from its semantic parts:

```tsx
<Select value={range} onValueChange={onRangeChange}>
  <SelectTrigger aria-label="Time range">
    <SelectValue placeholder="Choose a range" />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value="last_hour">Last hour</SelectItem>
    <SelectItem value="last24_hours">Last 24 hours</SelectItem>
  </SelectContent>
</Select>
```

Use a feature-scoped context and hook when multiple descendants share state or
callbacks; expose only the values they share. Keep each page's composition and
page-specific data selection in its route.

## Handle DOM events without unnecessary effects

Use React event props on the owning element instead of registering `document` or
`window` listeners inside `useEffect` when the events stay inside that subtree.

- Use React capture props (`onPointerDownCapture`, `onContextMenuCapture`, and
  similar) when a wrapper or provider must observe an event before descendants
  or Radix triggers handle it. React capture traverses portals inside the same
  tree without leaking global listeners across unrelated UI.
- Reserve `useEffect` + `addEventListener` for genuine external sources such as
  `window` `resize`/`scroll`, `document` `visibilitychange`, `storage`, custom
  window events, or listeners that require `{ passive: false }`.
- Narrow event targets with `instanceof Element` (or the specific element type)
  instead of casting `event.target as Element`.
- Handle every trigger modality when tracking pointer or context-menu origins.
  Do not assume `event.button === 2`: Radix `ContextMenuTrigger` opens on
  `pointerType !== 'mouse'` long-presses (`button === 0`), while keyboard
  shortcuts (`Shift+F10`, Menu key) and macOS `Ctrl+click` fire `contextmenu`
  without a secondary-button `pointerdown`. Extract a small helper when more
  than one handler captures the same state, such as target and selection.
- Preserve native touch/pen text selection on selectable text
  (`user-select !== 'none'`) and text-entry controls. Do not call
  `event.preventDefault()` or open a custom modal context menu over a touch
  long-press selection gesture, and restore `-webkit-touch-callout: default` on
  selectable regions. Style selection highlights with M3E / Android 17 semantic
  tokens (`primary-container` / `on-primary-container`) rather than raw color
  literals.

## Choose the control for a setting value

A setting that takes one value from a fixed set is a row with its title and optional
description at the start and a chip `Select` (`variant="chip"`) at the end, like the
DNS enhanced mode. The trigger shows the current value, so nothing has to be opened to
read it, and every setting of this kind looks and behaves the same.

```tsx
<Item data-slot="tun-stack-selector">
  <ItemContent>
    <ItemTitle>{m.settings_clash_settings_tun_stack_label()}</ItemTitle>
  </ItemContent>

  <ItemTrailing>
    <Select variant="chip" value={stack} onValueChange={handleStackChange}>
      <SelectTrigger aria-label={m.settings_clash_settings_tun_stack_label()}>
        <SelectValue />
      </SelectTrigger>

      <SelectContent>
        {stacks.map((stack) => (
          <SelectItem key={stack} value={stack}>
            {STACK_LABELS[stack]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </ItemTrailing>
</Item>
```

- Put the explanation of the current value in `ItemDescription`. When the options
  cannot be told apart by name, each may carry a one-line summary in the menu.
- Disable the whole `Select` while the value cannot change, and disable a `SelectItem`
  that is unavailable only in the current state. When the state locks every other
  option for as long as the app is installed, keep the `Select` openable and disable
  those items, so they can still be read. Omit an option the platform or core can never
  offer.
- Give the trigger an `aria-label` that repeats the row title. A row that still sits
  in a `SettingsCard` places the same `Select` in its `ItemContainer`, where a
  switch would go, so it matches the rows around it.
- A `Select` value is a string. Map a `null` choice, such as "use the core default", to
  a named sentinel constant and back in the change handler.
- Inside a form or dialog, where the field sits with `Input`s, use the outlined
  variant and the field name as the `SelectValue` placeholder, the same way
  outlined text fields are labelled.

Do not use these for choosing a setting value:

- **A segmented button or tab-style button row.** It belongs to switching what a view
  shows, such as tabs, filters, and scopes, and is not a place to edit a setting.
- **A chevron row that opens a dropdown menu with checkable items.** A trailing chevron
  means the row opens a sub-page or dialog (`SettingsLinkRow`, `ItemAction`), never a
  menu of values.
- **A dropdown menu.** A menu lists actions. Use it for commands, not to pick a value.

A choice that is a visual picker in its own right, such as swatch or radio cards, or
a grid with one choice per resource, may keep its specialized control.

## Compose modals and preserve their lifecycle

- Compose ordinary dialogs with `Modal`, `ModalTrigger`, `ModalContent`, and
  `ModalClose` from `@nyanpasu/ui/modal`. Let `Modal` own its open state. Do not
  lift a boolean into the page/provider and forward `open`/`onOpenChange` through
  dialog wrappers merely to handle a button click or a successful save.
- Keep the root, trigger, and `ModalContent` mounted across opening and closing.
  `ModalContent` owns presence and unmounts its portal after the exit animation.
  Do not use `{open && <Dialog />}`, mount a permanently open root to show a
  dialog, or conditionally remove `ModalContent` when clearing a selection.
- Descendants can call `useModal().setOpen(false)` after a successful asynchronous
  operation. Keep form hooks in a component under the root. Use `ModalClose` for
  cancel/close buttons; it forwards button variants, loading, disabled, and
  `asChild` behavior. Validation or save failures must leave the dialog open.
- Reset drafts on the next opening (for example with `onOpenAutoFocus`), or clean
  up through `ModalContent.onExitComplete`. Do not reset fields or remove the
  displayed data as soon as closing starts. Invalidate pending work on close when
  necessary, without resetting its visible result during exit.
- For submissions that must finish before dismissal, set
  `ModalContent dismissible={!saving}` and disable explicit close actions while
  saving. `dismissible` blocks Escape and outside interaction; application code
  can still close through the local context when the save completes. Disable the
  submit button too, and use the existing `useLockFn` on submit handlers when a
  form also accepts Enter. Prevent the native submit event before entering the
  lock, including for repeated submissions. Query refreshes must not reset a
  pending form; reset
  its draft on opening instead.
- A menu item disappears after selection. Use a persistent `ModalAnchor` around
  its menu button/heading and open through the nearest modal context. The anchor
  provides a shared layout origin without changing the button's own behavior.
  Keep it mounted through exit. Use `ModalTrigger` directly for normal buttons;
  each trigger has its own origin, including when several triggers share a root.
- Controlled roots are reserved for external lifecycles such as a router blocker,
  incoming import requests, or one detail dialog over virtualized/live rows.
  Explain the reason at the owner, keep the root/content mounted, and retain the
  content until exit. Controlled state itself does not disable animation; a
  missing origin or premature unmount interrupts it.
- Preserve the trigger/anchor's positioning and accessible behavior. Closing
  restores focus to the actual opener when it is still connected; consumers can
  override the autofocus callbacks for a concrete interaction requirement.

## Keep floating overlays clear of window chrome

- Content-anchored floating overlays (`Tooltip`, `SharedTooltip`, `HoverCard`,
  `Popover`, `Combobox`, `Select`, `DropdownMenu`, `ContextMenu`,
  `SplitButtonMenu`, `FabMenu`, and `DateTimeField`) must stay within the
  content region below persistent top chrome (the custom window titlebar and,
  when shown, the desktop top navbar). Never rely on raising the titlebar
  `z-index` to clip overlays underneath it; let collision detection flip or
  clamp them instead.
- Every content-anchored Radix Popper wrapper in `@nyanpasu/ui` must read
  `useFloatingBoundary()` from `@nyanpasu/ui/floating-boundary` and pass
  `collisionBoundary={collisionBoundary ?? defaultBoundary}` alongside a
  non-zero default `collisionPadding` (`8` or `12`) and an available-height
  clamp (`maxHeight: var(--radix-*-content-available-height)` with vertical
  scrolling when needed).
- Chrome-owned menus whose triggers live inside the titlebar itself (`Menubar`
  and `HeaderTitleMenu`) are exempt: `Menubar` does not consume
  `useFloatingBoundary()`, and window headers render outside
  `FloatingBoundaryProvider`.
- Every window shell with a custom titlebar mounts `FloatingBoundaryProvider`
  around the content container below the titlebar (and below `app-navbar` in
  the main window). Full-height CSS-positioned overlays such as `Drawer` and
  `DateTimeField` respect `--app-top-inset` (defined in
  `frontend/nyanpasu/src/assets/styles/index.css`) to stay clear of top chrome.

## Organize routed pages and their modules

- A feature with distinct navigable pages must use nested file routes and a
  route outlet, rather than a large conditional page component under `_modules/`.
  The parent `route.tsx` owns the shared layout and state that must survive child
  navigation, such as filters, scope, time range, and paused updates.
- Use the project's `AnimatedOutletPreset` from
  `@/components/router/animated-outlet` as the default outlet for nested app pages.
  It supplies the shared route transitions and history direction; do not build
  page-specific animation wrappers. Use a plain `Outlet` only when the route has
  a concrete reason to omit transitions. Keep the surrounding scroll surface
  clipped (`overflow-clip`) so entering and exiting pages cannot spill into the
  sidebar or create horizontal overflow, and preserve content sizing and spacing
  inside the animated wrapper. The animated page must fill the available content
  height, even on short routes: provide a resolved height or viewport-derived
  minimum height on its parent, use a column flex layout, and let the outlet grow
  with `flex-1`. Carry this height chain through scroll-area content wrappers;
  `h-full` on a child of an auto-height parent is insufficient. Keep long content
  scrollable rather than fixing every page to the viewport height. See the
  component's JSDoc for the layout contract. A layout that frames the routed
  page differently per page (through `renderOutlet` or a branch around the
  outlet) decides the frame from `useMatches`, not the location: the location
  changes a render before the outlet switches pages, so a page sliding out
  would otherwise slide out in the next page's frame.
- A tool page may opt in to the fill layout instead of scrolling as a whole, but
  only when every region of the page scrolls internally. It declares
  `staticData: { layout: 'fill' }` on its route (the option is typed in
  `@/components/router/route-layout`), and the layout route that owns the scroll
  surface reads it with `useLeafRouteLayout()` and, for a fill page, gives the
  content container `h-full` instead of `min-h-full`, the outlet `min-h-0`, and
  the scroll viewport `overflow-clip`. Other pages of that layout keep scrolling.
  The page is a `flex min-h-0 flex-1 flex-col overflow-hidden` column. Its header
  is a toolbar of fixed height (`PageToolbar` from `@/components/page-toolbar`)
  instead of a scrolling `PageTitle`, and every region below it is `min-h-0 flex-1`
  with its own `ScrollArea`, like `DataPage`. Do not use it for a page whose
  content only happens to be short.
- Scrolling pages and mobile navigation hubs must use `PageTitle` from
  `@/components/page-title` inside `AppContentScrollArea` rather than ad-hoc
  `<h1>` headings; full-height tool pages without a bottom dock use
  `PageToolbar` from `@/components/page-toolbar`:
  - **Scrolling pages and mobile navigation hubs** (including `more`,
    `profiles`, `providers`, `rules`, `logs`, `topology`, `proxies`,
    `connections`, `settings`, and profile detail) use `PageTitle` inside
    `AppContentScrollArea` (or `ScrollArea`). Hubs reached from `/main/more`
    pass `backTo="/main/more"` so narrow views show a back button to More while
    desktop hides it (`md:hidden`). From 600px up, the `settings`, `proxies`
    and `profiles` hubs are a list pane beside their pages (see
    [Adaptive width tiers](design-language.md#adaptive-width-tiers)): the pane
    starts with the list, as on desktop, and the hub URL redirects to its
    default page. Profiles leads back to More through the navbar.
  - **Full-height tool pages with a top toolbar** (`profiles/global` and
    `profiles/inspect`) use `PageToolbar` from `@/components/page-toolbar` at
    the top of the page. A narrow `profiles/global` stacks its columns in one
    scroll area and puts a `PageTitle` at its top instead, so the title
    scrolls away with them.
  - **`DataPage` views with a bottom floating dock** (`connections/list`,
    `rules/list`, `logs/list`, and `topology/*`) omit `PageToolbar`. On a wide
    window they keep `BackButton` and `ReturnButton` inside their bottom
    floating `DataPageToolbar` dock alongside filters, tabs, search, and page
    actions. On a narrow window the way back, `ReturnButton` and the page
    actions move into a `PageTitle` at the top of the list's own scroll area,
    so its large title scrolls away with the cards, and the dock keeps search,
    removable filters and an action on the whole list, such as closing all
    connections. A dock with nothing left in it is not rendered. A virtual list below the title offsets its rows by
    `useScrollMargin`, and a control it owns, such as its sort choices, renders
    into a slot in the filter drawer.
  - **Subpages hide the narrow-window navbar**: a page whose crumb has a parent
    has its own way back, so the floating navbar slides away and the page's
    bottom dock takes its place and margins. A page that shows what its hub
    offers is not such a subpage: it keeps the navbar and has no back button. A
    hub declares `crumb.hub` when that holds on desktop, plus `crumb.medium`
    when it holds from 600px; `route-crumbs.ts` decides this for both.
  - **Filters and sort below 900px** go into one bottom `Drawer` opened by a
    filter button; search and actions on the whole list stay outside (see
    [Adaptive width tiers](design-language.md#adaptive-width-tiers)).
    The button, drawer shell and sections are in
    `(main)/main/_modules/filter-drawer.tsx`; `connections/list`,
    `proxies/group`, `rules/list`, `logs/list` and `topology` pass their own
    sections to it.
  - **`connections/list` from 600px to 899px** splits into the cards and the
    selected connection's details. It has no dock: the header with the filter
    button and the toolbar head the list, and both panes scroll under the navbar
    (`data-app-content-scroll-area`).
  - **ScrollArea sticky contract**: `ScrollArea` / `AppContentScrollArea` viewports
    must allow their inner wrapper to grow past the viewport height
    (`min-h-full! shrink-0!`) on scrolling pages so `PageTitle`'s `sticky top-0`
    bar remains pinned throughout the entire scroll; only `data-[layout=fill]`
    and horizontal-only (`scrollbars="horizontal"`) viewports clamp the wrapper
    to `min-h-0! flex-1!`.
- Place a child page in its own directory with `index.tsx`, for example
  `topology/flow/index.tsx`, instead of a flat `topology/flow.tsx`. Place
  modules used only by that page in `topology/flow/_modules/`.
- The `index.tsx` must define the named page component and own its composition,
  including data selection, loading, and empty states. Do not make it a one-line
  forwarding wrapper around a separate generic page controller. Reuse focused
  presentational components and hooks instead.
- Determine production module scope from its actual consumers. Components,
  hooks, and helpers used only by the map belong in `topology/map/_modules/`;
  those used only by connection paths belong in `topology/flow/_modules/`.
  Do not keep page-specific modules in the parent's `_modules/` or promote them
  there for hypothetical future reuse. Test files still follow the package's
  `tests/` layout described in the testing guide.
- Place shared feature modules in the nearest common ancestor's `_modules/`,
  for example `topology/_modules/traffic-context.tsx`. Do not place helper files
  alongside route files or use a leading `-` to hide them from route generation.
  The app's existing route generator ignores `_modules/`.
- Use router links for page navigation and preserve the parent's typed search
  state and cross-navigation return ticket. Keep shared query and polling owners
  in the parent so child navigation does not reset pause state or duplicate
  subscriptions. Redirect existing shared URLs when paths change.
- The back button goes to the page's semantic parent: the nearest earlier
  `crumb` on the route chain. When a page is reached from somewhere other than
  the route it is nested under, such as a settings page listed beside its
  URL parent in the navigation, declare `crumb.parent` so Back returns to where
  the user came from. A routed detail page needs a `crumb` of its own; without
  one it has no parent and shows no Back. Do not use `history.back()` for a
  static parent, and do not pass `backTo` to reach a crumb parent.
- Regenerate the route tree through the app's existing Vite route plugin; never
  hand-edit generated route declarations.

## Gate pages and controls on permissions

- Read what the caller may do from `useCapabilities()`
  (`@/components/auth/capabilities`), the immutable `rpc_describe` snapshot of
  the page runtime. Write a permission as the backend displays it,
  `resource:access` (`'proxy:write'`); `write` includes `read`. Never gate on a
  role name: the backend reports the role only for display, and a custom grant
  has none.
- Gate a page or a viewer on the `read` of the documents it loads, with
  `RequireCapability permission="profile:read"` and a `RestrictedContent`
  fallback, so its queries never run for a caller that would be refused. Keep
  editable controls visible but inert with `ReadOnlyScope permissions={[...]}`
  naming the `write` each control needs. It disables native form controls
  through a fieldset; gate custom clickable elements and links explicitly. Gate one command with
  `RequireCapability command="..."` when its own `allowed` flag is what matters.
- The `sensitive` marking of a command never decides what is shown: a caller
  that holds the domain's `read` may see it. Use the marking only to tell the
  user what a grant can read, as the token dialog does.
- `remote` controls render only on the desktop, whatever the caller holds.

## Organize i18n messages by feature

- Use the existing feature/component namespace for new message keys. Dashboard
  widget text, including configuration controls, uses `dashboard_widget_*`
  (for example, `dashboard_widget_proxy_shortcuts_config_orientation`). Do not create a parallel
  prefix such as `dashboard_config_*` for the same component family.
- Include the owning component's name for messages used only by that component.
  For example, messages exclusive to `core_service` carry a `core_service` segment
  under their feature namespace. Dashboard options exclusive to `ProxyShortcutsWidget`
  or `CoreShortcutsWidget` use `dashboard_widget_proxy_shortcuts_*` or
  `dashboard_widget_core_shortcuts_*`. Shared messages belong to the smallest
  common scope, such as `dashboard_widget_config_*` for shared configuration UI.
- Place new keys beside the related messages in every locale file, keeping the
  same logical groups and order across locales. Do not append unrelated new keys
  at the end of the file. Update locale sources and regenerate Paraglide output
  through its existing workflow; do not hand-edit generated message modules.
- For locale-specific terminology, counters, units, and the current coverage
  audit, see [Internationalization and translation](i18n.md).

## React Compiler and memoization

React Compiler runs on `frontend/*/src` via `oxc-transform-react` (`infer` mode
with `validateNoImpureFunctionsInRender: true`, configured in
`frontend/nyanpasu/vite.config.react.ts`).

- **New code**: do not add boilerplate `useMemo` or `useCallback` by default.
  Let the compiler memoize derived values, inline callbacks, object/array props,
  and JSX subtrees. Keep render paths pure: subscribe to external or mutable
  stores with `useSyncExternalStore`, and avoid reading mutable caches or impure
  values directly during render.
- **Existing code**: do **not** bulk-remove existing `useMemo` or `useCallback`
  calls across the codebase. Only remove manual memoization opportunistically
  when editing a file and after confirming all three conditions:
  1. The component or hook is actually compiled and not bailed out (for example,
     components using `@tanstack/react-virtual`'s `useVirtualizer`,
     `react-hook-form`'s `form.watch`, `try`/`finally`, or reading refs during
     render are skipped by the compiler and still need manual memoization where
     appropriate).
  2. The existing dependency array was not intentionally narrower than the
     captured values to suppress recomputation or downstream effect re-runs.
  3. `useMemo` is not used as a one-time stateful or mutable instance container
     (replace those with `useState(() => ...)` or `useRef`, because React may
     discard memoized caches at any time).
- For the full compilation coverage, third-party compatibility boundaries, and
  all 98 bailed-out functions (`file:line` and reason), see
  [React Compiler (Oxc) Pilot & Bailout Reference](../report/2026-12-28-react-compiler-oxc.md).

## What is enforced

| Requirement                                                                                                                                    | Enforcement                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Mechanical formatting, imports, Tailwind class ordering                                                                                        | Prettier                            |
| Existing correctness, hooks, props, and import rules                                                                                           | Oxlint                              |
| Radix boundary                                                                                                                                 | Oxlint error outside `frontend/ui/` |
| Types                                                                                                                                          | Package TypeScript checks           |
| CSS declarations and selectors                                                                                                                 | Existing Stylelint configuration    |
| React Compiler memoization & render purity                                                                                                     | `oxc-transform-react` + code review |
| Meaningful slots, reusable constants, logical blank lines, readable class lists, component reuse, DOM event handling, design and i18n grouping | Mandatory code review               |

Run `pnpm lint:oxlint`, `pnpm lint:prettier`, and `pnpm typecheck` as appropriate.
The [Oxlint import rule](https://oxc.rs/docs/guide/usage/linter/rules/eslint/no-restricted-imports)
supports the enforced boundary. Custom JS rules are possible, but syntax checks
cannot reliably decide semantic reuse or visual design. These review requirements
remain mandatory even when all tools pass.
