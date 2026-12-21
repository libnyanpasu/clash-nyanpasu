import BoltRounded from '~icons/material-symbols/bolt-rounded'
import Brightness6Rounded from '~icons/material-symbols/brightness-6-rounded'
import CodeRounded from '~icons/material-symbols/code-rounded'
import NotificationsRounded from '~icons/material-symbols/notifications-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import ShieldRounded from '~icons/material-symbols/shield-rounded'
import WifiRounded from '~icons/material-symbols/wifi-rounded'
import { useState } from 'react'
import {
  AnimatedItem,
  Badge,
  BadgeDot,
  Button,
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  Circle,
  CircleSVG,
  CodeBlock,
  CodeBlockContent,
  CodeBlockHeader,
  CopyButton,
  EmptyState,
  HighlightText,
  InlineCode,
  ItemAction,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemSplitSwitch,
  ItemSwitch,
  Kbd,
  LazyImage,
  SearchField,
  Skeleton,
  Sparkline,
  StorageBar,
  StorageBarLegend,
  StorageBarLegendItem,
  StorageBarLegendLabel,
  StorageBarLegendValue,
  StorageBarSegment,
  StorageBarTrack,
  TextMarquee,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  type StorageBarTone,
} from '@nyanpasu/ui'
import { PageHeader, SpecimenCard } from '../../studio/stage'

const INITIAL_SERIES = [18, 24, 21, 35, 42, 39, 54, 48, 63, 58, 72, 65]

// Sizes in MB. Colour follows the category, never its rank by size.
const STORAGE_CATEGORIES: readonly {
  label: string
  tone: StorageBarTone
  value: number
}[] = [
  { label: 'Config & profiles', tone: 'series-1', value: 3.5 },
  { label: 'Cores & rule data', tone: 'series-2', value: 182.4 },
  { label: 'Databases', tone: 'series-3', value: 61.2 },
  { label: 'Backups', tone: 'series-4', value: 79.6 },
  { label: 'Logs', tone: 'series-5', value: 12.8 },
  { label: 'Cache & other', tone: 'neutral', value: 8.3 },
]

const STORAGE_WITH_EMPTY_CATEGORY = STORAGE_CATEGORIES.map((category) =>
  category.tone === 'series-4' ? { ...category, value: 0 } : category,
)

const formatMegabytes = (value: number) => `${value.toFixed(1)} MB`

const describeStorage = (
  categories: readonly { label: string; value: number }[],
) =>
  categories
    .map(({ label, value }) => `${label} ${formatMegabytes(value)}`)
    .join(', ')

function StorageBarSpecimen({
  categories,
}: {
  categories: readonly { label: string; tone: StorageBarTone; value: number }[]
}) {
  return (
    <StorageBar>
      <StorageBarTrack aria-label={describeStorage(categories)}>
        {categories.map(({ label, tone, value }) => (
          <Tooltip key={label}>
            <TooltipTrigger asChild>
              <StorageBarSegment value={value} tone={tone} />
            </TooltipTrigger>

            <TooltipContent>
              {label} · {formatMegabytes(value)}
            </TooltipContent>
          </Tooltip>
        ))}
      </StorageBarTrack>

      <StorageBarLegend>
        {categories.map(({ label, tone, value }) => (
          <StorageBarLegendItem key={label} tone={tone}>
            <StorageBarLegendLabel>{label}</StorageBarLegendLabel>
            <StorageBarLegendValue>
              {formatMegabytes(value)}
            </StorageBarLegendValue>
          </StorageBarLegendItem>
        ))}
      </StorageBarLegend>
    </StorageBar>
  )
}

const INLINE_SVG_PREVIEW =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3e64a7"/><stop offset="100%" stop-color="#685781"/></linearGradient></defs><rect width="320" height="120" rx="20" fill="url(#g)"/><circle cx="250" cy="60" r="36" fill="rgba(255,255,255,0.22)"/><text x="24" y="68" fill="#ffffff" font-family="sans-serif" font-size="18" font-weight="600">LazyImage SVG</text></svg>',
  )

const SAMPLE_YAML_SNIPPET = `mixed-port: 7890
allow-lan: false
mode: rule
dns:
  enable: true
  enhanced-mode: fake-ip`

export function SurfacesDataPage() {
  const [series, setSeries] = useState(INITIAL_SERIES)
  const [highlightQuery, setHighlightQuery] = useState('tokyo')
  const [animatedKey, setAnimatedKey] = useState(0)
  const [autoLaunch, setAutoLaunch] = useState(true)
  const [silentLaunch, setSilentLaunch] = useState(false)
  const [proxyGuard, setProxyGuard] = useState(false)
  const [extraDim, setExtraDim] = useState(true)
  const [lastAction, setLastAction] = useState<string>('None yet')

  const pushSample = () => {
    setSeries((current) => {
      const next = Math.max(
        10,
        Math.min(
          95,
          current[current.length - 1] + Math.round((Math.random() - 0.45) * 28),
        ),
      )
      return [...current.slice(1), next]
    })
  }

  return (
    <div className="flex flex-col gap-6" data-slot="gallery-surfaces-data-page">
      <PageHeader
        eyebrow="Components · Surfaces & Data"
        title="Cards, Sparklines & Data Display"
        description="Tonal cards without shadow clutter, code blocks & copy buttons, skeleton placeholders, D3 Catmull-Rom sparklines, search highlighting, auto-marquee overflow text, keyboard badges, circular meters, and empty states."
        badges={[
          'Card',
          'Badge',
          'ItemGroup',
          'ItemAction',
          'ItemSwitch',
          'ItemSplitSwitch',
          'CodeBlock',
          'InlineCode',
          'CopyButton',
          'Skeleton',
          'Sparkline',
          'StorageBar',
          'HighlightText',
          'TextMarquee',
          'Kbd',
          'Circle',
          'LazyImage',
          'EmptyState',
          'AnimatedItem',
        ]}
      />

      <SpecimenCard
        title="Badge & BadgeDot (Status, Tags, Dots & Counts)"
        description="Static M3E status badges, compact rounded tags, 6px unread/status dots, and 16px tabular-nums count pills."
        slots={['badge', 'badge-dot']}
        code={`<div className="flex items-center gap-2">
  <Badge variant="primary">Active</Badge>
  <Badge variant="secondary" size="sm" shape="rounded">YAML</Badge>
  <Badge variant="error" size="count">99+</Badge>
  <BadgeDot variant="error" />
</div>`}
      >
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              Pill Badges (size=&quot;md&quot;)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="neutral">Neutral</Badge>
              <Badge variant="primary">Primary</Badge>
              <Badge variant="secondary">Secondary</Badge>
              <Badge variant="tertiary">Tertiary</Badge>
              <Badge variant="error">Error</Badge>
              <Badge variant="outline">Outline</Badge>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              Compact Rounded Tags (size=&quot;sm&quot; ·
              shape=&quot;rounded&quot;)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="neutral" size="sm" shape="rounded">
                DIRECT
              </Badge>
              <Badge variant="primary" size="sm" shape="rounded">
                TUN
              </Badge>
              <Badge variant="secondary" size="sm" shape="rounded">
                VLESS
              </Badge>
              <Badge variant="tertiary" size="sm" shape="rounded">
                BETA
              </Badge>
              <Badge variant="error" size="sm" shape="rounded">
                EXPIRED
              </Badge>
              <Badge variant="outline" size="sm" shape="rounded">
                v1.19
              </Badge>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              Status Dots & M3E Count Pills
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <BadgeDot variant="error" />
                <BadgeDot variant="primary" />
                <BadgeDot variant="secondary" />
                <BadgeDot variant="tertiary" />
                <BadgeDot variant="neutral" />
              </div>

              <Badge variant="primary">
                <BadgeDot variant="primary" />
                Connected
              </Badge>

              <Badge variant="error">
                <BadgeDot variant="error" />
                Offline
              </Badge>

              <div className="flex items-center gap-2">
                <Badge variant="error" size="count">
                  3
                </Badge>
                <Badge variant="primary" size="count">
                  42
                </Badge>
                <Badge variant="error" size="count">
                  99+
                </Badge>
                <Badge variant="neutral" size="count">
                  128
                </Badge>
              </div>

              <div className="bg-surface-container-highest relative inline-flex size-10 items-center justify-center rounded-full">
                <NotificationsRounded className="text-on-surface-variant size-5" />
                <Badge
                  variant="error"
                  size="count"
                  className="absolute -top-0.5 -right-0.5"
                >
                  12
                </Badge>
              </div>
            </div>
          </div>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="ItemGroup, ItemAction, ItemSwitch & ItemSplitSwitch (Android 17)"
        description="Grouped settings and detail rows with asymmetric outer/inner radii, strict left-aligned content, disabled states, full-row switch labels, and two-target split switch rows that block detail entry while off."
        defaultSurface="canvas"
        slots={[
          'item-section',
          'item-group',
          'item-action',
          'item-switch',
          'item-split-switch',
        ]}
        controls={
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-on-surface-variant">
              Last detail action:{' '}
              <strong className="text-on-surface font-medium">
                {lastAction}
              </strong>
            </span>
            <span className="text-on-surface-variant">
              Toggle a split switch off to verify its detail entry is blocked.
            </span>
          </div>
        }
        code={`<ItemSection>
  <ItemSectionHeader>
    <ItemSectionTitle>Proxy Guard</ItemSectionTitle>
  </ItemSectionHeader>
  <ItemGroup>
    <ItemSplitSwitch
      leading={<ShieldRounded />}
      title="System Proxy Guard"
      description={enabled ? 'Enabled · Every 10s' : 'Disabled'}
      checked={enabled}
      onCheckedChange={setEnabled}
      onAction={openDetail}
    />
  </ItemGroup>
</ItemSection>`}
      >
        <div className="mx-auto flex max-w-2xl flex-col gap-4">
          <ItemSection>
            <ItemSectionHeader>
              <ItemSectionTitle>Network Preferences</ItemSectionTitle>
            </ItemSectionHeader>

            <ItemGroup>
              <ItemAction
                title="Network preferences"
                description="Do not turn on WLAN automatically"
                showChevron={false}
                onClick={() => setLastAction('Opened Network preferences')}
              />
              <ItemAction
                title="Non-carrier data usage"
                description="0 B used between Oct 30 and Nov 27"
                showChevron={false}
                disabled
                onClick={() => setLastAction('Should never fire')}
              />
            </ItemGroup>
          </ItemSection>

          <ItemSection>
            <ItemSectionHeader>
              <ItemSectionTitle>Startup</ItemSectionTitle>
            </ItemSectionHeader>

            <ItemGroup>
              <ItemSwitch
                title="Launch on startup"
                checked={autoLaunch}
                onCheckedChange={setAutoLaunch}
              />
              <ItemSwitch
                title="Start in background"
                description="Minimize window to tray when launched automatically"
                checked={silentLaunch}
                onCheckedChange={setSilentLaunch}
              />
            </ItemGroup>
          </ItemSection>

          <ItemSection>
            <ItemSectionHeader>
              <ItemSectionTitle>Two-Target Switch + Detail</ItemSectionTitle>
            </ItemSectionHeader>

            <ItemGroup>
              <ItemSplitSwitch
                leading={<ShieldRounded />}
                title="System Proxy Guard"
                description={
                  proxyGuard
                    ? 'Enabled · Check every 10s (click row to configure)'
                    : 'Disabled · Turn on to configure guard interval & bypass'
                }
                checked={proxyGuard}
                onCheckedChange={setProxyGuard}
                onAction={() =>
                  setLastAction('Entered System Proxy Guard detail')
                }
              />
              <ItemSplitSwitch
                leading={<Brightness6Rounded />}
                title="Extra Dim"
                description="Make screen dimmer than minimum brightness"
                checked={extraDim}
                onCheckedChange={setExtraDim}
                onAction={() => setLastAction('Entered Extra Dim detail')}
              />
              <ItemSwitch
                leading={<WifiRounded />}
                leadingVariant="tonal"
                title="Enable WLAN"
                defaultChecked={false}
              />
            </ItemGroup>
          </ItemSection>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="StorageBar"
        description="Composable usage bar: a track of proportional segments and a legend that always shows name and value. Categorical series-1…5 tokens stay fixed across seed colors; a zero segment is not drawn."
        slots={[
          'storage-bar',
          'storage-bar-track',
          'storage-bar-segment',
          'storage-bar-legend',
          'storage-bar-legend-item',
        ]}
        code={`<StorageBar>
  <StorageBarTrack aria-label="Config 3.5 MB, Cores 182.4 MB, …">
    <Tooltip>
      <TooltipTrigger asChild>
        <StorageBarSegment value={3.5} tone="series-1" />
      </TooltipTrigger>
      <TooltipContent>Config · 3.5 MB</TooltipContent>
    </Tooltip>
    …
  </StorageBarTrack>
  <StorageBarLegend>
    <StorageBarLegendItem tone="series-1">
      <StorageBarLegendLabel>Config</StorageBarLegendLabel>
      <StorageBarLegendValue>3.5 MB</StorageBarLegendValue>
    </StorageBarLegendItem>
  </StorageBarLegend>
</StorageBar>

// Measuring: compose a busy track with one neutral segment
<StorageBarTrack aria-label="Measuring…" aria-busy>
  <StorageBarSegment value={1} tone="neutral" />
</StorageBarTrack>`}
      >
        <div
          className="flex flex-col gap-6"
          data-slot="gallery-storage-bar-examples"
        >
          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              Six categories
            </span>
            <StorageBarSpecimen categories={STORAGE_CATEGORIES} />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              Measuring
            </span>
            <StorageBar>
              <StorageBarTrack aria-label="Measuring storage…" aria-busy>
                <StorageBarSegment value={1} tone="neutral" />
              </StorageBarTrack>
            </StorageBar>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              Single segment
            </span>
            <StorageBarSpecimen categories={STORAGE_CATEGORIES.slice(1, 2)} />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-on-surface-variant text-xs font-medium">
              Zero-value segment (Backups = 0, not drawn)
            </span>
            <StorageBarSpecimen categories={STORAGE_WITH_EMPTY_CATEGORY} />
          </div>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="Card Variants (Basic, Raised, Outline)"
        description="Basic cards flip tone polarity cleanly between light (surface-container-lowest) and dark (surface-container)."
        defaultSurface="canvas"
        code={`<Card variant="basic" divider>
  <CardHeader>Profile Summary</CardHeader>
  <CardContent>...</CardContent>
  <CardFooter>
    <Button variant="flat">Apply</Button>
  </CardFooter>
</Card>`}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {(['basic', 'raised', 'outline'] as const).map((variant) => (
            <Card key={variant} variant={variant} divider>
              <CardHeader className="text-base font-semibold capitalize">
                {variant} Card
              </CardHeader>
              <CardContent className="text-on-surface-variant text-xs leading-5">
                Tonal card surface with optional semantic header/footer dividers
                via CardContext.
              </CardContent>
              <CardFooter>
                <Button variant="basic" className="h-8 text-xs">
                  Action
                </Button>
              </CardFooter>
            </Card>
          ))}
        </div>
      </SpecimenCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="Sparkline & Circle Meter"
          description="Smooth sliding-window D3 sparklines and SVG stroke-dashoffset ring meters."
          controls={
            <Button
              variant="stroked"
              className="h-8 gap-1.5 px-3 text-xs"
              onClick={pushSample}
            >
              <RefreshRounded className="size-4" />
              <span>Push Live Sample</span>
            </Button>
          }
          code={`<div className="relative h-34 overflow-hidden rounded-extra-large bg-surface-container-lowest dark:bg-surface-container p-5">
  <Sparkline data={series} className="pointer-events-none absolute inset-0 z-0" />
  <div className="relative z-10">...</div>
</div>`}
        >
          <div className="flex flex-col gap-4">
            <div className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large relative flex h-34 flex-col justify-between overflow-hidden p-5">
              <Sparkline
                data={series}
                className="pointer-events-none absolute inset-0 z-0"
              />

              <div className="text-on-surface relative z-10 flex items-center gap-2 text-sm leading-tight font-bold">
                <RefreshRounded aria-hidden className="size-5 shrink-0" />
                <span>Live Throughput</span>
              </div>
              <span className="text-on-surface relative z-10 text-3xl leading-none font-bold tabular-nums text-shadow-md">
                {series[series.length - 1]}%
              </span>
            </div>

            <div className="flex items-center gap-4">
              <div className="relative grid size-16 place-items-center">
                <CircleSVG className="text-surface-container-highest -rotate-90">
                  <Circle value={100} />
                </CircleSVG>
                <CircleSVG className="text-primary -rotate-90">
                  <Circle value={series[series.length - 1]} />
                </CircleSVG>
                <span className="text-on-surface font-mono text-xs font-semibold tabular-nums">
                  {series[series.length - 1]}%
                </span>
              </div>

              <div className="text-on-surface-variant text-xs leading-5">
                Latest sample rendered simultaneously in <code>Sparkline</code>{' '}
                and <code>Circle</code>.
              </div>
            </div>
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="HighlightText, TextMarquee & Kbd"
          description="Search match emphasis, automatic hover/overflow marquee scrolling, and monospace shortcut keys."
        >
          <div className="flex flex-col gap-4">
            <SearchField
              variant="basic"
              value={highlightQuery}
              onValueChange={setHighlightQuery}
              placeholder="Highlight substring..."
              clearLabel="Clear"
            />

            <div className="bg-surface-container-lowest dark:bg-surface-container rounded-large p-3 text-sm">
              <HighlightText searchText={highlightQuery}>
                Tokyo-01 · Premium IEPL Relay · tokyo.nyanpasu.local
              </HighlightText>
            </div>

            <div className="bg-surface-container-lowest dark:bg-surface-container rounded-large max-w-64 px-3 py-2 text-xs">
              <TextMarquee>
                Very long node label that smoothly scrolls inside tight
                containers: Singapore-Premium-BGP-04 · 28ms
              </TextMarquee>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-on-surface-variant">Shortcuts:</span>
              <Kbd>Ctrl</Kbd>
              <Kbd>K</Kbd>
              <span className="text-on-surface-variant">/</span>
              <Kbd>⌘</Kbd>
              <Kbd>⇧</Kbd>
              <Kbd>P</Kbd>
            </div>
          </div>
        </SpecimenCard>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="CodeBlock, InlineCode & CopyButton"
          description="Tonal monospace surfaces with built-in Shiki syntax highlighting using the custom Nyanpasu CSS variable theme, inline code chips, and animated clipboard copy feedback."
          slots={[
            'code-block',
            'code-block-header',
            'code-block-content',
            'inline-code',
            'copy-button',
          ]}
          code={`<CodeBlock>
  <CodeBlockHeader copyValue={yaml}>
    <span>config.yaml</span>
  </CodeBlockHeader>
  <CodeBlockContent language="yaml">{yaml}</CodeBlockContent>
</CodeBlock>`}
        >
          <div className="flex flex-col gap-4">
            <p className="text-on-surface-variant text-xs leading-5">
              Bind the REST controller on{' '}
              <InlineCode>127.0.0.1:9090</InlineCode> or copy the profile
              snippet directly.
            </p>

            <CodeBlock>
              <CodeBlockHeader copyValue={SAMPLE_YAML_SNIPPET}>
                <CodeRounded className="size-4 shrink-0" aria-hidden="true" />
                <span>config.yaml</span>
              </CodeBlockHeader>
              <CodeBlockContent language="yaml">
                {SAMPLE_YAML_SNIPPET}
              </CodeBlockContent>
            </CodeBlock>

            <div className="flex flex-wrap items-center gap-3">
              <CopyButton value="127.0.0.1:7890" />
              <CopyButton variant="stroked" value="127.0.0.1:7890">
                Copy Proxy Address
              </CopyButton>
            </div>
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="Skeleton Placeholders"
          description="Semantic surface-container-highest placeholders with motion-safe pulse across text, circular, rectangular, and rounded variants."
          slots={['skeleton']}
          code={`<div className="flex items-center gap-3">
  <Skeleton variant="circular" />
  <div className="flex-1 space-y-2">
    <Skeleton variant="text" className="w-1/2" />
    <Skeleton variant="text" className="w-3/4" />
  </div>
</div>`}
        >
          <div className="flex flex-col gap-4">
            <div className="bg-surface-container-lowest dark:bg-surface-container rounded-large flex items-center gap-3 p-4">
              <Skeleton variant="circular" className="size-12" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton variant="text" className="w-2/5" />
                <Skeleton variant="text" className="w-4/5" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-on-surface-variant text-[11px] font-medium">
                  rounded
                </span>
                <Skeleton variant="rounded" className="h-16" />
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="text-on-surface-variant text-[11px] font-medium">
                  rectangular
                </span>
                <Skeleton variant="rectangular" className="h-16" />
              </div>
            </div>
          </div>
        </SpecimenCard>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="EmptyState"
          description="Calm, centered fallback surface for empty lists and filtered views."
          code={`<EmptyState message="No matching rules" description="Adjust your filter or import a ruleset." />`}
        >
          <EmptyState
            message="No active proxy providers"
            description="Import a remote subscription or create a local profile to start routing traffic."
            className="min-h-40"
          />
        </SpecimenCard>

        <SpecimenCard
          title="LazyImage & AnimatedItem"
          description="Progressive image reveal with tonal skeleton placeholder and spring-mounted list items."
          controls={
            <Button
              variant="stroked"
              className="h-8 gap-1.5 px-3 text-xs"
              onClick={() => setAnimatedKey((k) => k + 1)}
            >
              <BoltRounded className="size-4" />
              <span>Replay AnimatedItem</span>
            </Button>
          }
        >
          <div className="flex flex-col gap-4">
            <LazyImage
              src={INLINE_SVG_PREVIEW}
              alt="Inline vector preview"
              className="rounded-large h-24 w-full object-cover"
            />

            <AnimatedItem key={animatedKey}>
              <div className="bg-secondary-container text-on-secondary-container rounded-large px-4 py-3 text-xs font-medium">
                AnimatedItem entrance (#{animatedKey + 1})
              </div>
            </AnimatedItem>
          </div>
        </SpecimenCard>
      </div>
    </div>
  )
}
