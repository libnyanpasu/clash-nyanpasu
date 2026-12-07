import UploadRounded from '~icons/material-symbols/upload-rounded'
import { cva } from 'class-variance-authority'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Button } from '@nyanpasu/ui/button'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { m } from '@/paraglide/messages'
import {
  DragDropProvider,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
} from '@dnd-kit/react'
import { cn } from '@nyanpasu/utils'
import { useQuery } from '@tanstack/react-query'
import { SettingsLabel } from '../../../_modules/settings-card'
import { IconPlate } from './icon-plate'
import {
  ICON_LIBRARY_GROUPS,
  presetStateIcon,
  type IconLibraryGroup,
  type IconPreviewBar,
  type IconSetPreset,
  type TrayIconStateMode,
} from './icon-set-presets'
import { useIconSetSelection } from './icon-set-selection'
import { useIconSetStore } from './icon-set-store'

export interface TrayIconLibraryItem {
  id: string
  src: string
  bar: IconPreviewBar
  group: IconLibraryGroup
  label: string
}

const DRAGGABLE_TYPE = 'tray-icon'

// Only the outer corners of the group are large. Four slots wrap to two rows
// when narrow, so they connect only once they share a row.
const slotGridVariants = cva('grid gap-1', {
  variants: {
    count: {
      3: 'grid-cols-3',
      4: 'grid-cols-2 sm:grid-cols-4',
    },
  },
})

const slotShapeVariants = cva('', {
  variants: {
    count: {
      3: 'rounded-extra-small first:rounded-l-extra-large last:rounded-r-extra-large',
      4: [
        'rounded-large sm:rounded-extra-small',
        'sm:first:rounded-l-extra-large sm:last:rounded-r-extra-large',
      ],
    },
  },
})

const SPRING = { type: 'spring', stiffness: 520, damping: 34 } as const

// The default pointer activation (a short hold plus a few pixels of travel)
// keeps plain clicks from being read as drags and leaves touch scrolling alone.
const SENSORS = [
  PointerSensor,
  // Space picks the icon up; Enter stays free for the click path.
  KeyboardSensor.configure({
    offset: 24,
    keyboardCodes: {
      ...KeyboardSensor.defaults.keyboardCodes,
      start: ['Space'],
    },
  }),
]

const LibraryIcon = ({
  item,
  disabled,
  onApply,
}: {
  item: TrayIconLibraryItem
  disabled: boolean
  onApply: () => void
}) => {
  const reducedMotion = useReducedMotion()

  const { ref, isDragSource } = useDraggable({
    id: item.id,
    type: DRAGGABLE_TYPE,
    disabled,
  })

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <motion.button
          ref={ref}
          type="button"
          data-slot="tray-icon-library-item"
          data-icon={item.id}
          aria-label={item.label}
          disabled={disabled}
          onClick={onApply}
          animate={{ opacity: isDragSource ? 0.35 : 1 }}
          transition={reducedMotion ? { duration: 0 } : SPRING}
          className={cn(
            'rounded-large flex touch-none items-center justify-center p-1.5',
            'hover:bg-on-surface/8 cursor-grab outline-none select-none',
            'focus-visible:ring-primary focus-visible:ring-2',
            'disabled:cursor-default disabled:opacity-60',
          )}
        >
          <IconPlate
            bar={item.bar}
            className="size-14"
            icon={
              <img
                src={item.src}
                alt=""
                draggable={false}
                className="size-7 object-contain"
              />
            }
          />
        </motion.button>
      </TooltipTrigger>

      <TooltipContent>{item.label}</TooltipContent>
    </Tooltip>
  )
}

const StateSlot = ({
  mode,
  label,
  count,
  editable,
  preset,
  selected,
  pending,
  disabled,
  revision,
  onSelect,
  onUpload,
}: {
  mode: TrayIconStateMode
  label: string
  count: number
  editable: boolean
  /** The preset whose artwork a read-only slot shows. */
  preset?: IconSetPreset
  selected: boolean
  pending: boolean
  disabled: boolean
  revision: number
  onSelect: () => void
  onUpload: () => void
}) => {
  const reducedMotion = useReducedMotion()

  const store = useIconSetStore()

  const isIconSetQuery = store.isSetQuery(mode)
  const isIconSet = useQuery(isIconSetQuery)

  const { ref, isDropTarget } = useDroppable({
    id: mode,
    accept: [DRAGGABLE_TYPE],
    disabled: !editable || disabled,
  })

  const transition = reducedMotion ? { duration: 0 } : SPRING

  const presetIcon = !editable && preset ? presetStateIcon(preset, mode) : null

  const status = isDropTarget
    ? m.settings_nyanpasu_tray_icon_drop()
    : editable
      ? isIconSet.data
        ? m.settings_nyanpasu_tray_icon_customized()
        : m.settings_nyanpasu_tray_icon_default()
      : null

  return (
    <motion.div
      ref={ref}
      data-slot="tray-icon-slot"
      data-mode={mode}
      data-drop-target={isDropTarget}
      animate={{ scale: isDropTarget && !reducedMotion ? 1.04 : 1 }}
      transition={transition}
      className={cn(
        'relative flex min-w-0 flex-col items-stretch overflow-hidden',
        'transition-colors motion-reduce:transition-none',
        slotShapeVariants({ count: count as 3 | 4 }),
        isDropTarget
          ? 'bg-primary-container text-on-primary-container'
          : selected
            ? 'bg-secondary-container text-on-secondary-container'
            : 'bg-surface-container-lowest dark:bg-surface-container',
      )}
    >
      <button
        type="button"
        aria-pressed={selected}
        disabled={disabled}
        onClick={onSelect}
        className={cn(
          'flex flex-col items-center gap-1.5 px-2 pt-4 pb-3 outline-none',
          'focus-visible:ring-primary focus-visible:ring-2 focus-visible:ring-inset',
        )}
      >
        <span className="text-sm leading-5 font-semibold">{label}</span>

        {presetIcon ? (
          <IconPlate
            bar={presetIcon.bar}
            splitBar={presetIcon.split?.bar}
            className="size-15 sm:size-19"
            icon={<img src={presetIcon.src} alt="" className="size-8" />}
            splitIcon={
              presetIcon.split && (
                <img src={presetIcon.split.src} alt="" className="size-8" />
              )
            }
          />
        ) : (
          <IconPlate
            className="size-15 sm:size-19"
            icon={
              <motion.span
                // A new revision remounts the icon so a replacement pops into place.
                key={revision}
                initial={
                  revision > 0 && !reducedMotion
                    ? { scale: 0.5, opacity: 0 }
                    : false
                }
                animate={{ scale: 1, opacity: 1 }}
                transition={transition}
                className="flex size-8 items-center justify-center"
              >
                <store.Image
                  className="size-8"
                  mode={mode}
                  version={revision}
                />
              </motion.span>
            }
          />
        )}

        {status && (
          <span
            className={cn(
              'rounded-small px-2.5 py-0.5 text-xs font-medium',
              isDropTarget
                ? 'text-on-primary-container'
                : 'bg-surface-container-high text-on-surface-variant',
            )}
          >
            {status}
          </span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {editable && (
          <motion.div
            key="actions"
            initial={reducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reducedMotion ? undefined : { height: 0, opacity: 0 }}
            transition={transition}
            className="overflow-hidden"
          >
            <div className="flex items-center justify-center gap-1 px-2 pb-3">
              <Button
                variant="basic"
                className={cn(
                  'min-h-8 min-w-0 flex-1 gap-1 px-2 py-1.5 text-xs leading-tight whitespace-normal',
                  'flex items-center justify-center',
                )}
                disabled={disabled}
                onClick={onUpload}
              >
                <UploadRounded className="size-4 shrink-0" />

                <span>{m.settings_nyanpasu_tray_icon_upload()}</span>
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pending && (
          <motion.div
            data-slot="tray-icon-slot-mask"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reducedMotion ? { duration: 0 } : undefined}
            className="bg-primary/10 absolute inset-0 z-10 flex items-center justify-center backdrop-blur-sm"
          >
            <CircularProgress className="size-8" indeterminate />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

export const TrayIconEditor = ({
  editable,
  activePreset,
  library,
  modeLabels,
  pendingMode,
  busy,
  revisions,
  onAssign,
  onUpload,
}: {
  // Only the custom mode may replace icons; presets just display them.
  editable: boolean
  activePreset?: IconSetPreset
  library: TrayIconLibraryItem[]
  modeLabels: Record<TrayIconStateMode, string>
  pendingMode?: TrayIconStateMode
  busy: boolean
  revisions: Record<TrayIconStateMode, number>
  onAssign: (mode: TrayIconStateMode, iconId: string) => void
  onUpload: (mode: TrayIconStateMode) => void
}) => {
  const reducedMotion = useReducedMotion()

  const store = useIconSetStore()

  // The slot that the click and Enter paths apply an icon to.
  const { selectedState: target, selectState } = useIconSetSelection()

  return (
    <DragDropProvider
      sensors={SENSORS}
      onDragEnd={(event) => {
        // Cancelling, or dropping outside every slot, writes nothing.
        if (event.canceled) return

        const { source, target: slot } = event.operation
        if (!source || !slot) return

        onAssign(slot.id as TrayIconStateMode, String(source.id))
      }}
    >
      <div data-slot="tray-icon-states" className="flex flex-col">
        <SettingsLabel className="flex flex-wrap items-baseline justify-between gap-x-3">
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={editable ? 'custom' : 'preset'}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.15 }}
              className="font-semibold"
            >
              {editable
                ? m.settings_nyanpasu_tray_icon_custom_title()
                : m.settings_nyanpasu_tray_icon_states_title()}
            </motion.span>
          </AnimatePresence>

          <span className="text-on-surface-variant text-xs">
            {editable
              ? m.settings_nyanpasu_tray_icon_custom_hint()
              : m.settings_nyanpasu_tray_icon_states_hint()}
          </span>
        </SettingsLabel>

        <div
          data-slot="tray-icon-slots"
          className={slotGridVariants({ count: store.modes.length as 3 | 4 })}
        >
          {store.modes.map((mode) => (
            <StateSlot
              key={mode}
              mode={mode}
              label={modeLabels[mode]}
              count={store.modes.length}
              editable={editable}
              preset={activePreset}
              selected={target === mode}
              pending={pendingMode === mode}
              disabled={busy}
              revision={revisions[mode]}
              onSelect={() => selectState(mode)}
              onUpload={() => onUpload(mode)}
            />
          ))}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {editable && (
          <motion.div
            key="library"
            initial={reducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reducedMotion ? undefined : { height: 0, opacity: 0 }}
            transition={reducedMotion ? { duration: 0 } : SPRING}
            className="overflow-hidden"
          >
            <div
              data-slot="tray-icon-library"
              role="group"
              aria-label={m.settings_nyanpasu_tray_icon_library()}
              aria-description={m.settings_nyanpasu_tray_icon_drag_instructions()}
              className="flex flex-col"
            >
              <SettingsLabel className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold">
                  {m.settings_nyanpasu_tray_icon_library()}
                </span>

                <span className="text-on-surface-variant text-xs">
                  {m.settings_nyanpasu_tray_icon_library_hint({
                    state: modeLabels[target],
                  })}
                </span>
              </SettingsLabel>

              <div className="flex flex-col gap-2">
                {ICON_LIBRARY_GROUPS.map(({ id, title }) => (
                  <div
                    key={id}
                    data-slot="tray-icon-library-group"
                    data-group={id}
                    className={cn(
                      'rounded-extra-large flex flex-col gap-1 p-3',
                      'bg-surface-container-lowest dark:bg-surface-container',
                    )}
                  >
                    <span className="text-on-surface-variant px-1.5 text-xs font-semibold">
                      {title()}
                    </span>

                    <div className="flex flex-wrap gap-1">
                      {library
                        .filter((item) => item.group === id)
                        .map((item) => (
                          <LibraryIcon
                            key={item.id}
                            item={item}
                            disabled={busy}
                            onApply={() => onAssign(target, item.id)}
                          />
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <DragOverlay
        dropAnimation={
          reducedMotion ? null : { duration: 200, easing: 'ease-out' }
        }
      >
        {(source) => {
          const item = library.find(({ id }) => id === source.id)

          return (
            <motion.div
              data-slot="tray-icon-drag-overlay"
              initial={reducedMotion ? false : { scale: 1 }}
              animate={{
                scale: reducedMotion ? 1 : 1.18,
                rotate: reducedMotion ? 0 : -4,
              }}
              transition={reducedMotion ? { duration: 0 } : SPRING}
              className="bg-primary-container rounded-large cursor-grabbing p-3 shadow-lg"
            >
              {item && (
                <img
                  src={item.src}
                  alt=""
                  draggable={false}
                  className="size-9 object-contain"
                />
              )}
            </motion.div>
          )
        }}
      </DragOverlay>
    </DragDropProvider>
  )
}
