import ArrowUpwardRounded from '~icons/material-symbols/arrow-upward-rounded'
import CloseRounded from '~icons/material-symbols/close-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import { cva } from 'class-variance-authority'
import { useState, type ReactNode } from 'react'
import {
  Button,
  Drawer,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
  EmptyState,
  FilterChip,
  Item,
  ItemAction,
  ItemContent,
  ItemGroup,
  ItemTitle,
  ItemValue,
  RadioGroup,
  RadioGroupItem,
  SearchField,
  SegmentedButton,
  SegmentedButtonItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import {
  cardSurfaceVariants,
  ListDetail,
  PaneHeader,
  PaneScroll,
} from './parts'
import { CONNECTIONS } from './sample-data'
import { useSpecimen } from './specimen-context'

const drawerHeadingVariants = cva('text-primary text-sm font-medium')

const ALL_OUTBOUNDS = 'all'
const OUTBOUNDS = [...new Set(CONNECTIONS.map((item) => item.outbound))]

const TABS = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'closed', label: 'Closed' },
] as const

const SORTS = [
  { id: 'host', label: 'Host' },
  { id: 'process', label: 'Process' },
] as const

type Sort = { id: (typeof SORTS)[number]['id']; descending: boolean }

/** Below the desktop layout, one bottom drawer holds the filters and sort. */
function FilterDrawer({
  status,
  outbound,
  onOutboundChange,
  sort,
  onSortChange,
}: {
  status: ReactNode
  outbound: string
  onOutboundChange: (outbound: string) => void
  sort: Sort
  onSortChange: (sort: Sort) => void
}) {
  const choices = [
    { value: ALL_OUTBOUNDS, label: 'All outbounds' },
    ...OUTBOUNDS.map((name) => ({ value: name, label: name })),
  ]

  const [open, setOpen] = useState(false)

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <Button
        icon
        aria-haspopup="dialog"
        aria-label={
          outbound === ALL_OUTBOUNDS
            ? 'Filter and sort'
            : `Filter and sort, outbound ${outbound}`
        }
        className="text-on-surface relative shrink-0"
        onClick={() => setOpen(true)}
      >
        <TuneRounded className="size-5" />

        {outbound !== ALL_OUTBOUNDS && (
          <span
            aria-hidden
            className="bg-primary absolute top-2 right-2 size-2 rounded-full"
          />
        )}
      </Button>

      <DrawerContent
        aria-describedby={undefined}
        className="max-h-[85dvh] max-w-[480px] pb-[env(safe-area-inset-bottom)]"
      >
        <DrawerHandle />

        <DrawerTitle className="shrink-0 px-4 pt-1 pb-3 text-lg font-semibold">
          Filter and sort
        </DrawerTitle>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6">
          <section className="flex flex-col gap-2">
            <h4 className={drawerHeadingVariants()}>Status</h4>

            {status}
          </section>

          <section className="flex flex-col gap-2">
            <h4 className={drawerHeadingVariants()}>Outbound</h4>

            <RadioGroup
              aria-label="Outbound"
              value={outbound}
              onValueChange={onOutboundChange}
              className="gap-0"
            >
              <ItemGroup>
                {choices.map((choice) => (
                  <Item key={choice.value} asChild className="min-h-12 py-2">
                    <label>
                      <RadioGroupItem value={choice.value} />

                      <ItemContent>
                        <ItemTitle className="break-all">
                          {choice.label}
                        </ItemTitle>
                      </ItemContent>
                    </label>
                  </Item>
                ))}
              </ItemGroup>
            </RadioGroup>
          </section>

          <section className="flex flex-col gap-2">
            <h4 className={drawerHeadingVariants()}>Sort</h4>

            <div className="flex flex-wrap gap-2">
              {SORTS.map((item) => (
                <FilterChip
                  key={item.id}
                  pressed={sort.id === item.id}
                  onPressedChange={() =>
                    onSortChange({
                      id: item.id,
                      descending: sort.id === item.id && !sort.descending,
                    })
                  }
                >
                  {item.label}{' '}
                  {sort.id === item.id && (
                    <>
                      <ArrowUpwardRounded
                        aria-hidden
                        className={cn(
                          'size-4',
                          sort.descending && 'rotate-180',
                        )}
                      />

                      <span className="sr-only">
                        {sort.descending ? 'descending' : 'ascending'}
                      </span>
                    </>
                  )}
                </FilterChip>
              ))}
            </div>
          </section>
        </div>
      </DrawerContent>
    </Drawer>
  )
}

function ConnectionList() {
  const { tier, lists, openDetail } = useSpecimen()
  const [tab, setTab] = useState('active')
  const [outbound, setOutbound] = useState(ALL_OUTBOUNDS)
  const [searching, setSearching] = useState(false)
  const [sort, setSort] = useState<Sort>({ id: 'host', descending: false })
  const [query, setQuery] = useState('')

  const compact = tier === 'compact'
  const expanded = tier === 'expanded'

  const connections = CONNECTIONS.filter(
    (item) =>
      (tab === 'all' || Boolean(item.closed) === (tab === 'closed')) &&
      (outbound === ALL_OUTBOUNDS || item.outbound === outbound) &&
      item.host.includes(query.trim().toLowerCase()),
  ).toSorted(
    (a, b) => a[sort.id].localeCompare(b[sort.id]) * (sort.descending ? -1 : 1),
  )

  const tabs = (
    <SegmentedButton
      variant="tabs"
      aria-label="Connection state"
      className="w-auto"
      value={tab}
      onValueChange={(next) => next && setTab(next)}
    >
      {TABS.map((item) => (
        <SegmentedButtonItem
          key={item.id}
          value={item.id}
          className="flex-none"
        >
          {item.label}
        </SegmentedButtonItem>
      ))}
    </SegmentedButton>
  )

  const searchField = (
    <SearchField
      autoFocus={searching}
      className="min-w-0 flex-1"
      value={query}
      onValueChange={setQuery}
      placeholder="Search host"
      aria-label="Search host"
      clearLabel="Clear search"
    />
  )

  return (
    <>
      <PaneHeader
        title="Connections"
        subtitle={
          expanded
            ? undefined
            : `${TABS.find((item) => item.id === tab)!.label} ${connections.length}`
        }
      >
        {expanded ? (
          <Select variant="chip" value={outbound} onValueChange={setOutbound}>
            <SelectTrigger aria-label="Outbound" className="w-auto flex-none">
              <SelectValue />
            </SelectTrigger>

            <SelectContent>
              <SelectItem value={ALL_OUTBOUNDS}>All outbounds</SelectItem>
              {OUTBOUNDS.map((name) => (
                <SelectItem key={name} value={name}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <FilterDrawer
            status={tabs}
            outbound={outbound}
            onOutboundChange={setOutbound}
            sort={sort}
            onSortChange={setSort}
          />
        )}
      </PaneHeader>

      {expanded ? (
        <div className="flex shrink-0 flex-col gap-2 pr-1 pb-2 pl-3">
          <div className="flex items-center justify-between gap-1">
            {tabs}

            <Button
              icon
              aria-label="Search connections"
              aria-pressed={searching}
              className="text-on-surface"
              onClick={() => {
                setSearching(!searching)
                setQuery('')
              }}
            >
              <SearchRounded className="size-5" />
            </Button>
          </div>

          {searching && searchField}
        </div>
      ) : (
        <div
          className={cn(
            'flex shrink-0 items-center gap-2 pb-2 pl-3',
            compact ? 'pr-3' : 'pr-1',
          )}
        >
          {searchField}

          <Button icon aria-label="Close all connections">
            <CloseRounded className="size-5" />
          </Button>
        </div>
      )}

      <PaneScroll className={compact ? 'px-3' : 'pr-1 pl-3'}>
        <ItemGroup>
          {connections.map((item) => {
            const active = !compact && lists.connections.selected === item.id

            return (
              <ItemAction
                key={item.id}
                data-item-id={item.id}
                selected={active}
                showChevron={false}
                className={cn(
                  'gap-3 px-4 py-3',
                  active && 'rounded-extra-large!',
                )}
                title={<span className="block truncate">{item.host}</span>}
                description={
                  <span className="block text-xs leading-4">
                    <span className="block truncate">
                      {item.outbound === item.node
                        ? item.node
                        : `${item.outbound} → ${item.node}`}
                    </span>
                    <span className="block">{item.process}</span>
                  </span>
                }
                trailing={
                  <span className="text-right text-xs leading-4.5 tabular-nums">
                    <span className="text-on-surface block font-semibold">
                      ↓ {item.rate}
                    </span>
                    <span className="block">{item.total}</span>
                  </span>
                }
                onClick={(event) => openDetail('connections', item.id, event)}
              />
            )
          })}
        </ItemGroup>

        {connections.length === 0 && (
          <EmptyState className="py-16" message="No connections" />
        )}
      </PaneScroll>
    </>
  )
}

function Rows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <ItemGroup>
      {rows.map(([label, value]) => (
        <Item key={label} className="min-h-12 py-2.5">
          <ItemContent className="flex-none">
            <ItemTitle className="text-on-surface-variant text-sm font-normal">
              {label}
            </ItemTitle>
          </ItemContent>

          <ItemValue className="text-on-surface max-w-none flex-1 text-right font-medium whitespace-normal">
            {value}
          </ItemValue>
        </Item>
      ))}
    </ItemGroup>
  )
}

function ConnectionDetail() {
  const { tier, lists } = useSpecimen()

  const item = CONNECTIONS.find(
    (entry) => entry.id === lists.connections.selected,
  )!

  const metrics = [
    { label: 'Current rate', down: item.rate, up: '36 KB/s' },
    { label: 'Total traffic', down: item.total, up: '1.9 MB' },
  ]

  return (
    <>
      <PaneHeader
        title={item.host}
        subtitle={`${item.process} · 3 minutes ago`}
        backTo="connections"
      >
        <Button variant="tonal" className="shrink-0 gap-1.5 px-4">
          <CloseRounded className="size-4.5" />
          Close
        </Button>
      </PaneHeader>

      <PaneScroll className={tier === 'compact' ? 'px-3' : 'pr-4 pl-1'}>
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            {metrics.map((metric) => (
              <div
                key={metric.label}
                className={cn(
                  'rounded-large-increased min-w-0 flex-1 px-3 py-3.5',
                  cardSurfaceVariants(),
                )}
              >
                <div className="text-on-surface-variant text-xs">
                  {metric.label}
                </div>
                <div className="mt-1 text-lg leading-6 font-bold whitespace-nowrap tabular-nums">
                  ↓ {metric.down}
                </div>
                <div className="text-on-surface-variant text-sm tabular-nums">
                  ↑ {metric.up}
                </div>
              </div>
            ))}
          </div>

          <section>
            <h4 className="text-primary px-4 py-2 text-sm font-medium">
              Proxy chain
            </h4>
            <Rows
              rows={[
                ['Outbound', `${item.outbound} → ${item.node}`],
                ['Rule', 'DomainSuffix'],
                ['Payload', item.host],
              ]}
            />
          </section>

          <section>
            <h4 className="text-primary px-4 py-2 text-sm font-medium">
              Metadata
            </h4>
            <Rows
              rows={[
                ['Network', 'tcp'],
                ['Type', 'HTTPS'],
                ['Source IP', '127.0.0.1'],
                ['Source port', '53124'],
                ['Destination IP', '192.0.2.44'],
                ['Destination port', '443'],
                ['Process', item.process],
              ]}
            />
          </section>
        </div>
      </PaneScroll>
    </>
  )
}

export function ConnectionsScreen() {
  const { tier, presetId } = useSpecimen()

  // The unfolded foldable splits on its hinge, leaving a 24px gap over it.
  const onHinge = presetId === 'foldable'

  return (
    <ListDetail
      screen="connections"
      className={cn(onHinge && 'gap-6')}
      listClassName={cn(
        onHinge
          ? 'w-[calc(50%-12px)]'
          : tier === 'medium'
            ? 'w-[clamp(312px,48%,414px)]'
            : 'w-[26rem]',
      )}
      list={<ConnectionList />}
      detail={<ConnectionDetail />}
    />
  )
}
