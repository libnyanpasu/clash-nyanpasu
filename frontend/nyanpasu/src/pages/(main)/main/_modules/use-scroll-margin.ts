import { useLayoutEffect, useState } from 'react'

/**
 * How far a virtual list starts below the top of its scroll content, for the
 * virtualizer's `scrollMargin`. Whatever sits above the list, such as a page
 * title or tabs, changes height when the window resizes or a filter chip
 * comes or goes, so it is measured again whenever the content resizes.
 *
 * `ref` goes on the list; a list that mounts later, after an empty state, is
 * measured once it does.
 */
export function useScrollMargin(viewport: HTMLElement | null) {
  const [list, ref] = useState<HTMLElement | null>(null)
  const [scrollMargin, setScrollMargin] = useState(0)

  useLayoutEffect(() => {
    const content = viewport?.firstElementChild

    if (!list || !viewport || !content) {
      return
    }

    const measure = () =>
      setScrollMargin(
        list.getBoundingClientRect().top -
          viewport.getBoundingClientRect().top +
          viewport.scrollTop,
      )

    measure()

    const observer = new ResizeObserver(measure)

    observer.observe(viewport)
    observer.observe(content)

    return () => observer.disconnect()
  }, [list, viewport])

  return { ref, scrollMargin }
}
