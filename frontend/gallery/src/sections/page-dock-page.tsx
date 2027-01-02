import ArrowBackRounded from '~icons/material-symbols/arrow-back-rounded'
import ArrowDownwardRounded from '~icons/material-symbols/arrow-downward-rounded'
import ArrowDropDownRounded from '~icons/material-symbols/arrow-drop-down-rounded'
import ArrowForwardRounded from '~icons/material-symbols/arrow-forward-rounded'
import CheckRounded from '~icons/material-symbols/check-rounded'
import DeleteSweepRounded from '~icons/material-symbols/delete-sweep-rounded'
import DescriptionRounded from '~icons/material-symbols/description-rounded'
import ErrorOutlineRounded from '~icons/material-symbols/error-outline-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import FilterListRounded from '~icons/material-symbols/filter-list-rounded'
import FolderOpenRounded from '~icons/material-symbols/folder-open-rounded'
import SearchRounded from '~icons/material-symbols/search-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'
import {
  Button,
  CircularProgress,
  Drawer,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  GlassControlGroup,
  Input,
  ItemAction,
  ItemGroup,
  M3E_MOTION,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioCard,
  RadioGroup,
  ScrollArea,
  SearchField,
  SegmentedButton,
  SegmentedButtonItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { PageHeader, SpecimenCard } from '../studio/stage'

type DockSource = 'core' | 'process' | 'logbook' | 'app' | 'service'
type DockScene = 'normal' | 'loading' | 'error-rows' | 'error-empty' | 'history'
type DrawerPane = 'root' | 'files' | 'filter'

const SOURCES: readonly { id: DockSource; label: string }[] = [
  { id: 'core', label: 'Core' },
  { id: 'process', label: 'Process output' },
  { id: 'logbook', label: 'Meow Logbook' },
  { id: 'app', label: 'App' },
  { id: 'service', label: 'Service' },
]

const COMPACT_SOURCES: readonly { id: DockSource; label: string }[] = [
  { id: 'core', label: 'Core' },
  { id: 'process', label: 'Process output' },
  { id: 'app', label: 'App' },
  { id: 'service', label: 'Service' },
  { id: 'logbook', label: 'Meow Logbook' },
]

const LEVELS = ['All levels', 'Trace', 'Debug', 'Info', 'Warning', 'Error']

const SAMPLE_FILES = [
  {
    id: 'current',
    label: 'Current file (follow rotation)',
    meta: 'core-000195.jsonl · 1.2 MiB',
  },
  { id: 'core-000194.jsonl', label: 'core-000194.jsonl', meta: '8.0 MiB' },
  { id: 'core-000193.jsonl', label: 'core-000193.jsonl', meta: '8.0 MiB' },
]

const SAMPLE_ROWS = [
  {
    time: '08:51:44',
    level: 'WARN',
    stderr: true,
    msg: '[TUN] default interface changed by monitor, => wlan0',
  },
  {
    time: '08:51:48',
    level: 'INFO',
    stderr: false,
    msg: 'RESTful API listening at: 127.0.0.1:9090',
  },
  {
    time: '08:51:55',
    level: 'INFO',
    stderr: false,
    msg: 'Geodata Loader mode: memconservative',
  },
  {
    time: '08:52:02',
    level: 'ERROR',
    stderr: true,
    msg: 'Start Mixed(http+socks) server error: bind: address already in use',
  },
]

function DesktopDockSpecimen() {
  const reducedMotion = Boolean(useReducedMotion())
  const [source, setSource] = useState<DockSource>('process')
  const [scene, setScene] = useState<DockScene>('normal')
  const [narrow, setNarrow] = useState(false)
  const [query, setQuery] = useState('')
  const [file, setFile] = useState('current')
  const [channel, setChannel] = useState<'all' | 'stderr' | 'stdout'>('all')
  const [target, setTarget] = useState('')
  const [eventKind, setEventKind] = useState('all')
  const [filterOpen, setFilterOpen] = useState(false)

  const isProcess = source === 'process'
  const isLogbook = source === 'logbook'
  const hasFileTools =
    (source === 'process' || source === 'app' || source === 'service') &&
    scene !== 'error-empty'
  const showTools = hasFileTools || isLogbook
  const showFollow = scene === 'history'
  const loading = scene === 'loading'
  const errorChip = scene === 'error-rows'
  const errorEmpty = scene === 'error-empty'
  const filterActive = (isProcess && channel !== 'all') || Boolean(target)
  const fileLabel = file === 'current' ? 'Current file' : file

  return (
    <SpecimenCard
      title="Single-Row Desktop Dock"
      description="Switch sources, states, and width. The source tabs and clear button stay pinned at the trailing end while tools, follow-latest, and error status animate leftward and SearchField absorbs every width change."
      allowSurfaceSwitch={false}
      controls={
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ['normal', 'Normal'],
              ['loading', 'Loading (>400ms)'],
              ['error-rows', 'Error (with rows)'],
              ['error-empty', 'Error (empty)'],
              ['history', 'History (12 unseen)'],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              size="xs"
              variant={scene === id ? 'tonal' : 'basic'}
              aria-pressed={scene === id}
              onClick={() => setScene(id)}
            >
              {label}
            </Button>
          ))}

          <Button
            size="xs"
            variant={narrow ? 'tonal' : 'basic'}
            aria-pressed={narrow}
            onClick={() => setNarrow((current) => !current)}
          >
            {narrow ? 'Narrow dock (800px)' : 'Wide dock (1020px)'}
          </Button>
        </div>
      }
    >
      <div className="overflow-x-auto pb-1">
        <div
          style={{ width: narrow ? 800 : 1020 }}
          className="bg-surface-container-low dark:bg-surface border-outline-variant/40 rounded-extra-large relative mx-auto flex h-90 max-w-full flex-col overflow-hidden border transition-[width] duration-300 motion-reduce:transition-none"
        >
          {errorEmpty ? (
            <div className="flex flex-1 items-center justify-center p-6 pb-20">
              <EmptyState
                icon={ErrorOutlineRounded}
                message={
                  <span className="text-on-surface text-base font-semibold">
                    Log source unavailable
                  </span>
                }
                description="For service logs, check that the service is running."
              >
                <Button variant="tonal" onClick={() => setScene('normal')}>
                  Retry
                </Button>
              </EmptyState>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto pb-16">
              {SAMPLE_ROWS.map((row) => (
                <div
                  key={row.time}
                  className={cn(
                    'border-outline-variant/40 border-b px-4 py-2.5 text-sm',
                    row.stderr && isProcess && 'bg-error-container/20',
                  )}
                >
                  <div className="text-on-surface-variant mb-1 flex items-center gap-2 font-mono text-xs">
                    <span>2027-01-02 {row.time}</span>
                    <span className="bg-primary-container text-on-primary-container rounded-small px-1.5 py-0.5 font-sans text-[11px] font-semibold">
                      {row.level}
                    </span>
                    {row.stderr && isProcess && (
                      <span className="bg-error-container text-on-error-container rounded-small px-1.5 py-0.5 text-[11px] font-semibold">
                        STDERR
                      </span>
                    )}
                  </div>
                  <div className="text-on-surface font-mono text-xs">
                    {row.msg}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div
            data-slot="gallery-page-dock"
            className="@container/dock pointer-events-none absolute inset-x-3 bottom-2 z-20"
          >
            <div className="pointer-events-auto flex min-w-0 flex-nowrap items-center gap-0">
              {isLogbook ? (
                <div className="min-w-0 flex-1" aria-hidden />
              ) : (
                <SearchField
                  variant="glass"
                  className="@container/field min-w-0 flex-1"
                  value={query}
                  onValueChange={setQuery}
                  placeholder="Filter message or target (literal text)"
                  clearLabel="Clear"
                  leading={
                    <span
                      className="relative grid size-5 place-items-center"
                      title={
                        loading ? 'Loading logs… 1.2 / 8.0 MiB' : undefined
                      }
                    >
                      {loading ? (
                        <CircularProgress
                          indeterminate
                          size="sm"
                          showTrack={false}
                          className="size-5"
                          aria-hidden
                        />
                      ) : (
                        <SearchRounded
                          aria-hidden
                          className="text-on-surface-variant size-5"
                        />
                      )}
                    </span>
                  }
                  trailing={
                    <AnimatePresence initial={false}>
                      {errorChip && (
                        <motion.div
                          key="err"
                          className="flex shrink-0 items-center overflow-hidden"
                          initial={
                            reducedMotion
                              ? { opacity: 0, width: 'auto' }
                              : { opacity: 0, width: 0 }
                          }
                          animate={{ opacity: 1, width: 'auto' }}
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, width: 0 }
                          }
                          transition={
                            reducedMotion
                              ? { opacity: M3E_MOTION.expressive.fastEffects }
                              : {
                                  width: M3E_MOTION.expressive.defaultSpatial,
                                  opacity: M3E_MOTION.expressive.defaultEffects,
                                }
                          }
                        >
                          <div
                            role="status"
                            title="Log source unavailable. For service logs, check that the service is running."
                            className="bg-error-container text-on-error-container flex h-9 items-center gap-2 rounded-full pr-0.5 pl-2.5 text-xs whitespace-nowrap"
                          >
                            <ErrorRounded
                              aria-hidden
                              className="size-4.5 shrink-0"
                            />
                            <span className="@max-[330px]/field:hidden">
                              Log source unavailable
                            </span>
                            <Button
                              size="xs"
                              variant="basic"
                              className="bg-on-error-container text-error-container hover:bg-on-error-container h-8 min-w-0 rounded-full px-3 text-xs font-semibold"
                              onClick={() => setScene('normal')}
                            >
                              Retry
                            </Button>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  }
                />
              )}

              <AnimatePresence initial={false}>
                {showTools && (
                  <motion.div
                    key={isLogbook ? 'logbook' : 'file'}
                    className="-mr-2 flex shrink-0 items-center overflow-x-clip overflow-y-visible px-2"
                    initial={
                      reducedMotion
                        ? { opacity: 0, width: 'auto', marginLeft: 0 }
                        : { opacity: 0, width: 16, marginLeft: -8 }
                    }
                    animate={{ opacity: 1, width: 'auto', marginLeft: 0 }}
                    exit={
                      reducedMotion
                        ? { opacity: 0 }
                        : { opacity: 0, width: 16, marginLeft: -8 }
                    }
                    transition={
                      reducedMotion
                        ? { opacity: M3E_MOTION.expressive.fastEffects }
                        : {
                            width: M3E_MOTION.expressive.defaultSpatial,
                            marginLeft: M3E_MOTION.expressive.defaultSpatial,
                            opacity: M3E_MOTION.expressive.defaultEffects,
                          }
                    }
                  >
                    <GlassControlGroup className="h-11 shrink-0">
                      {isLogbook ? (
                        <>
                          <Select
                            variant="chip"
                            value={eventKind}
                            onValueChange={setEventKind}
                          >
                            <SelectTrigger
                              aria-label="Event category"
                              className="h-9 border-0 bg-transparent px-3 text-xs shadow-none"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="all">All events</SelectItem>
                              <SelectItem value="engine">engine</SelectItem>
                              <SelectItem value="config">config</SelectItem>
                            </SelectContent>
                          </Select>
                          <Button
                            icon
                            variant="basic"
                            disabled
                            aria-label="Newer records"
                            title="Newer records"
                            className="size-9 shrink-0"
                          >
                            <ArrowBackRounded className="size-4.5" />
                          </Button>
                          <Button
                            icon
                            variant="basic"
                            aria-label="Load earlier records"
                            title="Load earlier records"
                            className="size-9 shrink-0"
                          >
                            <ArrowForwardRounded className="size-4.5" />
                          </Button>
                        </>
                      ) : (
                        <>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="basic"
                                aria-label="Log file"
                                className="text-on-surface-variant h-9 min-w-0 shrink-0 gap-1 rounded-full px-2.5 text-xs font-medium @max-[880px]/dock:px-2"
                              >
                                <DescriptionRounded
                                  aria-hidden
                                  className="size-4.5 shrink-0"
                                />
                                <span className="max-w-28 truncate @max-[880px]/dock:hidden">
                                  {fileLabel}
                                </span>
                                <ArrowDropDownRounded
                                  aria-hidden
                                  className="size-5 shrink-0"
                                />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              side="top"
                              align="end"
                              sideOffset={8}
                              className="rounded-large w-72 p-1"
                            >
                              <DropdownMenuLabel className="text-on-surface-variant h-9 text-xs">
                                {isProcess ? 'Log file · Local' : 'Log file'}
                              </DropdownMenuLabel>
                              <DropdownMenuRadioGroup
                                value={file}
                                onValueChange={setFile}
                              >
                                {SAMPLE_FILES.map((entry) => (
                                  <DropdownMenuRadioItem
                                    key={entry.id}
                                    value={entry.id}
                                    className="rounded-medium h-auto min-h-12"
                                  >
                                    <div className="flex flex-col gap-0.5">
                                      <span className="text-sm">
                                        {entry.label}
                                      </span>
                                      <span className="text-on-surface-variant text-xs">
                                        {entry.meta}
                                      </span>
                                    </div>
                                  </DropdownMenuRadioItem>
                                ))}
                              </DropdownMenuRadioGroup>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem>
                                <FolderOpenRounded className="size-5" />
                                <span>Open process log folder</span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>

                          <Popover
                            open={filterOpen}
                            onOpenChange={setFilterOpen}
                          >
                            <PopoverTrigger asChild>
                              <Button
                                variant={filterActive ? 'tonal' : 'basic'}
                                aria-label="Filters"
                                className={cn(
                                  'h-9 min-w-9 shrink-0 gap-1 rounded-full px-2 text-xs font-semibold',
                                  !filterActive && 'text-on-surface-variant',
                                )}
                              >
                                <FilterListRounded
                                  aria-hidden
                                  className="size-5 shrink-0"
                                />
                                {isProcess && channel !== 'all' && (
                                  <span className="pr-1 @max-[880px]/dock:hidden">
                                    {channel}
                                  </span>
                                )}
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent
                              side="top"
                              align="end"
                              sideOffset={10}
                              shape="large"
                              className="w-76 p-4"
                            >
                              <div className="flex flex-col gap-3">
                                {isProcess && (
                                  <div className="flex flex-col gap-1.5">
                                    <span className="text-on-surface-variant text-xs font-medium">
                                      Output channel
                                    </span>
                                    <SegmentedButton
                                      variant="glass"
                                      size="sm"
                                      value={channel}
                                      onValueChange={(value) => {
                                        if (
                                          value === 'all' ||
                                          value === 'stderr' ||
                                          value === 'stdout'
                                        ) {
                                          setChannel(value)
                                        }
                                      }}
                                    >
                                      <SegmentedButtonItem value="all">
                                        All
                                      </SegmentedButtonItem>
                                      <SegmentedButtonItem value="stderr">
                                        stderr
                                      </SegmentedButtonItem>
                                      <SegmentedButtonItem value="stdout">
                                        stdout
                                      </SegmentedButtonItem>
                                    </SegmentedButton>
                                  </div>
                                )}
                                <Input
                                  variant="outlined"
                                  label="Target (exact match)"
                                  value={target}
                                  onChange={(event) =>
                                    setTarget(event.target.value)
                                  }
                                />
                                <div className="flex justify-end gap-2">
                                  <Button
                                    variant="basic"
                                    onClick={() => {
                                      setChannel('all')
                                      setTarget('')
                                    }}
                                  >
                                    Reset
                                  </Button>
                                  <Button
                                    variant="flat"
                                    onClick={() => setFilterOpen(false)}
                                  >
                                    Apply
                                  </Button>
                                </div>
                              </div>
                            </PopoverContent>
                          </Popover>
                        </>
                      )}
                    </GlassControlGroup>
                  </motion.div>
                )}
              </AnimatePresence>

              <AnimatePresence initial={false}>
                {showFollow && (
                  <motion.div
                    key="follow"
                    className="-mr-2 flex shrink-0 items-center overflow-x-clip overflow-y-visible px-2"
                    initial={
                      reducedMotion
                        ? { opacity: 0, width: 'auto', marginLeft: 0 }
                        : { opacity: 0, width: 16, marginLeft: -8 }
                    }
                    animate={{ opacity: 1, width: 'auto', marginLeft: 0 }}
                    exit={
                      reducedMotion
                        ? { opacity: 0 }
                        : { opacity: 0, width: 16, marginLeft: -8 }
                    }
                    transition={
                      reducedMotion
                        ? { opacity: M3E_MOTION.expressive.fastEffects }
                        : {
                            width: M3E_MOTION.expressive.defaultSpatial,
                            marginLeft: M3E_MOTION.expressive.defaultSpatial,
                            opacity: M3E_MOTION.expressive.defaultEffects,
                          }
                    }
                  >
                    <Button
                      variant="tonal"
                      className="border-outline-variant/40 h-11 min-w-11 shrink-0 gap-1.5 rounded-full border px-3 text-xs font-semibold shadow-lg"
                      onClick={() => setScene('normal')}
                    >
                      <ArrowDownwardRounded className="size-5 shrink-0" />
                      <span className="tabular-nums">12</span>
                    </Button>
                  </motion.div>
                )}
              </AnimatePresence>

              <GlassControlGroup className="ml-2 h-11 shrink-0">
                <SegmentedButton
                  variant="glass"
                  size="sm"
                  aria-label="Log source"
                  value={source}
                  onValueChange={(next) => {
                    const found = SOURCES.find((item) => item.id === next)
                    if (found) setSource(found.id)
                  }}
                >
                  {SOURCES.map((item) => (
                    <SegmentedButtonItem
                      key={item.id}
                      value={item.id}
                      className="@max-[880px]/dock:px-3"
                    >
                      {item.label}
                    </SegmentedButtonItem>
                  ))}
                </SegmentedButton>
              </GlassControlGroup>

              <GlassControlGroup className="ml-2 h-11 shrink-0">
                <Button
                  icon
                  disabled={isLogbook}
                  aria-label="Clear current display"
                  title="Clear current display"
                  className="shrink-0"
                >
                  <DeleteSweepRounded className="size-5" />
                </Button>
              </GlassControlGroup>
            </div>
          </div>
        </div>
      </div>
    </SpecimenCard>
  )
}

function CompactDrawerSpecimen() {
  const reducedMotion = Boolean(useReducedMotion())
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [pane, setPane] = useState<DrawerPane>('root')
  const [source, setSource] = useState<DockSource>('process')
  const [level, setLevel] = useState('All levels')
  const [file, setFile] = useState('current')
  const [channel, setChannel] = useState<'all' | 'stderr' | 'stdout'>('stderr')
  const [query, setQuery] = useState('')

  const isProcess = source === 'process'
  const isLogbook = source === 'logbook'
  const hasFiles =
    source === 'process' || source === 'app' || source === 'service'
  const activePane: DrawerPane = pane !== 'root' && !hasFiles ? 'root' : pane

  return (
    <SpecimenCard
      title="Compact Row & Sub-Page Drawer (< 900px)"
      description="Below 900px, the dock holds only search (or logbook paging), transient follow-latest, and a marked drawer button. Open the drawer to try the 2-column radio tiles, scrolling chips, and in-drawer file/filter sub-pages."
      allowSurfaceSwitch={false}
    >
      <div className="bg-surface-container-low dark:bg-surface border-outline-variant/40 rounded-extra-large relative mx-auto flex h-120 w-[390px] max-w-full flex-col overflow-hidden border">
        <div className="flex items-center gap-2 px-3 pt-3 pb-1">
          <Button icon variant="basic" aria-label="Back">
            <ArrowBackRounded className="size-5" />
          </Button>
          <span className="text-on-surface text-lg font-bold">{level}</span>
        </div>
        <p className="text-on-surface-variant px-6 pb-2 text-xs">
          {COMPACT_SOURCES.find((item) => item.id === source)?.label}
          {hasFiles ? ` · ${file === 'current' ? 'Current file' : file}` : ''}
        </p>

        <div className="flex-1 overflow-y-auto pb-20">
          {SAMPLE_ROWS.map((row) => (
            <div
              key={row.time}
              className="border-outline-variant/40 border-b px-4 py-2.5 text-xs"
            >
              <div className="text-on-surface-variant mb-1 font-mono">
                {row.time} · {row.level}
              </div>
              <div className="text-on-surface font-mono">{row.msg}</div>
            </div>
          ))}
        </div>

        <div className="absolute inset-x-4 bottom-4 flex items-center gap-0">
          {isLogbook ? (
            <GlassControlGroup className="h-11 min-w-0 flex-1">
              <Button variant="basic" disabled className="h-9 flex-1 text-xs">
                Newer records
              </Button>
              <Button variant="basic" className="h-9 flex-1 text-xs">
                Load earlier
              </Button>
            </GlassControlGroup>
          ) : (
            <SearchField
              variant="glass"
              className="@container/field min-w-0 flex-1"
              value={query}
              onValueChange={setQuery}
              placeholder="Search logs..."
              clearLabel="Clear"
            />
          )}

          <Button
            icon
            variant="glass"
            aria-label="Filters"
            className="relative ml-2 size-11 shrink-0"
            onClick={() => {
              setPane('root')
              setDrawerOpen(true)
            }}
          >
            <TuneRounded className="size-5" />
            {(channel !== 'all' || level !== 'All levels') && (
              <span
                aria-hidden
                className="bg-primary absolute top-2 right-2 size-2 rounded-full"
              />
            )}
          </Button>
        </div>

        <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
          <DrawerContent
            aria-describedby={undefined}
            className="max-h-[85dvh] max-w-120 pb-(--safe-area-bottom,0px)"
            onEscapeKeyDown={(event) => {
              if (activePane !== 'root') {
                event.preventDefault()
                setPane('root')
              }
            }}
          >
            <DrawerHandle />
            <DrawerTitle className="sr-only">Filters</DrawerTitle>

            <ScrollArea className="max-h-[75dvh]">
              <AnimatePresence initial={false} mode="popLayout">
                <motion.div
                  key={activePane}
                  initial={
                    reducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, x: activePane === 'root' ? -36 : 36 }
                  }
                  animate={{ opacity: 1, x: 0 }}
                  exit={
                    reducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, x: activePane === 'root' ? -36 : 36 }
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
                    <div className="flex flex-col gap-4 px-4 pt-1 pb-5">
                      <section className="flex flex-col gap-2">
                        <h3 className="text-primary text-sm font-medium">
                          Log source
                        </h3>
                        <RadioGroup
                          value={source}
                          className="grid grid-cols-2 gap-1"
                          onValueChange={(next) => {
                            const found = COMPACT_SOURCES.find(
                              (item) => item.id === next,
                            )
                            if (found) setSource(found.id)
                          }}
                        >
                          {COMPACT_SOURCES.map((item) => (
                            <RadioCard
                              key={item.id}
                              variant="tile"
                              value={item.id}
                              title={item.label}
                              className="last:odd:col-span-2"
                            />
                          ))}
                        </RadioGroup>
                      </section>

                      <section className="flex flex-col gap-2">
                        <h3 className="text-primary text-sm font-medium">
                          Log levels
                        </h3>
                        <RadioGroup
                          orientation="horizontal"
                          value={level}
                          className="-mx-4 [scrollbar-width:none] flex-nowrap gap-2 overflow-x-auto px-4"
                          onValueChange={setLevel}
                        >
                          {LEVELS.map((item) => (
                            <RadioCard
                              key={item}
                              variant="tile"
                              value={item}
                              title={item}
                              className="h-10 min-h-10 w-auto shrink-0 rounded-full px-4 py-0 whitespace-nowrap"
                            />
                          ))}
                        </RadioGroup>
                      </section>

                      {hasFiles && (
                        <ItemGroup>
                          <ItemAction
                            leading={<DescriptionRounded />}
                            title="Log file"
                            description={
                              file === 'current'
                                ? 'Current file (follow rotation)'
                                : file
                            }
                            className="min-h-15 py-2.5"
                            onClick={() => setPane('files')}
                          />
                          <ItemAction
                            leading={<FilterListRounded />}
                            title={
                              isProcess
                                ? 'Channel, target and time'
                                : 'Target and time'
                            }
                            description={
                              isProcess && channel !== 'all'
                                ? channel
                                : 'No filters'
                            }
                            className="min-h-15 py-2.5"
                            onClick={() => setPane('filter')}
                          />
                        </ItemGroup>
                      )}

                      <Button
                        variant="basic"
                        disabled={isLogbook}
                        className="bg-surface-container-lowest dark:bg-surface-container text-on-surface h-12 w-full rounded-full font-semibold"
                        onClick={() => setDrawerOpen(false)}
                      >
                        <DeleteSweepRounded className="size-5" />
                        <span>Clear current display</span>
                      </Button>
                    </div>
                  )}

                  {activePane === 'files' && (
                    <div className="flex flex-col gap-2 pb-5">
                      <div className="flex min-h-12 items-center gap-1 px-2">
                        <Button
                          icon
                          variant="basic"
                          aria-label="Back to filters"
                          onClick={() => setPane('root')}
                        >
                          <ArrowBackRounded className="size-5.5" />
                        </Button>
                        <h2 className="text-on-surface text-base font-semibold">
                          Log file
                        </h2>
                      </div>
                      <RadioGroup
                        value={file}
                        className="gap-1 px-3"
                        onValueChange={(next) => {
                          setFile(next)
                          setPane('root')
                        }}
                      >
                        {SAMPLE_FILES.map((entry) => (
                          <RadioCard
                            key={entry.id}
                            variant="tile"
                            value={entry.id}
                            icon={
                              file === entry.id ? (
                                <CheckRounded className="text-primary size-5" />
                              ) : (
                                <span className="size-5" />
                              )
                            }
                            title={entry.label}
                            description={entry.meta}
                            className="min-h-14"
                          />
                        ))}
                      </RadioGroup>
                    </div>
                  )}

                  {activePane === 'filter' && (
                    <div className="flex flex-col gap-3 pb-5">
                      <div className="flex min-h-12 items-center gap-1 px-2">
                        <Button
                          icon
                          variant="basic"
                          aria-label="Back to filters"
                          onClick={() => setPane('root')}
                        >
                          <ArrowBackRounded className="size-5.5" />
                        </Button>
                        <h2 className="text-on-surface text-base font-semibold">
                          {isProcess
                            ? 'Channel, target and time'
                            : 'Target and time'}
                        </h2>
                      </div>
                      <div className="flex flex-col gap-3 px-4">
                        {isProcess && (
                          <RadioGroup
                            value={channel}
                            className="grid grid-cols-3 gap-1"
                            onValueChange={(next) => {
                              if (
                                next === 'all' ||
                                next === 'stderr' ||
                                next === 'stdout'
                              ) {
                                setChannel(next)
                              }
                            }}
                          >
                            {(['all', 'stderr', 'stdout'] as const).map(
                              (opt) => (
                                <RadioCard
                                  key={opt}
                                  variant="tile"
                                  value={opt}
                                  title={opt === 'all' ? 'All' : opt}
                                  className="justify-center text-center [&>span]:items-center"
                                />
                              ),
                            )}
                          </RadioGroup>
                        )}
                        <div className="flex justify-end gap-2 pt-2">
                          <Button
                            variant="basic"
                            onClick={() => setChannel('all')}
                          >
                            Reset
                          </Button>
                          <Button
                            variant="flat"
                            onClick={() => setPane('root')}
                          >
                            Apply
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </ScrollArea>
          </DrawerContent>
        </Drawer>
      </div>
    </SpecimenCard>
  )
}

export function PageDockPage() {
  return (
    <div className="flex flex-col gap-6" data-slot="page-dock-page">
      <PageHeader
        eyebrow="Patterns"
        title="Single-Row Page Dock"
        description="One non-wrapping bottom row on desktop with stable trailing anchors, inline search status, container-query label collapse, and a sub-page bottom drawer below 900px."
        badges={['live', 'M3E 2025']}
      />

      <DesktopDockSpecimen />
      <CompactDrawerSpecimen />
    </div>
  )
}
