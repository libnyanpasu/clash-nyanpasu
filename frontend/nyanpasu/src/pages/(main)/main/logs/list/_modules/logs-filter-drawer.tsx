import ArrowBackRounded from '~icons/material-symbols/arrow-back-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import ContentCopyRounded from '~icons/material-symbols/content-copy-rounded'
import DeleteSweepRounded from '~icons/material-symbols/delete-sweep-rounded'
import DescriptionRounded from '~icons/material-symbols/description-rounded'
import FilterListRounded from '~icons/material-symbols/filter-list-rounded'
import FolderOpenRounded from '~icons/material-symbols/folder-open-rounded'
import RefreshRounded from '~icons/material-symbols/refresh-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useBackGestureLayer } from '@nyanpasu/ui/back-gesture'
import { Button } from '@nyanpasu/ui/button'
import {
  Drawer,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
} from '@nyanpasu/ui/drawer'
import { ItemAction, ItemGroup } from '@nyanpasu/ui/item-group'
import { RadioCard, RadioGroup } from '@nyanpasu/ui/radio-group'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { useCapabilities } from '@/components/auth/capabilities'
import { keepReturn } from '@/components/router/cross-navigation'
import { m } from '@/paraglide/messages'
import { getRuntime, hasDesktopNativeBridge } from '@/services/runtime'
import { writeClipboardText } from '@/utils/clipboard'
import { useQueryApi } from '@nyanpasu/query'
import { M3E_MOTION } from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { LOG_LEVELS, logLevelLabel } from '../../_modules/consts'
import { logTabLabel, type LogsTab } from '../../_modules/log-sources'
import { filterHeadingVariants } from '../../../_modules/filter-drawer'
import { Route as LogsRoute } from '../../route'
import {
  formatFilterSummary,
  LogFilterFields,
  NO_LOG_FILE_FILTER,
  type LogStreamChannel,
} from './log-filter-fields'
import { useLogsChrome, type LogsFileToolsData } from './logs-chrome'
import { formatLogFileMeta } from './process-output'

type DrawerPane = 'root' | 'files' | 'filter'

function DrawerSubHeader({
  title,
  subtitle,
  onBack,
}: {
  title: string
  subtitle?: string
  onBack: () => void
}) {
  return (
    <div className="flex min-h-12 shrink-0 items-center gap-1 px-2">
      <Button
        icon
        variant="basic"
        className="text-on-surface size-12 shrink-0"
        aria-label={m.navigation_return_to({ page: m.logs_filters() })}
        onClick={onBack}
      >
        <ArrowBackRounded aria-hidden className="size-5.5" />
      </Button>
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 className="text-on-surface truncate text-base font-semibold">
          {title}
        </h2>
        {subtitle && (
          <span className="text-on-surface-variant truncate text-xs">
            {subtitle}
          </span>
        )}
      </div>
    </div>
  )
}

function DrawerFilesPane({
  tools,
  onBack,
}: {
  tools: LogsFileToolsData
  onBack: () => void
}) {
  const api = useQueryApi()
  const { canCall } = useCapabilities()
  const [dirError, setDirError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const latest = tools.isProcess ? tools.processInfo?.files[0] : undefined
  const rotated = tools.isProcess
    ? (tools.processInfo?.files.slice(1) ?? [])
    : tools.files
  const location =
    tools.isProcess && tools.processInfo
      ? tools.processInfo.service
        ? m.logs_process_service()
        : m.logs_process_local()
      : undefined
  const currentMeta = latest
    ? [latest.name, formatLogFileMeta(latest)].filter(Boolean).join(' · ')
    : undefined

  const canRefresh = Boolean(tools.isProcess && tools.file)
  const canOpenDir = Boolean(
    tools.isProcess &&
    tools.processInfo &&
    !tools.processInfo.service &&
    hasDesktopNativeBridge(getRuntime()) &&
    canCall('open_core_logs_dir'),
  )
  const serviceDirectory =
    tools.isProcess && tools.processInfo?.service
      ? tools.processInfo.directory
      : null
  const hasDiagnostics =
    Boolean(tools.partial) ||
    (tools.malformed && tools.malformed !== '0') ||
    (tools.truncated && tools.truncated !== '0') ||
    Boolean(
      tools.isProcess &&
      tools.processInfo?.service &&
      tools.processInfo.supported,
    )

  return (
    <div
      data-slot="logs-drawer-files-pane"
      className="flex flex-col gap-2 pb-5"
    >
      <DrawerSubHeader
        title={m.logs_file_label()}
        subtitle={location}
        onBack={onBack}
      />

      <RadioGroup
        className="gap-1 px-3"
        aria-label={m.logs_file_label()}
        value={tools.file ?? ''}
        onValueChange={(next) => {
          tools.onSelectFile(next || null)
          onBack()
        }}
      >
        <RadioCard
          variant="tile"
          value=""
          icon={
            tools.file === null ? (
              <CheckRounded className="text-primary size-5" />
            ) : (
              <span className="size-5" />
            )
          }
          title={m.logs_current_file()}
          description={currentMeta}
          className="min-h-14"
        />

        {rotated.map((entry) => (
          <RadioCard
            key={entry.id}
            variant="tile"
            value={entry.id}
            icon={
              tools.file === entry.id ? (
                <CheckRounded className="text-primary size-5" />
              ) : (
                <span className="size-5" />
              )
            }
            title={entry.name}
            description={formatLogFileMeta(entry) || undefined}
            className="min-h-14"
          />
        ))}
      </RadioGroup>

      {(canRefresh || canOpenDir || serviceDirectory) && (
        <div className="px-3 pt-1">
          <ItemGroup>
            {canRefresh && (
              <ItemAction
                leading={<RefreshRounded />}
                title={m.logs_process_refresh()}
                showChevron={false}
                className="min-h-12 py-2.5"
                onClick={() => {
                  tools.onRefresh()
                  onBack()
                }}
              />
            )}

            {canOpenDir && (
              <ItemAction
                leading={<FolderOpenRounded />}
                title={m.logs_process_open()}
                showChevron={false}
                className="min-h-12 py-2.5"
                onClick={async () => {
                  try {
                    await api.openCoreLogsDir()
                    setDirError(null)
                  } catch {
                    setDirError(m.logs_process_open_error())
                  }
                }}
              />
            )}

            {serviceDirectory && (
              <ItemAction
                leading={copied ? <CheckRounded /> : <ContentCopyRounded />}
                title={
                  copied
                    ? m.logs_copied()
                    : m.settings_storage_location_copy_path()
                }
                showChevron={false}
                className="min-h-12 py-2.5"
                onClick={async () => {
                  try {
                    await writeClipboardText(serviceDirectory)
                    setDirError(null)
                    setCopied(true)
                    window.setTimeout(() => setCopied(false), 1800)
                  } catch {
                    setDirError(serviceDirectory)
                  }
                }}
              />
            )}
          </ItemGroup>
        </div>
      )}

      {dirError && (
        <p role="alert" className="text-error px-4 text-xs break-all">
          {dirError}
        </p>
      )}

      {hasDiagnostics && (
        <div className="text-on-surface-variant flex flex-col gap-1 px-4 pt-1 text-xs leading-relaxed">
          {tools.partial && <p>{m.logs_partial_coverage()}</p>}
          {((tools.malformed && tools.malformed !== '0') ||
            (tools.truncated && tools.truncated !== '0')) && (
            <p>
              {m.logs_parse_diagnostics({
                malformed: tools.malformed ?? '0',
                truncated: tools.truncated ?? '0',
              })}
            </p>
          )}
          {tools.isProcess &&
            tools.processInfo?.service &&
            tools.processInfo.supported && <p>{m.logs_process_protected()}</p>}
        </div>
      )}
    </div>
  )
}

function DrawerFilterPane({
  tools,
  onBack,
}: {
  tools: LogsFileToolsData
  onBack: () => void
}) {
  const [draft, setDraft] = useState(tools.appliedFilter)

  const title = tools.isProcess
    ? m.logs_filter_channel_target_time()
    : m.logs_filter_target_time()

  const channelChoices: readonly {
    value: 'all' | LogStreamChannel
    label: string
  }[] = [
    { value: 'all', label: m.logs_channels_all() },
    { value: 'stderr', label: 'stderr' },
    { value: 'stdout', label: 'stdout' },
  ]

  return (
    <div
      data-slot="logs-drawer-filter-pane"
      className="flex flex-col gap-2 pb-5"
    >
      <DrawerSubHeader title={title} onBack={onBack} />

      <form
        data-slot="logs-file-filter-form"
        className="flex flex-col gap-4 px-4 pt-1"
        onSubmit={(event) => {
          event.preventDefault()
          tools.onApplyFilter(draft)
          onBack()
        }}
      >
        {tools.isProcess && (
          <div className="flex flex-col gap-1.5">
            <span className="text-on-surface-variant text-xs font-medium">
              {m.logs_channel()}
            </span>
            <RadioGroup
              aria-label={m.logs_channel()}
              value={tools.stream ?? 'all'}
              className="grid grid-cols-3 gap-1"
              onValueChange={(value) => {
                const next =
                  value === 'stderr' || value === 'stdout' ? value : undefined
                tools.onStreamChange(next)
              }}
            >
              {channelChoices.map((choice) => (
                <RadioCard
                  key={choice.value}
                  variant="tile"
                  value={choice.value}
                  title={choice.label}
                  className="justify-center text-center [&>span]:items-center"
                />
              ))}
            </RadioGroup>
          </div>
        )}

        <LogFilterFields draft={draft} onDraftChange={setDraft} />

        <div className="flex justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="basic"
            className="h-12"
            onClick={() => {
              setDraft(NO_LOG_FILE_FILTER)
              tools.onApplyFilter(NO_LOG_FILE_FILTER)
              if (tools.isProcess) tools.onStreamChange(undefined)
            }}
          >
            {m.common_reset()}
          </Button>

          <Button type="submit" variant="flat" className="h-12">
            {m.common_apply()}
          </Button>
        </div>
      </form>
    </div>
  )
}

/**
 * The logs' source, level, file, and filter drawer below the desktop layout.
 * Mounted outside whatever a source change remounts so switching sources never
 * closes or flashes the sheet.
 */
export default function LogsFilterDrawer({
  tab,
  showLogbook,
  showFiles,
  open,
  onOpenChange,
  onClosed,
}: {
  tab: LogsTab
  showLogbook: boolean
  showFiles: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onClosed: () => void
}) {
  const reducedMotion = Boolean(useReducedMotion())
  const { level } = LogsRoute.useSearch()
  const navigate = LogsRoute.useNavigate()
  const chrome = useLogsChrome()

  const [pane, setPane] = useState<DrawerPane>('root')
  const [direction, setDirection] = useState<1 | -1>(1)
  const [paneHeight, setPaneHeight] = useState<number | null>(null)
  const [animatingPane, setAnimatingPane] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement | null>(null)

  const fileTools = chrome.tools?.kind === 'file' ? chrome.tools : null
  const hasFileTools = fileTools !== null
  const logbookTools = chrome.tools?.kind === 'logbook' ? chrome.tools : null
  const activePane: DrawerPane =
    pane !== 'root' && !hasFileTools ? 'root' : pane

  const goTo = (next: DrawerPane) => {
    setDirection(next === 'root' ? -1 : 1)
    setPane(next)
  }

  useEffect(() => {
    if (open) {
      setPane('root')
      setDirection(1)
    }
  }, [open])

  // Sub-pages intercept predictive back so the gesture returns to the root
  // before dismissing the drawer.
  useBackGestureLayer(open && activePane !== 'root', {
    commit: () => {},
  })

  useLayoutEffect(() => {
    const node = measureRef.current
    if (!node) return

    const update = () => {
      const maxHeight = Math.floor(window.innerHeight * 0.85 - 40)
      const next = Math.min(
        Math.ceil(node.getBoundingClientRect().height),
        Math.max(120, maxHeight),
      )
      if (next > 0)
        setPaneHeight((current) => (current === next ? current : next))
    }
    update()

    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [activePane, tab, hasFileTools, open])

  // Place Meow Logbook last in the 2-column grid so an odd 5th tile spans
  // the full row cleanly for its longer label.
  const sourceTiles: readonly LogsTab[] = [
    'core',
    ...(showFiles ? (['process', 'app', 'service'] as const) : []),
    ...(showLogbook ? (['logbook'] as const) : []),
  ]

  const availableFiles = fileTools
    ? fileTools.isProcess
      ? (fileTools.processInfo?.files ?? [])
      : fileTools.files
    : []
  const fileName = fileTools
    ? fileTools.file
      ? (availableFiles.find((entry) => entry.id === fileTools.file)?.name ??
        fileTools.file)
      : m.logs_current_file()
    : ''

  const filterTitle = fileTools?.isProcess
    ? m.logs_filter_channel_target_time()
    : m.logs_filter_target_time()
  const filterSummary = fileTools
    ? formatFilterSummary({
        isProcess: fileTools.isProcess,
        stream: fileTools.stream,
        applied: fileTools.appliedFilter,
      })
    : m.logs_filter_none()

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent
        ref={contentRef}
        aria-describedby={undefined}
        className="max-h-[85dvh] max-w-120 pb-(--safe-area-bottom,0px)"
        onInteractOutside={(event) => {
          if (
            event.target instanceof Element &&
            (contentRef.current?.contains(event.target) ||
              event.target.closest('[data-slot="date-picker-popover"]'))
          ) {
            event.preventDefault()
          }
        }}
        onEscapeKeyDown={(event) => {
          if (document.querySelector('[data-slot="date-picker-popover"]')) {
            event.preventDefault()
            return
          }
          if (activePane !== 'root') {
            event.preventDefault()
            goTo('root')
          }
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onClosed()
        }}
      >
        <DrawerHandle />

        <DrawerTitle className="sr-only">{m.logs_filters()}</DrawerTitle>

        <motion.div
          className={cn(
            'relative min-h-0 w-full',
            animatingPane && 'overflow-hidden',
          )}
          style={{ maxHeight: 'calc(85dvh - 2.5rem)' }}
          initial={false}
          animate={paneHeight != null ? { height: paneHeight } : undefined}
          onAnimationStart={() => setAnimatingPane(true)}
          onAnimationComplete={() => setAnimatingPane(false)}
          transition={
            reducedMotion
              ? M3E_MOTION.instant
              : M3E_MOTION.expressive.defaultSpatial
          }
        >
          <ScrollArea
            className="h-full max-h-[calc(85dvh-2.5rem)] w-full"
            data-slot="logs-filter-scroll-area"
          >
            <AnimatePresence
              initial={false}
              mode="popLayout"
              custom={direction}
            >
              <motion.div
                key={activePane}
                ref={measureRef}
                custom={direction}
                initial={
                  reducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: direction * 48 }
                }
                animate={reducedMotion ? { opacity: 1 } : { opacity: 1, x: 0 }}
                exit={
                  reducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, x: direction * -48 }
                }
                transition={
                  reducedMotion
                    ? { opacity: M3E_MOTION.expressive.fastEffects }
                    : {
                        x: M3E_MOTION.expressive.defaultSpatial,
                        opacity: M3E_MOTION.expressive.defaultEffects,
                      }
                }
              >
                {activePane === 'root' && (
                  <div
                    data-slot="logs-drawer-root-pane"
                    className="flex flex-col gap-4 px-4 pt-1 pb-5"
                  >
                    {(showLogbook || showFiles) && (
                      <section className="flex flex-col gap-2">
                        <h3 className={cn(filterHeadingVariants(), 'px-0')}>
                          {m.logs_source_label()}
                        </h3>

                        <RadioGroup
                          aria-label={m.logs_source_label()}
                          value={tab}
                          className="grid grid-cols-2 gap-1"
                          onValueChange={(next) => {
                            const picked = sourceTiles.find(
                              (item) => item === next,
                            )
                            if (!picked) return

                            navigate({
                              to: '/main/logs/list',
                              search: (previous) => ({
                                ...previous,
                                source: picked === 'process' ? 'core' : picked,
                                view:
                                  picked === 'process' ? 'process' : undefined,
                                stream: undefined,
                                at: undefined,
                              }),
                              state: keepReturn,
                            })
                          }}
                        >
                          {sourceTiles.map((item) => (
                            <RadioCard
                              key={item}
                              variant="tile"
                              value={item}
                              title={logTabLabel(item)}
                              className="last:odd:col-span-2"
                            />
                          ))}
                        </RadioGroup>
                      </section>
                    )}

                    {tab === 'logbook' && logbookTools ? (
                      <section className="flex flex-col gap-2">
                        <h3 className={cn(filterHeadingVariants(), 'px-0')}>
                          {m.logs_logbook_event_type()}
                        </h3>

                        <RadioGroup
                          orientation="horizontal"
                          aria-label={m.logs_logbook_event_type()}
                          value={logbookTools.eventKind}
                          className="-mx-4 [scrollbar-width:none] flex-nowrap gap-2 overflow-x-auto px-4"
                          onValueChange={(value) =>
                            logbookTools.onEventKindChange(value)
                          }
                        >
                          <RadioCard
                            variant="tile"
                            value="all"
                            title={m.logs_logbook_all_events()}
                            className="h-10 min-h-10 w-auto shrink-0 rounded-full px-4 py-0 whitespace-nowrap"
                          />
                          {logbookTools.categories.map((category) => (
                            <RadioCard
                              key={category}
                              variant="tile"
                              value={category}
                              title={category}
                              className="h-10 min-h-10 w-auto shrink-0 rounded-full px-4 py-0 whitespace-nowrap"
                            />
                          ))}
                        </RadioGroup>
                      </section>
                    ) : (
                      tab !== 'logbook' && (
                        <section className="flex flex-col gap-2">
                          <h3 className={cn(filterHeadingVariants(), 'px-0')}>
                            {m.logs_level_sidebar()}
                          </h3>

                          <RadioGroup
                            orientation="horizontal"
                            aria-label={m.logs_level_sidebar()}
                            value={level ?? ''}
                            className="-mx-4 [scrollbar-width:none] flex-nowrap gap-2 overflow-x-auto px-4"
                            onValueChange={(next) =>
                              navigate({
                                to: '/main/logs/list',
                                search: (previous) => ({
                                  ...previous,
                                  level: LOG_LEVELS.find(
                                    (candidate) => candidate === next,
                                  ),
                                }),
                                state: keepReturn,
                              })
                            }
                          >
                            <RadioCard
                              variant="tile"
                              value=""
                              title={m.logs_all_levels()}
                              className="h-10 min-h-10 w-auto shrink-0 rounded-full px-4 py-0 whitespace-nowrap"
                            />
                            {LOG_LEVELS.map((value) => (
                              <RadioCard
                                key={value}
                                variant="tile"
                                value={value}
                                title={logLevelLabel(value)}
                                className="h-10 min-h-10 w-auto shrink-0 rounded-full px-4 py-0 whitespace-nowrap"
                              />
                            ))}
                          </RadioGroup>
                        </section>
                      )
                    )}

                    <AnimatePresence initial={false}>
                      {fileTools && (
                        <motion.div
                          key="file-rows"
                          className="overflow-hidden"
                          initial={
                            reducedMotion
                              ? { opacity: 0, height: 'auto' }
                              : { opacity: 0, height: 0 }
                          }
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, height: 0 }
                          }
                          transition={
                            reducedMotion
                              ? { opacity: M3E_MOTION.expressive.fastEffects }
                              : {
                                  height: M3E_MOTION.expressive.defaultSpatial,
                                  opacity: M3E_MOTION.expressive.defaultEffects,
                                }
                          }
                        >
                          <ItemGroup>
                            <ItemAction
                              leading={<DescriptionRounded />}
                              title={m.logs_file_label()}
                              description={fileName}
                              className="min-h-15 py-2.5 [&_[data-slot=item-description]]:truncate"
                              onClick={() => goTo('files')}
                            />

                            <ItemAction
                              leading={<FilterListRounded />}
                              title={filterTitle}
                              description={filterSummary}
                              className="min-h-15 py-2.5 [&_[data-slot=item-description]]:truncate"
                              onClick={() => goTo('filter')}
                            />
                          </ItemGroup>
                        </motion.div>
                      )}
                    </AnimatePresence>

                    <Button
                      variant="basic"
                      disabled={chrome.clear.disabled}
                      className={cn(
                        'bg-surface-container-lowest dark:bg-surface-container text-on-surface',
                        'hover:bg-surface-container-high',
                        'h-12 w-full rounded-full font-semibold',
                      )}
                      onClick={() => {
                        chrome.clear.onClick()
                        onOpenChange(false)
                      }}
                    >
                      <DeleteSweepRounded aria-hidden className="size-5" />
                      <span>{chrome.clear.label}</span>
                    </Button>
                  </div>
                )}

                {activePane === 'files' && fileTools && (
                  <DrawerFilesPane
                    tools={fileTools}
                    onBack={() => goTo('root')}
                  />
                )}

                {activePane === 'filter' && fileTools && (
                  <DrawerFilterPane
                    tools={fileTools}
                    onBack={() => goTo('root')}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </ScrollArea>
        </motion.div>
      </DrawerContent>
    </Drawer>
  )
}
