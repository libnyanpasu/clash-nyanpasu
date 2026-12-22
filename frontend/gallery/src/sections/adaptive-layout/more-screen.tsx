import ChevronRightRounded from '~icons/material-symbols/chevron-right-rounded'
import {
  Item,
  ItemAction,
  ItemGroup,
  MaterialShape,
  type NavigationListItemColor,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { PaneHeader, PaneScroll } from './parts'
import { MORE_GROUPS, type SampleEntry } from './sample-data'
import { useSpecimen } from './specimen-context'

const ICON_COLORS: Record<NavigationListItemColor, string> = {
  red: 'bg-red-container text-on-red-container',
  orange: 'bg-orange-container text-on-orange-container',
  yellow: 'bg-yellow-container text-on-yellow-container',
  green: 'bg-green-container text-on-green-container',
  cyan: 'bg-cyan-container text-on-cyan-container',
  blue: 'bg-blue-container text-on-blue-container',
  purple: 'bg-purple-container text-on-purple-container',
  pink: 'bg-pink-container text-on-pink-container',
  neutral: 'bg-surface-container-highest text-on-surface-variant',
}

function DestinationIcon({ entry }: { entry: SampleEntry }) {
  return (
    <MaterialShape
      depth={0}
      className={cn(
        'size-10 shrink-0 [&_svg]:size-6',
        ICON_COLORS[entry.color],
      )}
    >
      {entry.icon}
    </MaterialShape>
  )
}

export function MoreScreen() {
  const { tier } = useSpecimen()
  const compact = tier === 'compact'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PaneHeader title="More" />

      <PaneScroll className="flex flex-col gap-3 px-3">
        {MORE_GROUPS.map((group) => (
          <section key={group.label}>
            <h4 className="text-primary px-4 py-2 text-sm font-medium">
              {group.label}
            </h4>

            {compact ? (
              <ItemGroup>
                {group.entries.map((entry) => (
                  <ItemAction
                    key={entry.id}
                    leading={<DestinationIcon entry={entry} />}
                    title={entry.name}
                    description={entry.description}
                    trailing={<ChevronRightRounded className="size-5" />}
                    className="gap-6"
                  />
                ))}
              </ItemGroup>
            ) : (
              <div
                className={cn(
                  'grid gap-2',
                  tier === 'medium' ? 'grid-cols-3' : 'grid-cols-4',
                )}
              >
                {group.entries.map((entry) => (
                  <Item
                    key={entry.id}
                    asChild
                    interactive
                    className="min-h-33 flex-col items-start justify-between gap-3"
                  >
                    <button type="button">
                      <DestinationIcon entry={entry} />

                      <span>
                        <span className="block text-base font-semibold">
                          {entry.name}
                        </span>
                        <span className="text-on-surface-variant block text-xs leading-4">
                          {entry.description}
                        </span>
                      </span>
                    </button>
                  </Item>
                ))}
              </div>
            )}
          </section>
        ))}
      </PaneScroll>
    </div>
  )
}
