import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { cva } from 'class-variance-authority'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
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
import { type RuleProviderRuleEntry } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { useVirtualizer } from '@tanstack/react-virtual'
import { useDebounce } from '@uidotdev/usehooks'
import { useScrollMargin } from '../../../_modules/use-scroll-margin'

const ESTIMATED_ROW_HEIGHT = 44
const INITIAL_VIEWPORT_HEIGHT = 480
const PREFETCH_THRESHOLD = 8
const SEARCH_DEBOUNCE_MS = 200

const sectionHeaderVariants = cva(
  [
    'border-outline-variant/40 bg-surface-container-low dark:bg-surface',
    'flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b',
  ],
  {
    variants: {
      layout: {
        pane: 'shrink-0 px-5 py-3',
        inline: 'sticky top-16 z-20 border-t px-4 py-3',
      },
    },
    defaultVariants: {
      layout: 'pane',
    },
  },
)

const ruleRowVariants = cva([
  'group/rule-row absolute inset-x-0 top-0',
  'flex min-h-11 items-center gap-3 px-4 py-2 md:px-5',
  'border-outline-variant/20 border-b',
  'bg-surface-container-lowest dark:bg-surface-container',
  'hover:bg-surface-container-low dark:hover:bg-surface-container-high',
  'transition-colors duration-100 motion-reduce:transition-none',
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

function VirtualizedRuleEntries({
  entries,
  matchedRules,
  search,
  isStale,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: {
  entries: RuleProviderRuleEntry[]
  matchedRules: number
  search: string
  isStale: boolean
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onLoadMore: () => void
}) {
  const viewportElement = useScrollAreaViewportElement()
  const { ref: listRef, scrollMargin } = useScrollMargin(viewportElement)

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
    <div
      ref={listRef}
      role="list"
      data-slot="providers-rules-list"
      className={cn(
        'bg-surface-container-lowest dark:bg-surface-container relative w-full',
        'transition-opacity duration-150 motion-reduce:transition-none',
        isStale && 'opacity-60',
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
            aria-setsize={matchedRules}
            data-index={virtualRow.index}
            data-slot="providers-rule-entry"
            className={ruleRowVariants()}
            style={{
              transform: `translateY(${virtualRow.start - scrollMargin}px)`,
            }}
          >
            <span
              data-slot="providers-rule-index"
              className="text-on-surface-variant/70 min-w-10 shrink-0 text-right font-mono text-xs tabular-nums select-none"
            >
              #{entry.index}
            </span>

            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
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
  )
}

export interface ProviderRulesSectionProps {
  provider: string
  pageSize?: number
  /**
   * `pane` owns an internal full-height `ScrollArea` (used in the wide
   * supporting-pane layout and standalone mounts).
   * `inline` attaches the virtualizer to an ancestor `ScrollArea` via
   * `useScrollMargin` so narrow viewports stay a single scroll surface.
   */
  layout?: 'pane' | 'inline'
  onUpdateProvider?: () => void
  isUpdatingProvider?: boolean
}

function ProviderRulesSectionBody({
  provider,
  pageSize,
  layout = 'pane',
  onUpdateProvider,
  isUpdatingProvider = false,
}: ProviderRulesSectionProps) {
  const headingId = useId()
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

  const handleLoadMore = useCallback(() => {
    fetchNextPage()
  }, [fetchNextPage])

  const handleClearSearch = useCallback(() => {
    setSearch('')
  }, [])

  const isForbiddenError =
    isError &&
    error instanceof RpcFailure &&
    error.envelope.kind === 'forbidden'

  const showSearch =
    !isForbiddenError &&
    ((firstPage?.status === 'ready' && firstPage.totalRules > 0) ||
      search.length > 0)

  const isFiltering =
    isPlaceholderData ||
    (search.trim() !== effectiveSearch && firstPage?.status === 'ready')

  const listContent =
    firstPage?.status === 'ready' && firstPage.matchedRules > 0 ? (
      <>
        <VirtualizedRuleEntries
          entries={entries}
          matchedRules={firstPage.matchedRules}
          search={effectiveSearch}
          isStale={isFiltering}
          hasNextPage={Boolean(hasNextPage)}
          isFetchingNextPage={isFetchingNextPage}
          onLoadMore={handleLoadMore}
        />

        {isFetchingNextPage && (
          <div
            data-slot="providers-rules-loading-more"
            className="text-on-surface-variant bg-surface-container-lowest dark:bg-surface-container flex items-center justify-center gap-2 py-3 text-xs"
          >
            <CircularProgress className="size-4" indeterminate />
            <span>{m.providers_rules_contents_loading_more()}</span>
          </div>
        )}
      </>
    ) : null

  return (
    <section
      aria-labelledby={headingId}
      data-slot="providers-rules-contents"
      data-layout={layout}
      className={cn(
        'flex min-w-0 flex-col',
        layout === 'pane' &&
          'bg-surface-container-lowest dark:bg-surface-container min-h-0 flex-1 overflow-hidden',
      )}
    >
      <div
        data-slot="providers-rules-header"
        className={sectionHeaderVariants({ layout })}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <h2
            id={headingId}
            className="text-on-surface text-sm leading-5 font-semibold"
          >
            {m.providers_rules_contents_title()}
          </h2>

          {firstPage?.status === 'ready' && (
            <span
              data-slot="providers-rules-count"
              aria-live="polite"
              className="text-on-surface-variant inline-flex items-center gap-1.5 text-xs tabular-nums"
            >
              <span>
                {effectiveSearch
                  ? m.providers_rules_contents_filtered_count({
                      matched: firstPage.matchedRules,
                      total: firstPage.totalRules,
                    })
                  : m.providers_rules_rule_count_label({
                      count: firstPage.totalRules,
                    })}
              </span>

              {isFiltering && (
                <CircularProgress
                  className="size-3.5"
                  indeterminate
                  aria-hidden
                />
              )}
            </span>
          )}
        </div>

        {showSearch && (
          <SearchField
            className="min-w-0 flex-1 basis-56 sm:ml-auto sm:max-w-sm"
            data-slot="providers-rules-search"
            placeholder={m.providers_rules_contents_search_placeholder()}
            clearLabel={m.common_clear()}
            value={search}
            onValueChange={setSearch}
          />
        )}
      </div>

      {isForbiddenError ? (
        <div className={stateContainerVariants({ layout })}>
          <RestrictedContent />
        </div>
      ) : isPending ? (
        <div
          data-slot="providers-rules-loading"
          className={stateContainerVariants({ layout })}
        >
          <CircularProgress className="size-6" indeterminate />
        </div>
      ) : isError || !firstPage ? (
        <div className={stateContainerVariants({ layout })}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-error"
            message={m.providers_rules_contents_unavailable()}
            description={error instanceof Error ? error.message : undefined}
          />
        </div>
      ) : firstPage.status === 'unsupported_format' ? (
        <div className={stateContainerVariants({ layout })}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-unsupported"
            message={m.providers_rules_contents_unsupported_format({
              format: firstPage.format || 'unknown',
            })}
          />
        </div>
      ) : firstPage.status === 'missing_file' ? (
        <div className={stateContainerVariants({ layout })}>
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
      ) : firstPage.status === 'invalid_format' ? (
        <div className={stateContainerVariants({ layout })}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-invalid-format"
            message={m.providers_rules_contents_invalid_format()}
          />
        </div>
      ) : firstPage.status === 'file_too_large' ? (
        <div className={stateContainerVariants({ layout })}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-file-too-large"
            message={m.providers_rules_contents_file_too_large()}
          />
        </div>
      ) : firstPage.status === 'not_found' ? (
        <div className={stateContainerVariants({ layout })}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-not-found"
            message={m.providers_rules_contents_not_found()}
          />
        </div>
      ) : firstPage.totalRules === 0 ? (
        <div className={stateContainerVariants({ layout })}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-empty"
            message={m.providers_rules_contents_empty()}
          />
        </div>
      ) : firstPage.matchedRules === 0 ? (
        <div className={stateContainerVariants({ layout })}>
          <EmptyState
            tone="normal"
            data-slot="providers-rules-search-empty"
            message={m.providers_rules_contents_search_empty()}
          >
            <Button variant="tonal" onClick={handleClearSearch}>
              {m.common_clear()}
            </Button>
          </EmptyState>
        </div>
      ) : layout === 'pane' ? (
        <ScrollArea
          data-slot="providers-rules-scroll-area"
          className="min-h-0 flex-1"
          type="hover"
        >
          {listContent}
        </ScrollArea>
      ) : (
        listContent
      )}
    </section>
  )
}

export const ProviderRulesSection = ({
  provider,
  pageSize,
  layout = 'pane',
  onUpdateProvider,
  isUpdatingProvider,
}: ProviderRulesSectionProps) => (
  <RequireCapability
    command="clash_api_get_rule_provider_content"
    fallback={
      <div className={stateContainerVariants({ layout })}>
        <RestrictedContent />
      </div>
    }
  >
    <ProviderRulesSectionBody
      key={provider}
      provider={provider}
      pageSize={pageSize}
      layout={layout}
      onUpdateProvider={onUpdateProvider}
      isUpdatingProvider={isUpdatingProvider}
    />
  </RequireCapability>
)
