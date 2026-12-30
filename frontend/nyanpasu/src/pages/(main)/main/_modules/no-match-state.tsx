import { Button } from '@nyanpasu/ui/button'
import { EmptyState, type EmptyStateProps } from '@nyanpasu/ui/empty-state'
import { m } from '@/paraglide/messages'

/**
 * An empty list's message. With a search, it names the query and offers to
 * clear it; without one, it is a plain empty state.
 */
export default function NoMatchState({
  search = '',
  onClearSearch,
  ...props
}: Omit<EmptyStateProps, 'description' | 'children'> & {
  search?: string
  onClearSearch?: () => void
}) {
  const query = search.trim()

  return (
    <EmptyState
      {...props}
      description={
        query && m.common_search_no_match_description({ query: query })
      }
    >
      {query && onClearSearch && (
        <Button variant="tonal" onClick={onClearSearch}>
          {m.common_clear_search()}
        </Button>
      )}
    </EmptyState>
  )
}
