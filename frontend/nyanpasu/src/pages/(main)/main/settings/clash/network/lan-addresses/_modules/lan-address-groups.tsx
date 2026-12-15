import { InlineCode } from '@nyanpasu/ui/code-block'
import { CopyButton } from '@nyanpasu/ui/copy-button'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { m } from '@/paraglide/messages'
import {
  type LanAddressGroup,
  type LanAddressItem,
  type LanPortKind,
} from './lan-addresses'

const PORT_LABELS = {
  controller: m.settings_clash_settings_allow_lan_addresses_port_controller,
  mixed: m.settings_clash_settings_mixed_port_label,
  socks5: m.settings_clash_settings_socks_port_label,
  http: m.settings_clash_settings_http_port_label,
} satisfies Record<LanPortKind, () => string>

function LanAddressRow({
  entry,
  onCopy,
}: {
  entry: LanAddressItem
  onCopy: (address: string) => Promise<void>
}) {
  return (
    <Item data-slot="allow-lan-address-item">
      <ItemContent>
        <ItemTitle className="text-sm break-all select-text">
          {entry.address}
        </ItemTitle>

        <ItemDescription>{PORT_LABELS[entry.kind]()}</ItemDescription>
      </ItemContent>

      <ItemTrailing>
        <CopyButton
          value={entry.address}
          aria-label={`${m.common_copy()} ${entry.address}`}
          onCopy={() => onCopy(entry.address)}
        />
      </ItemTrailing>
    </Item>
  )
}

function LanAddressGroupSection({
  group,
  onCopy,
}: {
  group: LanAddressGroup
  onCopy: (address: string) => Promise<void>
}) {
  return (
    <ItemSection data-slot="allow-lan-addresses-group">
      <ItemSectionHeader>
        <ItemSectionTitle>{group.interfaceName}</ItemSectionTitle>

        <InlineCode className="text-on-surface-variant text-xs select-text">
          {group.ip}
        </InlineCode>
      </ItemSectionHeader>

      <ItemGroup>
        {group.entries.map((entry) => (
          <LanAddressRow
            key={`${entry.kind}-${entry.address}`}
            entry={entry}
            onCopy={onCopy}
          />
        ))}
      </ItemGroup>
    </ItemSection>
  )
}

export default function LanAddressGroups({
  isPending,
  isError,
  groups,
  hasPorts,
  onCopy,
}: {
  isPending: boolean
  isError: boolean
  groups: readonly LanAddressGroup[]
  hasPorts: boolean
  onCopy: (address: string) => Promise<void>
}) {
  if (isError) {
    return (
      <p role="alert" className="text-error text-sm">
        {m.settings_clash_settings_allow_lan_addresses_error()}
      </p>
    )
  }

  if (isPending) {
    return (
      <div className="flex justify-center py-8">
        <CircularProgress className="size-6" indeterminate />
      </div>
    )
  }

  if (groups.length === 0) {
    return (
      <p
        data-slot="allow-lan-addresses-empty"
        className="text-on-surface-variant text-sm"
      >
        {m.settings_clash_settings_allow_lan_addresses_empty_networks()}
      </p>
    )
  }

  if (!hasPorts) {
    return (
      <p
        data-slot="allow-lan-addresses-empty-ports"
        className="text-on-surface-variant text-sm"
      >
        {m.settings_clash_settings_allow_lan_addresses_empty_ports()}
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-4" data-slot="allow-lan-addresses-groups">
      {groups.map((group) => (
        <LanAddressGroupSection
          key={`${group.interfaceName}-${group.ip}`}
          group={group}
          onCopy={onCopy}
        />
      ))}
    </div>
  )
}
