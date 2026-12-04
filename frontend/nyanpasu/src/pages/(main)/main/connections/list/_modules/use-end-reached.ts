import { useEffect } from 'react'

// Rows closer than this to the end load the next page.
const END_REACHED_THRESHOLD = 20

/**
 * Asks for the next page once the last rendered row is near the end. An empty
 * list is at its end too: a filter that matches nothing loaded so far keeps
 * loading until it finds a match or runs out of pages.
 */
export function useEndReached(
  rowCount: number,
  lastVisibleIndex: number | undefined,
  onEndReached?: () => void,
) {
  useEffect(() => {
    if (
      rowCount === 0 ||
      (lastVisibleIndex !== undefined &&
        lastVisibleIndex >= rowCount - END_REACHED_THRESHOLD)
    ) {
      onEndReached?.()
    }
  }, [lastVisibleIndex, rowCount, onEndReached])
}
