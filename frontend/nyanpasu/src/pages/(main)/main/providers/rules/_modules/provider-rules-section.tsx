import {
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { Card, CardContent, CardHeader } from '@nyanpasu/ui/card'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import HighlightText from '@nyanpasu/ui/highlight-text'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemValue,
} from '@nyanpasu/ui/item-group'
import { CircularProgress } from '@nyanpasu/ui/progress'
import {
  ScrollArea,
  useScrollAreaViewportElement,
} from '@nyanpasu/ui/scroll-area'
import { SearchField } from '@nyanpasu/ui/search-field'
import { RequireCapability } from '@/components/auth/capabilities'
import { RestrictedContent } from '@/components/auth/restricted-content'
import { m } from '@/paraglide/messages'
import { useClashRuleProviderContent } from '@nyanpasu/query'
import { RpcFailure } from '@nyanpasu/rpc'
import { type RuleProviderRuleEntry } from '@nyanpasu/rpc/types'
import { useVirtualizer } from '@tanstack/react-virtual'

const ESTIMATED_ROW_HEIGHT = 76
const ROW_GAP = 2
const MAX_VIEWPORT_HEIGHT = 480
const COMPACT_ROW_THRESHOLD = 6
const PREFETCH_THRESHOLD = 8

function VirtualizedRuleEntries({
  entries,
  search,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
}: {
  entries: RuleProviderRuleEntry[]
  search: string
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onLoadMore: () => void
}) {
  const viewportElement = useScrollAreaViewportElement()

  const virtualizer = useVirtualizer({
    count: entries.length,
    gap: ROW_GAP,
    getScrollElement: () => viewportElement,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    getItemKey: (index) => entries[index].index,
    initialRect: { width: 640, height: MAX_VIEWPORT_HEIGHT },
    overscan: 8,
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

  return (
    <ItemGroup
      data-slot="providers-rules-list"
      className="relative w-full"
      style={{ height: `${virtualizer.getTotalSize()}px` }}
    >
      {virtualItems.map((virtualRow) => {
        const entry = entries[virtualRow.index]
        const hasMetadata =
          Boolean(entry.ruleType) ||
          Boolean(entry.params && entry.params.length > 0) ||
          entry.truncated

        return (
          <Item
            key={virtualRow.key}
            ref={virtualizer.measureElement}
            data-index={virtualRow.index}
            data-slot="providers-rule-entry"
            className="absolute inset-x-0 top-0"
            style={{
              transform: `translateY(${virtualRow.start}px)`,
            }}
          >
            <ItemContent>
              <ItemTitle className="font-mono break-all">
                <HighlightText searchText={search}>
                  {entry.payload}
                </HighlightText>
              </ItemTitle>

              {hasMetadata && (
                <ItemDescription className="flex flex-wrap items-center gap-1.5">
                  {entry.ruleType && (
                    <HighlightText searchText={search}>
                      {entry.ruleType}
                    </HighlightText>
                  )}

                  {entry.params?.map((param, paramIndex) => (
                    <Badge
                      key={`${param}-${paramIndex}`}
                      variant="secondary"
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
                </ItemDescription>
              )}
            </ItemContent>

            <ItemValue className="text-on-surface-variant shrink-0 font-mono text-xs tabular-nums">
              #{entry.index}
            </ItemValue>
          </Item>
        )
      })}
    </ItemGroup>
  )
}

function ProviderRulesSectionBody({
  provider,
  pageSize,
}: {
  provider: string
  pageSize?: number
}) {
  const headingId = useId()
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const trimmedSearch = deferredSearch.trim()

  const {
    data,
    error,
    isError,
    isPending,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useClashRuleProviderContent(provider, {
    search: trimmedSearch,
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

  const isForbiddenError =
    isError &&
    error instanceof RpcFailure &&
    error.envelope.kind === 'forbidden'

  const showSearch =
    !isForbiddenError &&
    ((firstPage?.status === 'ready' && firstPage.totalRules > 0) ||
      search.length > 0)

  const scrollableViewport =
    entries.length > COMPACT_ROW_THRESHOLD || Boolean(hasNextPage)

  return (
    <ItemSection
      aria-labelledby={headingId}
      data-slot="providers-rules-contents"
    >
      <ItemSectionHeader>
        <ItemSectionTitle id={headingId}>
          {m.providers_rules_contents_title()}
        </ItemSectionTitle>

        {firstPage?.status === 'ready' && (
          <span
            data-slot="providers-rules-count"
            className="text-on-surface-variant text-xs tabular-nums"
          >
            {trimmedSearch
              ? m.providers_rules_contents_filtered_count({
                  matched: firstPage.matchedRules,
                  total: firstPage.totalRules,
                })
              : m.providers_rules_rule_count_label({
                  count: firstPage.totalRules,
                })}
          </span>
        )}
      </ItemSectionHeader>

      <Card variant="raised" data-slot="providers-rules-contents-card">
        {showSearch && (
          <CardHeader>
            <SearchField
              className="w-full"
              data-slot="providers-rules-search"
              placeholder={m.providers_rules_contents_search_placeholder()}
              clearLabel={m.common_clear()}
              value={search}
              onValueChange={setSearch}
            />
          </CardHeader>
        )}

        <CardContent>
          {isForbiddenError ? (
            <RestrictedContent />
          ) : isPending ? (
            <div
              data-slot="providers-rules-loading"
              className="flex min-h-32 items-center justify-center py-6"
            >
              <CircularProgress className="size-6" indeterminate />
            </div>
          ) : isError || !firstPage ? (
            <EmptyState
              tone="normal"
              data-slot="providers-rules-error"
              message={m.providers_rules_contents_unavailable()}
              description={error instanceof Error ? error.message : undefined}
            />
          ) : firstPage.status === 'unsupported_format' ? (
            <EmptyState
              tone="normal"
              data-slot="providers-rules-unsupported"
              message={m.providers_rules_contents_unsupported_format({
                format: firstPage.format || 'unknown',
              })}
            />
          ) : firstPage.status === 'missing_file' ? (
            <EmptyState
              tone="normal"
              data-slot="providers-rules-missing-file"
              message={m.providers_rules_contents_missing_file()}
              description={m.providers_rules_contents_missing_file_description()}
            />
          ) : firstPage.status === 'invalid_format' ? (
            <EmptyState
              tone="normal"
              data-slot="providers-rules-invalid-format"
              message={m.providers_rules_contents_invalid_format()}
            />
          ) : firstPage.status === 'file_too_large' ? (
            <EmptyState
              tone="normal"
              data-slot="providers-rules-file-too-large"
              message={m.providers_rules_contents_file_too_large()}
            />
          ) : firstPage.status === 'not_found' ? (
            <EmptyState
              tone="normal"
              data-slot="providers-rules-not-found"
              message={m.providers_rules_contents_not_found()}
            />
          ) : firstPage.totalRules === 0 ? (
            <EmptyState
              tone="normal"
              data-slot="providers-rules-empty"
              message={m.providers_rules_contents_empty()}
            />
          ) : firstPage.matchedRules === 0 ? (
            <EmptyState
              tone="normal"
              data-slot="providers-rules-search-empty"
              message={m.providers_rules_contents_search_empty()}
            />
          ) : (
            <>
              <ScrollArea
                data-slot="providers-rules-scroll-area"
                className={scrollableViewport ? 'h-[30rem]' : undefined}
                type="hover"
              >
                <VirtualizedRuleEntries
                  entries={entries}
                  search={trimmedSearch}
                  hasNextPage={Boolean(hasNextPage)}
                  isFetchingNextPage={isFetchingNextPage}
                  onLoadMore={handleLoadMore}
                />
              </ScrollArea>

              {isFetchingNextPage && (
                <div
                  data-slot="providers-rules-loading-more"
                  className="text-on-surface-variant flex items-center justify-center gap-2 pt-1 text-xs"
                >
                  <CircularProgress className="size-4" indeterminate />
                  <span>{m.providers_rules_contents_loading_more()}</span>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </ItemSection>
  )
}

export const ProviderRulesSection = ({
  provider,
  pageSize,
}: {
  provider: string
  pageSize?: number
}) => (
  <RequireCapability
    command="clash_api_get_rule_provider_content"
    fallback={<RestrictedContent />}
  >
    <ProviderRulesSectionBody
      key={provider}
      provider={provider}
      pageSize={pageSize}
    />
  </RequireCapability>
)
