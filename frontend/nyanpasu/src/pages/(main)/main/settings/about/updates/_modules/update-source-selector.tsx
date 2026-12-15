import { useId, useState } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { Switch } from '@nyanpasu/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { useNyanpasuUpdate } from '@/components/providers/nyanpasu-update-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { WHOLE_ITEM_DRAG_SENSORS } from '@/utils/dnd-sensors'
import { message } from '@/utils/notification'
import { move } from '@dnd-kit/helpers'
import { DragDropProvider } from '@dnd-kit/react'
import { useSortable } from '@dnd-kit/react/sortable'
import { useLockFn } from '@nyanpasu/hooks'
import { PlatformDesktop } from '@nyanpasu/platform/react'
import { useSetting } from '@nyanpasu/query'
import { type UpdateSource } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'

const SOURCES: UpdateSource[] = ['nyanpasu', 'github', 'ghfast', 'sourceforge']

const SOURCE_HOSTS: Record<UpdateSource, string> = {
  nyanpasu: 'majokeiko.com',
  github: 'github.com',
  ghfast: 'ghfast.top',
  sourceforge: 'sourceforge.net',
}

// The whole row is the drag target; the switch inside stays clickable because
// the sensors only start a drag after the pointer moves.
function SortableSource({
  source,
  index,
  label,
  disabled,
  onToggle,
}: {
  source: UpdateSource
  index: number
  label: string
  disabled: boolean
  onToggle: (checked: boolean) => void
}) {
  const { ref, isDragging } = useSortable({
    id: source,
    index,
    disabled,
  })

  return (
    <Tooltip delayDuration={600}>
      <TooltipTrigger asChild>
        <Item
          ref={ref}
          tabIndex={disabled ? -1 : 0}
          aria-label={`${m.update_sources_reorder()} ${label}`}
          className={cn(
            'min-h-16 py-3',
            !disabled && 'cursor-grab',
            isDragging && 'opacity-60',
          )}
          data-slot="about-package-source-item"
          data-source={source}
        >
          <Badge
            variant={index === 0 ? 'primary' : 'neutral'}
            className="size-7 text-sm tabular-nums"
          >
            {index + 1}
          </Badge>

          <ItemContent>
            <ItemTitle className="truncate">{label}</ItemTitle>
            <ItemDescription className="truncate">
              {SOURCE_HOSTS[source]}
            </ItemDescription>
          </ItemContent>

          <ItemTrailing>
            <Switch
              checked
              aria-label={label}
              disabled={disabled}
              onCheckedChange={onToggle}
            />
          </ItemTrailing>
        </Item>
      </TooltipTrigger>

      <TooltipContent>{m.update_sources_reorder()}</TooltipContent>
    </Tooltip>
  )
}

function DisabledSource({
  source,
  label,
  disabled,
  onToggle,
}: {
  source: UpdateSource
  label: string
  disabled: boolean
  onToggle: (checked: boolean) => void
}) {
  return (
    <Item
      className="min-h-16 py-3"
      data-slot="about-package-source-item"
      data-source={source}
    >
      <Badge variant="outline" className="size-7 text-sm" aria-hidden>
        –
      </Badge>

      <ItemContent className="opacity-60">
        <ItemTitle className="truncate">{label}</ItemTitle>
        <ItemDescription className="truncate">
          {SOURCE_HOSTS[source]}
        </ItemDescription>
      </ItemContent>

      <ItemTrailing>
        <Switch
          checked={false}
          aria-label={label}
          disabled={disabled}
          onCheckedChange={onToggle}
        />
      </ItemTrailing>
    </Item>
  )
}

export default function UpdateSourceSelector() {
  const headingId = useId()

  return (
    <ItemSection
      aria-labelledby={headingId}
      data-slot="about-package-source-section"
    >
      <ItemSectionHeader>
        <ItemSectionTitle id={headingId}>
          {m.update_sources_title()}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <PlatformDesktop
        fallback={
          <ItemSectionDescription>
            {m.settings_about_update_desktop_only()}
          </ItemSectionDescription>
        }
      >
        <ItemSectionDescription>
          {m.update_sources_description()}
        </ItemSectionDescription>

        <UpdateSourceSelectorControls />
      </PlatformDesktop>
    </ItemSection>
  )
}

function UpdateSourceSelectorControls() {
  const { value, upsert, isPending, refetch } = useSetting('update_sources')
  const { isBusy } = useNyanpasuUpdate()
  const [isSaving, setIsSaving] = useState(false)

  const isDisabled = !value || isPending || isSaving || isBusy
  const enabledSources = value?.length ? value : SOURCES

  const saveSources = useLockFn(async (sources: UpdateSource[]) => {
    setIsSaving(true)
    try {
      await upsert(sources)
      await refetch()
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    } finally {
      setIsSaving(false)
    }
  })

  const toggleSource = async (source: UpdateSource, checked: boolean) => {
    if (isDisabled) return

    if (checked) {
      await saveSources([...enabledSources, source])
      return
    }

    if (enabledSources.length > 1) {
      await saveSources(enabledSources.filter((item) => item !== source))
    }
  }

  const labels: Record<UpdateSource, string> = {
    nyanpasu: m.update_source_nyanpasu(),
    github: m.update_source_github(),
    ghfast: m.update_source_ghfast(),
    sourceforge: m.update_source_sourceforge(),
  }

  return (
    <DragDropProvider
      sensors={WHOLE_ITEM_DRAG_SENSORS}
      onDragEnd={async (event) => {
        if (isDisabled || event.canceled) return
        const next = move(enabledSources, event)
        if (next.some((source, index) => source !== enabledSources[index])) {
          await saveSources(next)
        }
      }}
    >
      <ItemGroup>
        {enabledSources.map((source, index) => (
          <SortableSource
            key={source}
            source={source}
            index={index}
            label={labels[source]}
            disabled={isDisabled || enabledSources.length === 1}
            onToggle={(checked) => toggleSource(source, checked)}
          />
        ))}

        {SOURCES.filter((source) => !enabledSources.includes(source)).map(
          (source) => (
            <DisabledSource
              key={source}
              source={source}
              label={labels[source]}
              disabled={isDisabled}
              onToggle={(checked) => toggleSource(source, checked)}
            />
          ),
        )}
      </ItemGroup>
    </DragDropProvider>
  )
}
