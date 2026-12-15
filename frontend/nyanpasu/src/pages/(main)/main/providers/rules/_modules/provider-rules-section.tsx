import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { cva } from 'class-variance-authority'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { Card } from '@nyanpasu/ui/card'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import HighlightText from '@nyanpasu/ui/highlight-text'
import { CircularProgress } from '@nyanpasu/ui/progress'
import {
  ScrollArea,
  useScrollAreaViewportElement,
} from '@nyanpasu/ui/scroll-area'
import { SearchField } from '@nyanpasu/ui/search-field'
import { RequireCapability } from '@/components/auth/capabilities'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { m } from '@/paraglide/messages'
import { writeClipboardText } from '@/utils/clipboard'
import { useClashRuleProviderContent } from '@nyanpasu/query'
import { RpcFailure } from '@nyanpasu/rpc'
import {
  type RuleProviderContentPage,
  type RuleProviderRuleEntry,
} from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useDebounce } from '@uidotdev/usehooks'
import { useScrollMargin } from '../../../_modules/use-scroll-margin'

const ESTIMATED_ROW_HEIGHT = 48
const INITIAL_VIEWPORT_HEIGHT = 480
const PREFETCH_THRESHOLD = 8
const SEARCH_DEBOUNCE_MS = 200

const ruleRowVariants = cva([
  'group/rule-row absolute inset-x-3 top-0',
  'rounded-large flex min-h-12 items-center gap-3 py-1 pr-1.5 pl-2',
  'hover:bg-on-surface/8 transition-colors duration-100 motion-reduce:transition-none',
])

const copyButtonVariants = cva([
  'size-8 shrink-0 rounded-full p-0',
  'pointer-coarse:size-11 pointer-coarse:opacity-100',
  'opacity-0 transition-opacity duration-150 motion-reduce:transition-none',
  'group-hover/rule-row:opacity-100 focus-visible:opacity-100 data-[copied=true]:opacity-100',
])

const stateContainerVariants = cva('flex items-center justify-center p-6', {
  variants: {
    layout: {
      pane: 'min-h-0 flex-1',
      inline: 'min-h-48',
    },
  },
  defaultVariants: {
    layout: 'pane',
  },
})

function formatRuleForCopy(entry: RuleProviderRuleEntry) {
  return [entry.ruleType, entry.payload, ...(entry.params ?? [])]
    .filter(Boolean)
    .join(',')
}

interface ProviderRulesContextValue {
  restricted: boolean
  search: string
  effectiveSearch: string
  onSearchChange: (search: string) => void
  firstPage: RuleProviderContentPage | undefined
  entries: RuleProviderRuleEntry[]
  error: unknown
  isError: boolean
  isPending: boolean
  isForbidden: boolean
  isFiltering: boolean
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onLoadMore: () => void
  onUpdateProvider?: () => void
  isUpdatingProvider: boolean
}

const ProviderRulesContext = createContext<ProviderRulesContextValue | null>(
  null,
)

function useProviderRules() {
  const context = useContext(ProviderRulesContext)

  if (!context) {
    throw new Error('useProviderRules must be used within ProviderRules')
  }

  return context
}

export interface ProviderRulesProps extends PropsWithChildren {
  provider: string
  pageSize?: number
  onUpdateProvider?: () => void
  isUpdatingProvider?: boolean
}

function ProviderRulesQuery({
  provider,
  pageSize,
  onUpdateProvider,
  isUpdatingProvider = false,
  children,
}: ProviderRulesProps) {
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebounce(search, SEARCH_DEBOUNCE_MS)
  const effectiveSearch = search === '' ? '' : debouncedSearch.trim()

  const {
    data,
    error,
    isError,
    isPending,
    isPlaceholderData,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useClashRuleProviderContent(provider, {
    search: effectiveSearch,
    limit: pageSize,
  })

  const firstPage = data?.pages[0]
  const entries = useMemo(
    () => data?.pages.flatMap((page) => page.entries) ?? [],
    [data],
  )

  const isForbidden =
    isError &&
    error instanceof RpcFailure &&
    error.envelope.kind === 'forbidden'

  const isFiltering =
    isPlaceholderData ||
    (search.trim() !== effectiveSearch && firstPage?.status === 'ready')

  const handleLoadMore = useCallback(() => {
    fetchNextPage()
  }, [fetchNextPage])

  const value = useMemo<ProviderRulesContextValue>(
    () => ({
      restricted: false,
      search,
      effectiveSearch,
      onSearchChange: setSearch,
      firstPage,
      entries,
      error,
      isError,
      isPending,
      isForbidden,
      isFiltering,
      hasNextPage: Boolean(hasNextPage),
      isFetchingNextPage,
      onLoadMore: handleLoadMore,
      onUpdateProvider,
      isUpdatingProvider,
    }),
    [
      search,
      effectiveSearch,
      firstPage,
      entries,
      error,
      isError,
      isPending,
      isForbidden,
      isFiltering,
      hasNextPage,
      isFetchingNextPage,
      handleLoadMore,
      onUpdateProvider,
      isUpdatingProvider,
    ],
  )

  return (
    <ProviderRulesContext.Provider value={value}>
      {children}
    </ProviderRulesContext.Provider>
  )
}

const restrictedValue: ProviderRulesContextValue = {
  restricted: true,
  search: '',
  effectiveSearch: '',
  onSearchChange: () => {},
  firstPage: undefined,
  entries: [],
  error: null,
  isError: false,
  isPending: false,
  isForbidden: true,
  isFiltering: false,
  hasNextPage: false,
  isFetchingNextPage: false,
  onLoadMore: () => {},
  isUpdatingProvider: false,
}

/**
 * Owns the search term and the rule-set contents query of one provider so the
 * search field and the list can sit in different regions of the page.
 */
export const ProviderRules = ({ children, ...props }: ProviderRulesProps) => (
  <RequireCapability
    command="clash_api_get_rule_provider_content"
    fallback={
      <ProviderRulesContext.Provider value={restrictedValue}>
        {children}
      </ProviderRulesContext.Provider>
    }
  >
    <ProviderRulesQuery key={props.provider} {...props}>
      {children}
    </ProviderRulesQuery>
  </RequireCapability>
)

export const ProviderRulesSearch = ({
  className,
  fieldClassName = 'flex-1',
}: {
  className?: string
  /** Sizes the field itself, so the count beside it never takes its width. */
  fieldClassName?: string
}) => {
  const {
    restricted,
    search,
    effectiveSearch,
    onSearchChange,
    firstPage,
    isForbidden,
    isFiltering,
  } = useProviderRules()

  const isReady = firstPage?.status === 'ready'

  const visible =
    !restricted &&
    !isForbidden &&
    ((isReady && firstPage.totalRules > 0) || search.length > 0)

  if (!visible) {
    return null
  }

  return (
    <div
      data-slot="providers-rules-search"
      className={cn('flex min-w-0 items-center gap-3', className)}
    >
      {isReady && effectiveSearch && (
        <span
          data-slot="providers-rules-count"
          aria-live="polite"
          className="text-on-surface-variant flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap tabular-nums"
        >
          {m.providers_rules_contents_filtered_count({
            matched: firstPage.matchedRules,
            total: firstPage.totalRules,
          })}

          {isFiltering && (
            <CircularProgress className="size-3.5" indeterminate aria-hidden />
          )}
        </span>
      )}

      <SearchField
        className={cn('min-w-0', fieldClassName)}
        placeholder={m.providers_rules_contents_search_placeholder()}
        clearLabel={m.common_clear()}
        value={search}
        onValueChange={onSearchChange}
      />
    </div>
  )
}

function VirtualizedRuleEntries() {
  const {
    entries,
    firstPage,
    effectiveSearch: search,
    isFiltering,
    hasNextPage,
    isFetchingNextPage,
    onLoadMore,
  } = useProviderRules()

  const viewportElement = useScrollAreaViewportElement()
  const { ref: listRef, scrollMargin } = useScrollMargin(viewportElement)

  // Rule-type chips share one column, which only exists for classical sets.
  const hasRuleTypes = entries.some((entry) => entry.ruleType)

  const virtualizer = useVirtualizer({
    count: entries.length,
    scrollMargin,
    getScrollElement: () => viewportElement,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    getItemKey: (index) => entries[index].index,
    initialRect: { width: 640, height: INITIAL_VIEWPORT_HEIGHT },
    overscan: 6,
  })

  const virtualItems = virtualizer.getVirtualItems()
  const lastVirtualIndex = virtualItems[virtualItems.length - 1]?.index ?? -1

  useEffect(() => {
    if (
      lastVirtualIndex >= entries.length - PREFETCH_THRESHOLD &&
      hasNextPage &&
      !isFetchingNextPage
    ) {
      onLoadMore()
    }
  }, [
    entries.length,
    hasNextPage,
    isFetchingNextPage,
    lastVirtualIndex,
    onLoadMore,
  ])

  const prevSearchRef = useRef(search)

  useEffect(() => {
    if (prevSearchRef.current === search) {
      return
    }

    prevSearchRef.current = search

    if (!viewportElement) {
      return
    }

    if (scrollMargin > 0) {
      if (viewportElement.scrollTop > scrollMargin) {
        viewportElement.scrollTo({ top: scrollMargin })
      }
    } else {
      viewportElement.scrollTo({ top: 0 })
    }
  }, [search, scrollMargin, viewportElement])

  return (
    <>
      <div
        ref={listRef}
        role="list"
        data-slot="providers-rules-list"
        className={cn(
          'relative w-full',
          'transition-opacity duration-150 motion-reduce:transition-none',
          isFiltering && 'opacity-60',
        )}
        style={{ height: `${virtualizer.getTotalSize()}px` }}
      >
        {virtualItems.map((virtualRow) => {
          const entry = entries[virtualRow.index]
          const copyText = formatRuleForCopy(entry)

          return (
            <div
              key={virtualRow.key}
              ref={virtualizer.measureElement}
              role="listitem"
              aria-posinset={entry.index}
              aria-setsize={firstPage?.matchedRules}
              data-index={virtualRow.index}
              data-slot="providers-rule-entry"
              className={ruleRowVariants()}
              style={{
                transform: `translateY(${virtualRow.start - scrollMargin}px)`,
              }}
            >
              <span
                data-slot="providers-rule-index"
                className="text-on-surface-variant min-w-10 shrink-0 text-right font-mono text-xs tabular-nums select-none"
              >
                #{entry.index}
              </span>

              {hasRuleTypes && (
                <span className="w-32 shrink-0 max-md:w-auto">
                  {entry.ruleType && (
                    <Badge
                      variant="secondary"
                      size="sm"
                      shape="rounded"
                      className="font-mono"
                    >
                      <HighlightText searchText={search}>
                        {entry.ruleType}
                      </HighlightText>
                    </Badge>
                  )}
                </span>
              )}

              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-on-surface min-w-0 font-mono text-sm leading-5 break-all select-text">
                  <HighlightText searchText={search}>
                    {entry.payload}
                  </HighlightText>
                </span>

                {entry.params?.map((param, paramIndex) => (
                  <Badge
                    key={`${param}-${paramIndex}`}
                    variant="outline"
                    size="sm"
                    shape="rounded"
                    className="font-mono"
                  >
                    <HighlightText searchText={search}>{param}</HighlightText>
                  </Badge>
                ))}

                {entry.truncated && (
                  <Badge variant="tertiary" size="sm" shape="rounded">
                    {m.providers_rules_contents_truncated()}
                  </Badge>
                )}
              </div>

              <CopyButton
                variant="basic"
                className={copyButtonVariants()}
                copyLabel={`${m.common_copy()} ${copyText}`}
                copiedLabel={m.providers_rules_contents_copied()}
                onCopy={async () => {
                  await writeClipboardText(copyText)
                }}
              />
            </div>
          )
        })}
      </div>

      {isFetchingNextPage && (
        <div
          data-slot="providers-rules-loading-more"
          className="text-on-surface-variant flex items-center justify-center gap-2 py-3 text-xs"
        >
          <CircularProgress className="size-4" indeterminate />
          <span>{m.providers_rules_contents_loading_more()}</span>
        </div>
      )}
    </>
  )
}

function ProviderRulesBody({ layout }: { layout: 'pane' | 'inline' }) {
  const {
    restricted,
    firstPage,
    error,
    isError,
    isPending,
    isForbidden,
    onSearchChange,
    onUpdateProvider,
    isUpdatingProvider,
  } = useProviderRules()

  const stateClassName = stateContainerVariants({ layout })

  if (restricted || isForbidden) {
    return (
      <div className={stateClassName}>
        <RestrictedContent />
      </div>
    )
  }

  if (isPending) {
    return (
      <div data-slot="providers-rules-loading" className={stateClassName}>
        <CircularProgress className="size-6" indeterminate />
      </div>
    )
  }

  if (isError || !firstPage) {
    return (
      <div className={stateClassName}>
        <EmptyState
          tone="normal"
          data-slot="providers-rules-error"
          message={m.providers_rules_contents_unavailable()}
          description={error instanceof Error ? error.message : undefined}
        />
      </div>
    )
  }

  switch (firstPage.status) {
    case 'unsupported_format':
      return (
        <div className={stateClassName}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-unsupported"
            message={m.providers_rules_contents_unsupported_format({
              format: firstPage.format || 'unknown',
            })}
          />
        </div>
      )

    case 'missing_file':
      return (
        <div className={stateClassName}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-missing-file"
            message={m.providers_rules_contents_missing_file()}
            description={m.providers_rules_contents_missing_file_description()}
          >
            {onUpdateProvider && (
              <Button
                variant="flat"
                onClick={onUpdateProvider}
                loading={isUpdatingProvider}
              >
                <RefreshRounded className="size-4" aria-hidden />
                <span>{m.providers_update_provider()}</span>
              </Button>
            )}
          </EmptyState>
        </div>
      )

    case 'invalid_format':
      return (
        <div className={stateClassName}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-invalid-format"
            message={m.providers_rules_contents_invalid_format()}
          />
        </div>
      )

    case 'file_too_large':
      return (
        <div className={stateClassName}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-file-too-large"
            message={m.providers_rules_contents_file_too_large()}
          />
        </div>
      )

    case 'not_found':
      return (
        <div className={stateClassName}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-not-found"
            message={m.providers_rules_contents_not_found()}
          />
        </div>
      )
  }

  if (firstPage.totalRules === 0) {
    return (
      <div className={stateClassName}>
        <EmptyState
          tone="normal"
          data-slot="providers-rules-empty"
          message={m.providers_rules_contents_empty()}
        />
      </div>
    )
  }

  if (firstPage.matchedRules === 0) {
    return (
      <div className={stateClassName}>
        <EmptyState
          tone="normal"
          data-slot="providers-rules-search-empty"
          message={m.providers_rules_contents_search_empty()}
        >
          <Button variant="tonal" onClick={() => onSearchChange('')}>
            {m.common_clear()}
          </Button>
        </EmptyState>
      </div>
    )
  }

  return layout === 'pane' ? (
    <ScrollArea
      data-slot="providers-rules-scroll-area"
      className="min-h-0 flex-1"
      type="hover"
    >
      <div className="h-3" aria-hidden />

      <VirtualizedRuleEntries />
    </ScrollArea>
  ) : (
    <VirtualizedRuleEntries />
  )
}

/**
 * The rule list. `pane` is a floating card with its own full-height
 * `ScrollArea`; `inline` attaches the virtualizer to an ancestor `ScrollArea`
 * through `useScrollMargin` so narrow windows keep a single scroll surface.
 */
export const ProviderRulesList = ({
  layout = 'pane',
}: {
  layout?: 'pane' | 'inline'
}) => {
  const labelId = useId()

  return (
    <Card
      asChild
      variant="basic"
      data-slot="providers-rules-contents"
      data-layout={layout}
      className={cn(
        'flex min-w-0 flex-col',
        layout === 'pane' ? 'min-h-0 flex-1' : 'mx-4 mb-4',
      )}
    >
      <section aria-labelledby={labelId}>
        <h2 id={labelId} className="sr-only">
          {m.providers_rules_contents_title()}
        </h2>

        <ProviderRulesBody layout={layout} />
      </section>
    </Card>
  )
}
