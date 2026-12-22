import BoltRounded from '~icons/material-symbols/bolt-rounded'
import CreateNewFolderOutlineRounded from '~icons/material-symbols/create-new-folder-outline-rounded'
import MyLocationOutlineRounded from '~icons/material-symbols/my-location-outline-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import SortRounded from '~icons/material-symbols/sort-rounded'
import { cva } from 'class-variance-authority'
import {
  Button,
  NavigationList,
  NavigationListItem,
  NavigationListItemIcon,
  NavigationListItemText,
  NavigationListItemTrailing,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import {
  cardSurfaceVariants,
  ListDetail,
  PaneHeader,
  PaneScroll,
} from './parts'
import { PROXY_GROUPS, PROXY_NODES } from './sample-data'
import { useSpecimen } from './specimen-context'

function delayClass(delay: number) {
  if (delay < 100) return 'text-ok'
  if (delay < 200) return 'text-warn'
  return 'text-error'
}

const nodeDelay = (name: string) =>
  PROXY_NODES.find((node) => node.name === name)!.delay

function GroupList() {
  const { tier, lists, nodes, openDetail } = useSpecimen()
  const compact = tier === 'compact'

  return (
    <>
      <PaneHeader title="Proxies">
        <Button icon aria-label="New group" className="text-on-surface">
          <CreateNewFolderOutlineRounded className="size-5" />
        </Button>
      </PaneHeader>

      <PaneScroll className={compact ? 'px-3' : 'pr-1 pl-3'}>
        <NavigationList aria-label="Proxy groups" className="gap-0.5 p-0">
          {PROXY_GROUPS.map((group, index) => {
            const active = !compact && lists.proxies.selected === group.id
            const delay = nodeDelay(nodes[group.id])

            return (
              <NavigationListItem
                key={group.id}
                data-item-id={group.id}
                active={active}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'rounded-extra-small',
                  index === 0 && 'rounded-t-extra-large',
                  index === PROXY_GROUPS.length - 1 && 'rounded-b-extra-large',
                )}
                onClick={(event) => openDetail('proxies', group.id, event)}
              >
                <NavigationListItemIcon color={group.color}>
                  {group.icon}
                </NavigationListItemIcon>

                <NavigationListItemText
                  headline={group.name}
                  supporting={nodes[group.id]}
                />

                <NavigationListItemTrailing
                  className={cn('text-xs tabular-nums', delayClass(delay))}
                >
                  {delay} ms
                </NavigationListItemTrailing>
              </NavigationListItem>
            )
          })}
        </NavigationList>
      </PaneScroll>
    </>
  )
}

const chipVariants = cva(
  'rounded-full px-1.5 py-0.5 text-[10px] leading-3.5 font-medium',
)

function NodeGrid() {
  const { tier, lists, nodes, setNodes, barVisible } = useSpecimen()

  const group = PROXY_GROUPS.find((item) => item.id === lists.proxies.selected)!

  return (
    <>
      <PaneHeader
        title={group.name}
        subtitle={`${group.description} · ${PROXY_NODES.length}/${PROXY_NODES.length} available`}
        backTo="proxies"
      >
        <Button icon aria-label="Locate current node">
          <MyLocationOutlineRounded className="text-on-surface size-5" />
        </Button>
        <Button icon aria-label="Sort nodes">
          <SortRounded className="text-on-surface size-5" />
        </Button>
        <Button icon aria-label="Search proxies">
          <SearchRounded className="text-on-surface size-5" />
        </Button>
      </PaneHeader>

      <PaneScroll className={tier === 'compact' ? 'px-3' : 'pr-4 pl-3'}>
        <div
          data-slot="adaptive-layout-node-grid"
          className={cn(
            'grid gap-2',
            tier === 'expanded'
              ? 'grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]'
              : 'grid-cols-2',
            // The FAB outlasts the bar, so keep room for it too.
            !barVisible && 'pb-20',
          )}
        >
          {PROXY_NODES.map((node) => {
            const active = nodes[group.id] === node.name

            return (
              <Button
                key={node.name}
                variant="basic"
                aria-pressed={active}
                className={cn(
                  'h-17 min-w-0 flex-col items-stretch justify-center gap-1.5 px-4 text-left',
                  active
                    ? 'bg-primary-container text-on-primary-container rounded-extra-large hover:bg-primary-container'
                    : ['text-on-surface rounded-large', cardSurfaceVariants()],
                )}
                onClick={() =>
                  setNodes((current) => ({
                    ...current,
                    [group.id]: node.name,
                  }))
                }
              >
                <span className="truncate">{node.name}</span>

                <span className="flex items-center gap-1">
                  <span
                    className={cn(chipVariants(), 'bg-primary/10 text-primary')}
                  >
                    {node.type}
                  </span>
                  <span
                    className={cn(
                      chipVariants(),
                      'bg-surface-container-highest text-on-surface-variant',
                    )}
                  >
                    UDP
                  </span>
                  <span
                    className={cn(
                      'ml-auto text-xs tabular-nums',
                      !active && delayClass(node.delay),
                    )}
                  >
                    {node.delay}
                  </span>
                </span>
              </Button>
            )
          })}
        </div>
      </PaneScroll>

      {/* Bottom edge aligned with the bar, which ends left of it from 600 up. */}
      <div
        data-slot="adaptive-layout-delay-test"
        className="absolute right-4 bottom-4 z-10"
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <Button variant="fab" icon size="md" aria-label="Test delay">
              <BoltRounded className="size-6" />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Test delay</TooltipContent>
        </Tooltip>
      </div>
    </>
  )
}

export function ProxiesScreen() {
  const { tier } = useSpecimen()

  return (
    <ListDetail
      screen="proxies"
      listClassName={tier === 'medium' ? 'w-[clamp(240px,36%,296px)]' : 'w-80'}
      list={<GroupList />}
      detail={<NodeGrid />}
    />
  )
}
