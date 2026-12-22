import ContentCopyRounded from '~icons/material-symbols/content-copy-outline-rounded'
import {
  Button,
  EmptyState,
  Item,
  ItemContent,
  ItemGroup,
  ItemSplitSwitch,
  ItemTitle,
  ItemTrailing,
  NavigationList,
  NavigationListGroup,
  NavigationListItem,
  NavigationListItemIcon,
  NavigationListItemText,
  RadioGroup,
  RadioGroupItem,
} from '@nyanpasu/ui'
import {
  cardSurfaceVariants,
  ListDetail,
  PaneHeader,
  PaneScroll,
  ProxyToggles,
  ROUTING_MODES,
} from './parts'
import { SETTINGS_GROUPS } from './sample-data'
import { useSpecimen } from './specimen-context'

const sectionTitle = (title: string) => (
  <h4 className="text-primary px-4 py-2 text-sm font-medium">{title}</h4>
)

function SettingsList() {
  const { tier, lists, openDetail } = useSpecimen()

  const compact = tier === 'compact'

  return (
    <>
      <PaneHeader title="Settings" />

      <PaneScroll className={compact ? 'px-3' : 'pr-1 pl-3'}>
        <NavigationList aria-label="Settings pages" className="gap-2 p-0">
          {SETTINGS_GROUPS.map((group) => (
            <NavigationListGroup key={group.label} label={group.label}>
              {group.entries.map((entry) => {
                const active = !compact && lists.settings.selected === entry.id

                return (
                  <NavigationListItem
                    key={entry.id}
                    data-item-id={entry.id}
                    active={active}
                    aria-current={active ? 'page' : undefined}
                    onClick={(event) => openDetail('settings', entry.id, event)}
                  >
                    <NavigationListItemIcon color={entry.color}>
                      {entry.icon}
                    </NavigationListItemIcon>

                    <NavigationListItemText
                      headline={entry.name}
                      supporting={entry.description}
                    />
                  </NavigationListItem>
                )
              })}
            </NavigationListGroup>
          ))}
        </NavigationList>
      </PaneScroll>
    </>
  )
}

function ProxyPage() {
  const {
    routingMode,
    setRoutingMode,
    proxyGuard,
    setProxyGuard,
    networkRules,
    setNetworkRules,
  } = useSpecimen()

  return (
    <div className="flex flex-col gap-3">
      <section>
        {sectionTitle('Routing mode')}

        <div className="mb-2 flex">
          <ProxyToggles offClassName={cardSurfaceVariants()} />
        </div>

        <RadioGroup
          aria-label="Routing mode"
          value={routingMode}
          onValueChange={setRoutingMode}
          className="gap-0"
        >
          <ItemGroup>
            {ROUTING_MODES.map((mode) => (
              <Item key={mode.id} asChild className="min-h-16 py-3">
                <label>
                  <RadioGroupItem value={mode.id} />

                  <ItemContent>
                    <ItemTitle>{mode.label} mode</ItemTitle>
                  </ItemContent>
                </label>
              </Item>
            ))}
          </ItemGroup>
        </RadioGroup>
      </section>

      <section>
        {sectionTitle('Proxy guard')}

        <ItemGroup>
          <ItemSplitSwitch
            title="System proxy guard"
            description="Checks every 10 minutes"
            checked={proxyGuard}
            onCheckedChange={setProxyGuard}
            allowActionWhenUnchecked
          />
          <ItemSplitSwitch
            title="Network rules"
            description="2 rules"
            checked={networkRules}
            onCheckedChange={setNetworkRules}
            allowActionWhenUnchecked
          />
        </ItemGroup>
      </section>

      <section>
        {sectionTitle('Current system proxy')}

        <ItemGroup>
          <Item className="min-h-16 py-3">
            <ItemContent>
              <ItemTitle className="text-on-surface-variant text-sm">
                Server
              </ItemTitle>
              <p className="text-sm font-medium">127.0.0.1:7890</p>
            </ItemContent>

            <ItemTrailing>
              <Button icon aria-label="Copy server address">
                <ContentCopyRounded className="size-5" />
              </Button>
            </ItemTrailing>
          </Item>

          <Item className="min-h-16 py-3">
            <ItemContent>
              <ItemTitle className="text-on-surface-variant text-sm">
                Bypass list
              </ItemTitle>
              <p className="text-sm font-medium wrap-anywhere">
                localhost, 127.0.0.1/8, 192.168.0.0/16, 10.0.0.0/8
              </p>
            </ItemContent>
          </Item>
        </ItemGroup>
      </section>
    </div>
  )
}

function SettingsDetail() {
  const { tier, lists } = useSpecimen()

  const selected = SETTINGS_GROUPS.flatMap((group) => [...group.entries]).find(
    (entry) => entry.id === lists.settings.selected,
  )!

  return (
    <>
      <PaneHeader title={selected.name} backTo="settings" />

      <PaneScroll className={tier === 'compact' ? 'px-3' : 'pr-4 pl-3'}>
        {selected.id === 'proxy' ? (
          <ProxyPage />
        ) : (
          <EmptyState
            className="py-16"
            message={selected.name}
            description={`${selected.description}. Only the Proxy page is mocked in this specimen.`}
          />
        )}
      </PaneScroll>
    </>
  )
}

export function SettingsScreen() {
  const { tier } = useSpecimen()

  return (
    <ListDetail
      screen="settings"
      listClassName={tier === 'medium' ? 'w-[clamp(232px,36%,288px)]' : 'w-80'}
      list={<SettingsList />}
      detail={<SettingsDetail />}
    />
  )
}
