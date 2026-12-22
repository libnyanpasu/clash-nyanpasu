import type { ReactNode } from 'react'
import { m } from '@/paraglide/messages'
import {
  FilterDrawer,
  FilterRadioSection,
  FilterSection,
  FilterSlot,
} from '../../../_modules/filter-drawer'
import { useOutbounds } from '../../../_modules/use-outbounds'

function OutboundChoices({
  value,
  onValueChange,
}: {
  value?: string | null
  onValueChange: (outbound: string | undefined) => void
}) {
  const outbounds = useOutbounds()

  // No outbound is named by the empty string.
  const choices = [
    { value: '', label: m.connections_all_connections() },
    ...outbounds.map((name) => ({ value: name, label: name })),
  ]

  return (
    <FilterRadioSection
      heading={m.connections_nav_outbound()}
      value={value ?? ''}
      choices={choices}
      onValueChange={(next) => onValueChange(next || undefined)}
    />
  )
}

/**
 * The list's filter and sort choices below the desktop layout. It lives outside
 * the list, which remounts when the status changes.
 */
export default function ConnectionsFilterDrawer({
  status,
  outbound,
  onOutboundChange,
  ...props
}: Omit<Parameters<typeof FilterDrawer>[0], 'slot' | 'title' | 'children'> & {
  status: ReactNode
  outbound?: string | null
  onOutboundChange: (outbound: string | undefined) => void
}) {
  return (
    <FilterDrawer
      slot="connections-filter"
      title={m.common_filter_and_sort()}
      {...props}
    >
      <FilterSection heading={m.connections_column_status()}>
        <div className="px-4">{status}</div>
      </FilterSection>

      <OutboundChoices value={outbound} onValueChange={onOutboundChange} />

      <FilterSlot data-slot="connections-card-sort-slot" />
    </FilterDrawer>
  )
}
