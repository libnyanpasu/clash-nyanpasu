import ArrowDownwardRounded from '~icons/material-symbols/arrow-downward-rounded'
import ArrowForwardRounded from '~icons/material-symbols/arrow-forward-rounded'
import BoltRounded from '~icons/material-symbols/bolt-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import EditRounded from '~icons/material-symbols/edit-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import ShareRounded from '~icons/material-symbols/share-rounded'
import { Badge, Button } from '@nyanpasu/ui'
import { GuidelineComparison, PageHeader } from '../studio/stage'

export function GuidelinesPage() {
  return (
    <div className="flex flex-col gap-6" data-slot="gallery-guidelines-page">
      <PageHeader
        eyebrow="Guidelines · Living Spec"
        title="Do & Don’t Visual Contracts"
        description="Every rule from docs/development/design-language.md and the m3-expressive-ui skill rendered live with real tokens, so design reviews compare tangible artifacts instead of abstract prose."
        badges={['design-language.md', 'm3-expressive-ui', 'WCAG AA']}
      />

      <GuidelineComparison
        title="1. Brand-Tinted Chrome & Semantic Container Pairs vs. Dark-Mode Role Inversion"
        rule="Pair primary-container (WindowHeader) with secondary-container (AppNavbar / EditorToolbar) and primary-container active navbar pills using their matching on-* foreground tokens. Never invert primary/on-primary roles across light and dark modes."
        doTitle="Semantic primary / secondary container chrome"
        doNote="Keeps Clash Nyanpasu's signature brand-tinted chrome while preserving WCAG contrast across all 9 MCU schemes."
        doDemo={
          <div className="bg-secondary-container text-on-secondary-container rounded-large flex items-center gap-2 p-2">
            <span className="bg-primary-container text-on-primary-container inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium">
              <CheckRounded className="size-4" />
              Proxies
            </span>
            <span className="text-on-secondary-container/80 hover:bg-on-secondary-container/10 rounded-full px-3.5 py-1.5 text-xs font-medium">
              Profiles
            </span>
          </div>
        }
        dontTitle="Inverted primary / on-primary hack"
        dontNote="Uses on-primary as a background in dark mode, breaking contrast on high-contrast or monochrome themes."
        dontDemo={
          <div className="bg-primary-container dark:bg-on-primary rounded-large flex items-center gap-2 p-2">
            <span className="bg-inverse-primary dark:bg-primary-container text-primary inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium">
              Proxies
            </span>
            <span className="bg-surface-variant text-on-surface-variant rounded-full px-3.5 py-1.5 text-xs font-medium">
              Profiles
            </span>
          </div>
        }
      />

      <GuidelineComparison
        title="2. Asymmetric Grouped Lists vs. Card Soup"
        rule="Group related settings rows using tonal surfaces and asymmetric corners (24px outer, 4px inner, 4px gap) rather than wrapping every row in bordered drop-shadow cards."
        doTitle="Tonal grouped list (no shadows)"
        doNote="Rows read as one cohesive group while clearly separating each touch target."
        doDemo={
          <div className="flex flex-col gap-1">
            <div className="bg-surface-container-lowest dark:bg-surface-container text-on-surface rounded-t-large rounded-b-extra-small px-4 py-2.5 text-xs font-medium">
              System Proxy
            </div>
            <div className="bg-surface-container-lowest dark:bg-surface-container text-on-surface rounded-extra-small px-4 py-2.5 text-xs font-medium">
              TUN Mode
            </div>
            <div className="bg-surface-container-lowest dark:bg-surface-container text-on-surface rounded-t-extra-small rounded-b-large px-4 py-2.5 text-xs font-medium">
              Allow LAN
            </div>
          </div>
        }
        dontTitle="Card soup with borders & shadows"
        dontNote="Every row competes for elevation, creating visual noise on dense settings screens."
        dontDemo={
          <div className="flex flex-col gap-3">
            {['System Proxy', 'TUN Mode', 'Allow LAN'].map((label) => (
              <div
                key={label}
                className="bg-surface-container-lowest dark:bg-surface-container border-outline text-on-surface rounded-medium border px-4 py-2.5 text-xs font-medium shadow-md"
              >
                {label}
              </div>
            ))}
          </div>
        }
      />

      <GuidelineComparison
        title="3. Single High-Emphasis CTA vs. Uniform Loudness"
        rule="Give each section one unmistakably primary CTA (flat or fab); keep secondary actions stroked or basic so attention lands where it matters."
        doTitle="Clear action hierarchy"
        doNote="Primary Save stands out immediately against calm secondary actions."
        doDemo={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="flat">Apply</Button>
            <Button variant="stroked">Test</Button>
            <Button variant="basic">Cancel</Button>
          </div>
        }
        dontTitle="Every button screaming at once"
        dontNote="When every control uses filled primary weight, nothing has hierarchy."
        dontDemo={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="flat">Apply</Button>
            <Button variant="flat">Test</Button>
            <Button variant="flat">Cancel</Button>
          </div>
        }
      />

      <GuidelineComparison
        title="4. Start-Aligned Menu Items vs. Split Justification"
        rule="Per docs/development/typescript.md, menu items align icon and label to the start. Only component-owned indicators (submenu arrows, shortcuts) sit at the trailing edge."
        doTitle="Start-aligned icon + label"
        doNote="Predictable left scanline across dropdowns, context menus, and menubars."
        doDemo={
          <div className="bg-surface-container-high rounded-large flex w-56 flex-col p-1.5">
            <div className="hover:bg-on-surface/8 text-on-surface rounded-medium flex items-center gap-2.5 px-3 py-2 text-xs">
              <EditRounded className="size-4" />
              <span>Edit profile</span>
            </div>
            <div className="hover:bg-on-surface/8 text-on-surface rounded-medium flex items-center gap-2.5 px-3 py-2 text-xs">
              <ShareRounded className="size-4" />
              <span>Share link</span>
            </div>
          </div>
        }
        dontTitle="justify-between splitting label"
        dontNote="Forces the eye to ping-pong horizontally across menus."
        dontDemo={
          <div className="bg-surface-container-high rounded-large flex w-56 flex-col p-1.5">
            <div className="text-on-surface rounded-medium flex items-center justify-between px-3 py-2 text-xs">
              <EditRounded className="size-4" />
              <span>Edit profile</span>
            </div>
            <div className="text-on-surface rounded-medium flex items-center justify-between px-3 py-2 text-xs">
              <ShareRounded className="size-4" />
              <span>Share link</span>
            </div>
          </div>
        }
      />

      <GuidelineComparison
        title="5. Single-Line Inline Button & Tab Layout vs. Wrapped Icon + Label"
        rule="Button, SegmentedButtonItem, and AnimatedTabsItem default to inline/flex single-line layout (items-center justify-center whitespace-nowrap) with non-shrinking icons so labels and icons stay on one line. Only opt into whitespace-normal for intentional multi-line controls."
        doTitle="Single-line inline-flex button"
        doNote="Label and icon align horizontally on one line without extra flex classes at every call site."
        doDemo={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="flat">
              <span>Explore Color System</span>
              <ArrowForwardRounded className="size-4" />
            </Button>
            <Button variant="stroked">
              <span>Inspect surface tiers</span>
              <ArrowForwardRounded className="size-4" />
            </Button>
          </div>
        }
        dontTitle="Inline-block / wrapped button content"
        dontNote="Block-level SVG icons drop onto a second line and clip inside the fixed 40px pill height."
        dontDemo={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="flat" className="inline-block whitespace-normal">
              <span>Explore Color System</span>
              <ArrowForwardRounded className="size-4" />
            </Button>
          </div>
        }
      />

      <GuidelineComparison
        title="6. Aligned Equal-Footprint FAB Stack vs. Off-Center Mismatched Buttons"
        rule="Stack Scroll-to-Bottom and a Primary/Utility FAB inside ONE flex flex-col items-center gap-3 container at bottom-[calc(var(--app-bottom-inset,0px)+16px)]. Match the 56×56 footprint (size-14 rounded-full secondary-container over size-14 rounded-large primary-container) so hierarchy comes from shape and tone, never misaligned sizes."
        doTitle="Single centered 56×56 stack"
        doNote="Shared vertical centerline, matched footprint, shape/tone contrast, and semantic tokens."
        doDemo={
          <div className="flex justify-end pr-2">
            <div className="flex flex-col items-center gap-3">
              <div className="relative">
                <Button
                  variant="tonal"
                  icon
                  aria-label="Jump to latest"
                  className="bg-secondary-container text-on-secondary-container size-14 rounded-full shadow-sm"
                >
                  <ArrowDownwardRounded className="size-6" />
                </Button>
                <Badge
                  size="count"
                  variant="primary"
                  className="pointer-events-none absolute -top-1 -right-1 px-1.5"
                >
                  12
                </Badge>
              </div>
              <Button variant="fab" icon aria-label="Test latency">
                <BoltRounded className="size-6" />
              </Button>
            </div>
          </div>
        }
        dontTitle="Right-aligned 48px over 56px + ad-hoc colors"
        dontNote="Independent right-4 positioning drifts the 48px centerline 4px off the 56px FAB, and raw alpha/green hacks break dynamic palettes."
        dontDemo={
          <div className="flex justify-end pr-2">
            <div className="flex flex-col items-end gap-3">
              <Button
                variant="tonal"
                icon
                aria-label="Off-center scroll button"
                className="bg-secondary-container text-on-secondary-container size-12 rounded-full shadow-sm"
              >
                <ArrowDownwardRounded className="size-6" />
              </Button>
              <Button
                variant="fab"
                icon
                aria-label="Ad-hoc delay test"
                className="bg-primary-container/35 backdrop-blur"
              >
                <BoltRounded className="size-6" />
              </Button>
            </div>
          </div>
        }
      />

      <GuidelineComparison
        title="7. Synced Anchor-Origin Pop Motion vs. Clipped Borders & Mismatched Curves"
        rule="All floating popups (Popover, DropdownMenu, ContextMenu, Menubar, SplitButton, Select, HoverCard) share getPopupRevealMotion() from @nyanpasu/ui/m3e-motion — GPU-composited scaleX/scaleY/x/y + opacity from the resolved transform-origin so superellipse(1.25) borders and drop shadows are never clipped."
        doTitle="One shared unclipped reveal curve"
        doNote="Popover uses defaultSpatial/Effects; compact menus, Select, and HoverCard use fastSpatial/Effects with the same transform + opacity reveal and reduced-motion fade fallback."
        doDemo={
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="bg-primary-container text-on-primary-container rounded-full px-3 py-1 font-medium">
              Popover · default
            </span>
            <span className="bg-secondary-container text-on-secondary-container rounded-full px-3 py-1 font-medium">
              DropdownMenu · fast
            </span>
            <span className="bg-secondary-container text-on-secondary-container rounded-full px-3 py-1 font-medium">
              Select · fast
            </span>
            <span className="bg-secondary-container text-on-secondary-container rounded-full px-3 py-1 font-medium">
              HoverCard · fast
            </span>
          </div>
        }
        dontTitle="Per-component scaleY or linear fades"
        dontNote="Makes menus feel disconnected from the Activity Center popover and ignores collision-flipped data-side / data-align."
        dontDemo={
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="bg-surface-container-highest text-on-surface-variant rounded-small px-3 py-1 font-mono">
              Popover: clipPath
            </span>
            <span className="bg-surface-container-highest text-on-surface-variant rounded-small px-3 py-1 font-mono">
              Menu: scaleY(0.92)
            </span>
            <span className="bg-surface-container-highest text-on-surface-variant rounded-small px-3 py-1 font-mono">
              HoverCard: y-offset
            </span>
          </div>
        }
      />
      <GuidelineComparison
        title="8. Gesture- & Scroll-Driven Motion vs. Binary Threshold Pops"
        rule="Continuous interactions (scroll, drag, swipe, resize) must follow the user's action 1:1 from 0 to 1 without per-frame React setState re-renders. Measure stable layout coordinates (offsetTop/offsetHeight), use mask-image instead of clip-path for soft shelf clipping, clear transient inline styles at rest, and respect prefers-reduced-motion."
        doTitle="Continuous 1:1 interpolation (0..1)"
        doNote="Card tuck, mask fade, shelf icon width/opacity, and history count all track scroll position directly — reversing mid-scroll reverses smoothly with zero jitter."
        doDemo={
          <div className="flex flex-col gap-2 text-xs">
            <div className="flex items-center justify-between font-mono text-[11px]">
              <span className="text-on-surface-variant">offsetTop + rAF</span>
              <span className="text-ok">0 React renders/frame</span>
            </div>
            <div className="bg-surface-container-highest h-2 overflow-hidden rounded-full">
              <div className="from-primary/40 to-primary h-full w-2/3 rounded-full bg-gradient-to-r" />
            </div>
            <div className="text-on-surface-variant flex justify-between font-mono text-[10px]">
              <span>0.0 (free)</span>
              <span>0.25 (enter)</span>
              <span>0.75 (docked)</span>
              <span>1.0</span>
            </div>
          </div>
        }
        dontTitle="Detached state threshold + getBoundingClientRect"
        dontNote="Calling setState on every scroll frame while reading transformed rects causes feedback jitter, abrupt >0.08 pops, and stale mid-gesture states."
        dontDemo={
          <div className="flex flex-col gap-2 text-xs">
            <div className="flex items-center justify-between font-mono text-[11px]">
              <span className="text-on-surface-variant">
                if (overlap &gt; 0.08) setState()
              </span>
              <span className="text-error">feedback loop</span>
            </div>
            <div className="bg-surface-container-highest flex h-2 overflow-hidden rounded-full">
              <div className="bg-error/50 h-full w-1/3" />
              <div className="bg-error h-full w-2/3" />
            </div>
            <div className="text-on-surface-variant flex justify-between font-mono text-[10px]">
              <span>hidden</span>
              <span>hard pop!</span>
              <span>visible</span>
            </div>
          </div>
        }
      />

      <GuidelineComparison
        title="9. Dialog Part Padding vs. One Padded Surface"
        rule="Dialog, AlertDialog, Modal and Card surfaces carry no padding of their own: header p-4 pb-2, body px-4 py-2, footer p-2. A scrolling body is p-0 around a ScrollArea with px-4 py-2 inside, edged by either a fade or divider lines, never both."
        doTitle="Padding on header, body and footer"
        doNote="The footer pills sit concentric with the 28px corner, and a scroll area reaches the edges."
        doDemo={
          <div className="bg-surface-container-high rounded-extra-large flex flex-col">
            <div className="p-4 pb-2 text-base font-medium">Reload config?</div>
            <div className="text-on-surface-variant px-4 py-2 text-xs">
              Connections may briefly reset.
            </div>
            <div className="flex justify-end gap-2 p-2">
              <Button>Cancel</Button>
              <Button variant="flat">Reload</Button>
            </div>
          </div>
        }
        dontTitle="p-6 on the whole surface"
        dontNote="Actions float away from the corner and a scrollbar stops short of the edge."
        dontDemo={
          <div className="bg-surface-container-high rounded-extra-large flex flex-col gap-5 p-6">
            <div className="text-base font-medium">Reload config?</div>
            <div className="text-on-surface-variant text-xs">
              Connections may briefly reset.
            </div>
            <div className="flex justify-end gap-2">
              <Button>Cancel</Button>
              <Button variant="flat">Reload</Button>
            </div>
          </div>
        }
      />

      <GuidelineComparison
        title="10. Split Dialog Actions vs. A Row of Outlined Buttons"
        rule="No stroked buttons in a dialog: primary is flat, other footer actions are basic, body actions are tonal. With more than confirm and cancel, move the rest to the leading edge behind a flex-1 spacer, icon-only where the icon is unambiguous."
        doTitle="Icon action, spacer, confirm pair"
        doNote="The pair that closes the dialog reads as one group."
        doDemo={
          <div className="bg-surface-container-high rounded-extra-large flex gap-2 p-2">
            <Button icon aria-label="Reset" title="Reset">
              <RestartAltRounded className="size-5" />
            </Button>
            <div className="flex-1" />
            <Button>Cancel</Button>
            <Button variant="flat">Apply</Button>
          </div>
        }
        dontTitle="Outlined, packed to one side"
        dontNote="The outline competes with the primary action, and Reset sits where it is easily hit by mistake."
        dontDemo={
          <div className="bg-surface-container-high rounded-extra-large flex justify-end gap-2 p-2">
            <Button>Reset</Button>
            <Button variant="stroked">Cancel</Button>
            <Button variant="flat">Apply</Button>
          </div>
        }
      />

      <GuidelineComparison
        title="11. Native Touch Text Selection vs. Modal Context Menu Hijack"
        rule="Per docs/development/typescript.md, intercept subtree events with React *Capture props across all trigger modalities (button === 2, pointerType !== 'mouse', and contextmenu). On selectable text and text inputs, touch long-press yields to native selection handles and -webkit-touch-callout: default, using M3E/A17 primary-container highlights and glass menu surfaces."
        doTitle="Respect user-select + A17 tokens"
        doNote="UI chrome opens the frosted-glass ContextMenu; selectable text keeps native handles unobstructed with tonal primary-container highlighting."
        doDemo={
          <div className="flex flex-col gap-2 text-xs">
            <div className="bg-surface-container-high border-outline-variant/40 text-on-surface rounded-large border px-3 py-2">
              <span className="font-medium">select-none chrome</span> →{' '}
              <span className="text-on-surface-variant">
                touch/pen + right-click glass menu
              </span>
            </div>
            <div className="bg-surface-container-low border-outline-variant/40 text-on-surface rounded-large border px-3 py-2 select-text">
              <mark className="bg-primary-container text-on-primary-container rounded-extra-small px-1">
                select-text / input
              </mark>{' '}
              → native handles &amp; callout preserved
            </div>
          </div>
        }
        dontTitle="Global button===2 effect + raw blue overlay"
        dontNote="Misses touch/keyboard targets, hijacks long-press selection handles at 700ms, and hardcodes non-semantic RGB selection tints."
        dontDemo={
          <div className="flex flex-col gap-2 text-xs">
            <div className="bg-surface-container-highest text-on-surface-variant rounded-small px-3 py-2 font-mono">
              document.addEventListener(&apos;pointerdown&apos;, button === 2)
            </div>
            <div className="bg-surface-container-highest text-on-surface-variant rounded-small px-3 py-2 font-mono">
              700ms modal blocks handles · rgb(59 130 246 / 38%)
            </div>
          </div>
        }
      />
    </div>
  )
}
