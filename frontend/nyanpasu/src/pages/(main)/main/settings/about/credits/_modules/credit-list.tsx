import { cva } from 'class-variance-authority'
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import {
  ItemAction,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { useScrollAreaViewportElement } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { Link } from '@tanstack/react-router'
import { useVirtualizer } from '@tanstack/react-virtual'
import CreditCountBadge from './credit-count-badge'
import { creditKey } from './credit-key'
import { creditSourceLabel } from './credit-labels'
import type { CreditPackage, CreditSource } from './use-open-source-credits'

// Two text lines and the item's padding.
const CREDIT_ROW_HEIGHT = 84

// The gap `ItemGroup` leaves between its items.
const CREDIT_ROW_GAP = 2

const CREDIT_SECTION_HEIGHT = 48

type CreditListItem =
  | { type: 'section'; source: CreditSource; count: number }
  | { type: 'package'; pkg: CreditPackage }

type CreditRowPosition = 'first' | 'middle' | 'last' | 'only'

// The virtual rows are not `ItemGroup` children, so they take the corners the
// group gives its first, inner and last items.
const creditRowVariants = cva(['absolute inset-x-0 top-0'], {
  variants: {
    position: {
      first: 'rounded-b-extra-small',
      middle: 'rounded-extra-small',
      last: 'rounded-t-extra-small',
      only: '',
    },
  },
})

function creditRowPosition(
  items: CreditListItem[],
  index: number,
): CreditRowPosition {
  const hasPrevious = items[index - 1]?.type === 'package'
  const hasNext = items[index + 1]?.type === 'package'

  if (hasPrevious) {
    return hasNext ? 'middle' : 'last'
  }

  return hasNext ? 'first' : 'only'
}

function CreditSection({
  source,
  count,
  style,
}: {
  source: CreditSource
  count: number
  style: CSSProperties
}) {
  return (
    <ItemSectionHeader
      className="absolute inset-x-0 top-0 justify-start"
      style={{ ...style, height: CREDIT_SECTION_HEIGHT }}
      data-slot="credits-section"
      data-source={source}
    >
      <ItemSectionTitle>{creditSourceLabel[source]()}</ItemSectionTitle>

      <CreditCountBadge count={count} />
    </ItemSectionHeader>
  )
}

function CreditRow({
  pkg,
  position,
  style,
}: {
  pkg: CreditPackage
  position: CreditRowPosition
  style: CSSProperties
}) {
  return (
    <ItemAction
      asChild
      title={pkg.name}
      description={pkg.version}
      value={pkg.license ?? m.settings_about_credits_no_license()}
      className={creditRowVariants({ position })}
      style={{ ...style, height: CREDIT_ROW_HEIGHT }}
      data-slot="credits-row"
      data-source={pkg.source}
    >
      <Link
        to="/main/settings/about/credits/$source/$package"
        params={{ source: pkg.source, package: creditKey(pkg) }}
      />
    </ItemAction>
  )
}

/**
 * Lists the packages virtually inside the settings scroll area, under a
 * heading for each source; the packages arrive grouped by source. The content
 * above the list only changes height when the toolbar wraps, which follows the
 * viewport's width, so its offset is measured again when the viewport resizes.
 */
export default function CreditList({
  packages,
}: {
  packages: CreditPackage[]
}) {
  const viewportElement = useScrollAreaViewportElement()

  const listRef = useRef<HTMLDivElement>(null)

  const [scrollMargin, setScrollMargin] = useState(0)

  const items = useMemo(() => {
    const result: CreditListItem[] = []
    let section: Extract<CreditListItem, { type: 'section' }> | undefined

    for (const pkg of packages) {
      if (section?.source !== pkg.source) {
        section = { type: 'section', source: pkg.source, count: 0 }
        result.push(section)
      }

      section.count++
      result.push({ type: 'package', pkg })
    }

    return result
  }, [packages])

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => viewportElement,
    estimateSize: (index) =>
      items[index].type === 'section'
        ? CREDIT_SECTION_HEIGHT
        : CREDIT_ROW_HEIGHT,
    overscan: 8,
    gap: CREDIT_ROW_GAP,
    scrollMargin,
  })

  useLayoutEffect(() => {
    const list = listRef.current

    if (!list || !viewportElement) {
      return
    }

    const measure = () =>
      setScrollMargin(
        list.getBoundingClientRect().top -
          viewportElement.getBoundingClientRect().top +
          viewportElement.scrollTop,
      )

    measure()

    const observer = new ResizeObserver(measure)

    observer.observe(viewportElement)

    return () => observer.disconnect()
  }, [viewportElement])

  return (
    <div
      ref={listRef}
      className="relative"
      style={{ height: virtualizer.getTotalSize() }}
      data-slot="credits-list"
    >
      {virtualizer.getVirtualItems().map((virtualItem) => {
        const item = items[virtualItem.index]
        const style = {
          transform: `translateY(${virtualItem.start - scrollMargin}px)`,
        }

        return item.type === 'section' ? (
          <CreditSection
            key={virtualItem.key}
            source={item.source}
            count={item.count}
            style={style}
          />
        ) : (
          <CreditRow
            key={virtualItem.key}
            pkg={item.pkg}
            position={creditRowPosition(items, virtualItem.index)}
            style={style}
          />
        )
      })}
    </div>
  )
}
