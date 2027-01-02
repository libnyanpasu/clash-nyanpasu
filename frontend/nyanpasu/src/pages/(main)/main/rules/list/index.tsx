import { memo, useCallback, useDeferredValue, useMemo } from 'react'
import {
  ScrollArea,
  useScrollAreaViewportElement,
} from '@nyanpasu/ui/scroll-area'
import { SearchField } from '@nyanpasu/ui/search-field'
import { BackButton, PageTitle } from '@/components/page-title'
import { usePageEntered } from '@/components/router/animated-outlet'
import { keepReturn } from '@/components/router/cross-navigation'
import { ReturnButton } from '@/components/router/return-button'
import {
  useCrossNavigate,
  useEntryFocus,
} from '@/components/router/use-cross-navigate'
import { m } from '@/paraglide/messages'
import { useIsMobile } from '@nyanpasu/hooks'
import {
  useClashProxies,
  useClashRules,
  useCurrentProfileUid,
  useProxyGroupIcons,
} from '@nyanpasu/query'
import { type Bytes, type ClashRule } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { createFileRoute } from '@tanstack/react-router'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ClashReadAlert } from '../../_modules/clash-read-alert'
import {
  DataPage,
  DataPageSurface,
  DataPageToolbar,
  useDataPageBottomInset,
} from '../../_modules/data-page'
import {
  FilterDrawerButton,
  useFilterDrawer,
} from '../../_modules/filter-drawer'
import { useFocusHighlight } from '../../_modules/focus-highlight'
import NoMatchState from '../../_modules/no-match-state'
import { ruleLabel } from '../../_modules/traffic-filters'
import { useScrollMargin } from '../../_modules/use-scroll-margin'
import { useSearchTerm } from '../../_modules/use-search-term'
import { Route as ParentRoute } from '../route'
import { rankByValue } from './_modules/rank-by-value'
import { RuleCard } from './_modules/rule-card'
import {
  RULE_ROW_HEIGHT,
  RuleRow,
  RulesHeader,
  type RuleSort,
} from './_modules/rule-row'
import RulesFilterDrawer from './_modules/rules-filter-drawer'
import { useRuleStats, type RuleLiveStats } from './_modules/use-rule-stats'

export const Route = createFileRoute('/(main)/main/rules/list/')({
  component: RouteComponent,
  staticData: {
    crumb: {
      title: ({ search }) =>
        typeof search.proxy === 'string'
          ? search.proxy
          : m.rules_list_all_proxies(),
    },
  },
})

const EMPTY_RULES: ClashRule[] = []

// A card's height before it is measured, and the space between two cards.
const RULE_CARD_HEIGHT_ESTIMATE = 120
const RULE_CARD_GAP = 8

type RuleEntry = {
  /** 1-based position in the rule list. */
  index: number
  rule: ClashRule
  label: string
  /**
   * Only the first of the rules sharing a type and payload can match, so the
   * stats keyed by them are its alone.
   */
  first: boolean
}

const liveValue: Record<
  'connections' | 'speed',
  (live: RuleLiveStats) => number
> = {
  connections: (live) => live.connections,
  speed: (live) => live.downloadSpeed + live.uploadSpeed,
}

const totalValue = (total: Bytes) => total.download + total.upload

// Only the first of a label's rules has its stats and jumps, so a focus on
// the label is that rule's.
const focusKey = (entry: RuleEntry) => (entry.first ? entry.label : undefined)

// Memoized so a keystroke's urgent render skips the list; it re-renders with
// the deferred search term, or on its own stream and prop updates.
const Viewer = memo(function Viewer({
  search,
  onClearSearch,
  sort,
}: {
  search: string
  onClearSearch: () => void
  sort: RuleSort
}) {
  const query = useClashRules()
  const { data } = query

  const rules = data?.rules ?? EMPTY_RULES

  const { proxy } = ParentRoute.useSearch()

  const viewportElement = useScrollAreaViewportElement()

  const {
    proxies: { data: proxies },
  } = useClashProxies()

  const iconsByGroup = useProxyGroupIcons()

  const groupIcons = useMemo(
    () =>
      new Map(
        proxies?.groups.map((group) => [
          group.name,
          group.iconConfigured ? iconsByGroup[group.name] : undefined,
        ]),
      ),
    [proxies, iconsByGroup],
  )

  // Every rule is queried, whatever the filter, so sorting sees them all.
  const { live, totals } = useRuleStats(rules)

  const entries = useMemo(() => {
    const seen = new Set<string>()

    const all = rules.map<RuleEntry>((rule, index) => {
      const label = ruleLabel(rule.type, rule.payload)
      const first = !seen.has(label)

      seen.add(label)

      return { index: index + 1, rule, label, first }
    })

    const proxyFiltered = proxy
      ? all.filter(({ rule }) => rule.proxy === proxy)
      : all

    if (!search.trim()) {
      return proxyFiltered
    }

    const searchLower = search.toLowerCase()

    return proxyFiltered.filter(({ rule }) => {
      return (
        rule.type?.toLowerCase().includes(searchLower) ||
        rule.payload?.toLowerCase().includes(searchLower) ||
        rule.proxy?.toLowerCase().includes(searchLower)
      )
    })
  }, [rules, proxy, search])

  // Live stats change with every sample and totals with every poll, so each
  // sort depends only on the stats it ranks by.
  const byLive = useMemo(() => {
    if (sort !== 'connections' && sort !== 'speed') {
      return undefined
    }

    const value = liveValue[sort]

    // Most rules have no live stats, so only the few that do are sorted.
    return rankByValue(entries, (entry) => {
      const stats = entry.first ? live.get(entry.label) : undefined
      return stats ? value(stats) : 0
    })
  }, [entries, live, sort])

  const byTotal = useMemo(() => {
    if (sort !== 'total') {
      return undefined
    }

    return rankByValue(entries, (entry) => {
      const total = entry.first ? totals?.get(entry.label) : undefined
      return total ? totalValue(total) : 0
    })
  }, [entries, totals, sort])

  const items = byLive ?? byTotal ?? entries

  const isCompact = useIsMobile()

  const bottomInset = useDataPageBottomInset()

  // On a narrow window the page title scrolls above the cards.
  const { ref: container, scrollMargin } = useScrollMargin(viewportElement)

  const rowVirtualizer = useVirtualizer({
    count: items.length,
    scrollMargin,
    // Cards differ in height, so they are measured; rows have a fixed one.
    gap: isCompact ? RULE_CARD_GAP : 0,
    paddingEnd: bottomInset,
    scrollPaddingEnd: bottomInset,
    getScrollElement: () => viewportElement,
    estimateSize: () =>
      isCompact ? RULE_CARD_HEIGHT_ESTIMATE : RULE_ROW_HEIGHT,
    getItemKey: (index) => items[index].index,
    overscan: 10,
  })

  const crossNavigate = useCrossNavigate()

  const profile = useCurrentProfileUid()

  const handleViewConnections = useCallback(
    (label: string) =>
      crossNavigate({
        from: 'rules',
        originFocus: label,
        to: {
          to: '/main/connections/list',
          search: { scope: 'active', filters: [{ d: 'rule', v: label }] },
        },
      }),
    [crossNavigate],
  )

  // The same profile filter as the rule totals, so the page's total is the
  // cell's.
  const handleViewUsage = useCallback(
    (label: string) =>
      crossNavigate({
        from: 'rules',
        originFocus: label,
        to: {
          to: '/main/topology/overview',
          search: {
            range: 'all',
            scope: 'all',
            filters: [
              { d: 'profile', v: profile ?? '' },
              { d: 'rule', v: label },
            ],
          },
        },
      }),
    [crossNavigate, profile],
  )

  const focus = useEntryFocus()

  const focusedLabel = useFocusHighlight(focus, items, focusKey, rowVirtualizer)

  if (query.isError) {
    return (
      <div className="p-3">
        <ClashReadAlert
          message={m.rules_load_failed()}
          retry={query.refetch}
          pending={query.isFetching}
        />
      </div>
    )
  }

  // Nothing to say until the rules arrive.
  if (data && items.length === 0) {
    const noMatch = rules.length > 0

    return (
      <NoMatchState
        className="py-16"
        data-slot="rules-empty"
        message={noMatch ? m.rules_no_match() : m.rules_empty_message()}
        search={noMatch ? search : undefined}
        onClearSearch={onClearSearch}
      />
    )
  }

  return (
    <div
      ref={container}
      className={cn('relative', isCompact ? 'mx-3' : 'w-full')}
      data-slot="rules-virtual-container"
      style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
    >
      {rowVirtualizer.getVirtualItems().map((virtualRow) => {
        const item = items[virtualRow.index]

        const itemProps = {
          index: item.index,
          rule: item.rule,
          label: item.label,
          live: item.first ? live.get(item.label) : undefined,
          total: item.first ? totals?.get(item.label) : undefined,
          icon: groupIcons.get(item.rule.proxy),
          search,
          focused: item.first && item.label === focusedLabel,
          onViewConnections: item.first ? handleViewConnections : undefined,
          onViewUsage: item.first ? handleViewUsage : undefined,
        }

        return (
          <div
            key={virtualRow.key}
            ref={isCompact ? rowVirtualizer.measureElement : undefined}
            data-index={virtualRow.index}
            className="absolute inset-x-0 top-0 select-text"
            style={{
              transform: `translateY(${virtualRow.start - scrollMargin}px)`,
            }}
          >
            {isCompact ? (
              <RuleCard {...itemProps} />
            ) : (
              <RuleRow {...itemProps} />
            )}
          </div>
        )
      })}
    </div>
  )
})

function RouteComponent() {
  const { proxy, q, sort = 'index' } = ParentRoute.useSearch()

  const navigate = ParentRoute.useNavigate()

  const writeQuery = useCallback(
    (next: string | undefined) =>
      navigate({
        search: (previous) => ({ ...previous, q: next }),
        replace: true,
        state: keepReturn,
      }),
    [navigate],
  )

  const [search, setSearch] = useSearchTerm(q, writeQuery)

  const clearSearch = useCallback(() => setSearch(''), [setSearch])

  // Filtering and highlighting every rule is heavy; typing stays responsive
  // while the list catches up with the latest term.
  const deferredSearch = useDeferredValue(search)

  const handleSortChange = (next: RuleSort) =>
    navigate({
      search: (previous) => ({
        ...previous,
        sort: next === 'index' ? undefined : next,
      }),
      replace: true,
      state: keepReturn,
    })

  // Building the rule list and mounting its rows is the bulk of opening the
  // page. Wait for any active page slide to complete (`usePageEntered`) so the
  // transition runs off the main thread, then mount the virtualized rows.
  const pageEntered = usePageEntered()
  const showRules = useDeferredValue(pageEntered, false)

  const isCompact = useIsMobile()

  const filterDrawer = useFilterDrawer(isCompact)

  const title = proxy ?? m.rules_list_all_proxies()

  return (
    <DataPage
      title={title}
      toolbar={
        <DataPageToolbar data-slot="rules-search">
          {/* A narrow window has them in the page title. The hub is the
              parent path; its search would be read as a legacy list URL, so
              the way back drops the list's filters. */}
          {!isCompact && (
            <>
              <BackButton variant="glass" search={{}} />

              <ReturnButton />
            </>
          )}

          <SearchField
            variant="glass"
            className="min-w-0 flex-1 basis-48"
            data-slot="rules-search-input-field"
            placeholder={m.rules_search_placeholder()}
            clearLabel={m.common_clear()}
            value={search}
            onValueChange={setSearch}
          />
        </DataPageToolbar>
      }
    >
      <DataPageSurface className="@container overflow-hidden">
        {isCompact ? (
          <ScrollArea className="min-h-0 flex-1" type="hover">
            <PageTitle
              title={title}
              backSearch={{}}
              start={<ReturnButton variant="raised" />}
              actions={
                <FilterDrawerButton
                  slot="rules-filter"
                  label={
                    proxy
                      ? m.common_filter_and_sort_outbound({ outbound: proxy })
                      : m.common_filter_and_sort()
                  }
                  marked={Boolean(proxy)}
                  {...filterDrawer.buttonProps}
                />
              }
            />

            {showRules && (
              <Viewer
                search={deferredSearch}
                onClearSearch={clearSearch}
                sort={sort}
              />
            )}
          </ScrollArea>
        ) : (
          <ScrollArea className="min-h-0 flex-1" scrollbars="horizontal">
            <div className="flex h-full min-h-0 min-w-[35rem] flex-1 flex-col">
              <RulesHeader sort={sort} onSortChange={handleSortChange} />

              <ScrollArea className="min-h-0 flex-1" type="hover">
                {showRules && (
                  <Viewer
                    search={deferredSearch}
                    onClearSearch={clearSearch}
                    sort={sort}
                  />
                )}
              </ScrollArea>
            </div>
          </ScrollArea>
        )}
      </DataPageSurface>

      {isCompact && (
        <RulesFilterDrawer
          outbound={proxy}
          onOutboundChange={(next) =>
            navigate({
              to: '/main/rules/list',
              search: (previous) => ({ ...previous, proxy: next }),
              state: keepReturn,
            })
          }
          sort={sort}
          onSortChange={handleSortChange}
          {...filterDrawer.drawerProps}
        />
      )}
    </DataPage>
  )
}
