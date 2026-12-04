import type { ReactNode } from 'react'
import {
  GlassControlGroup,
  glassControlGroupVariants,
} from '@nyanpasu/ui/glass-control-group'
import { SearchField } from '@nyanpasu/ui/search-field'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'
import { DataPageToolbar } from '../../../_modules/data-page'
import ConnectionsFilters from './connections-filters'
import { isFiltered, type ConnectionsSelection } from './use-connection-rows'

export default function ConnectionsToolbar({
  tabs,
  selection,
  onSelectionChange,
  search,
  onSearchChange,
}: {
  tabs?: ReactNode
  selection: ConnectionsSelection
  onSelectionChange: (selection: ConnectionsSelection) => void
  search: string
  onSearchChange: (search: string) => void
}) {
  const filtered = isFiltered(selection)

  // Removable filters have their own floating row beneath the controls.
  return (
    <DataPageToolbar className="@container" data-slot="connections-toolbar">
      {filtered && (
        <ConnectionsFilters
          className={cn(glassControlGroupVariants(), 'order-last basis-full')}
          selection={selection}
          onSelectionChange={onSelectionChange}
        />
      )}

      <SearchField
        variant="glass"
        // Too narrow to read a term, it wraps instead of squeezing.
        className="min-w-[min(12rem,100%)] flex-1 basis-48"
        data-slot="connections-search"
        placeholder={m.connections_search_placeholder()}
        value={search}
        onValueChange={onSearchChange}
        clearLabel={m.common_clear()}
      />

      {tabs && (
        <GlassControlGroup
          className="max-w-full overflow-x-auto"
          data-slot="data-page-controls"
        >
          {tabs}
        </GlassControlGroup>
      )}
    </DataPageToolbar>
  )
}
