import ArrowForwardRounded from '~icons/material-symbols/arrow-forward-rounded'
import BuildRounded from '~icons/material-symbols/build-rounded'
import CheckCircleRounded from '~icons/material-symbols/check-circle-rounded'
import CloseRounded from '~icons/material-symbols/close-rounded'
import DeployedCodeUpdateOutlineRounded from '~icons/material-symbols/deployed-code-update-outline-rounded'
import DownloadRounded from '~icons/material-symbols/download-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import MoreHorizRounded from '~icons/material-symbols/more-horiz-rounded'
import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import SyncRounded from '~icons/material-symbols/sync-rounded'
import UpdateRounded from '~icons/material-symbols/update-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { cva } from 'class-variance-authority'
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Transition,
} from 'motion/react'
import type { ComponentProps, ComponentType } from 'react'
import { Alert, AlertContent, AlertDescription } from '@nyanpasu/ui/alert'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@nyanpasu/ui/dropdown-menu'
import { MaterialShape } from '@nyanpasu/ui/material-shape'
import { CircularProgress, LinearProgress } from '@nyanpasu/ui/progress'
import { useNyanpasuUpdate } from '@/components/providers/nyanpasu-update-provider'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { coreBlockMessage } from '@/utils/core-compatibility'
import { formatBytes } from '@/utils/format-bytes'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import type {
  AppUpdatePhase,
  BlockReason,
  UpdateSource,
} from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { Link } from '@tanstack/react-router'
import { openExternal } from '../../../_modules/open-external'

const GITHUB_RELEASES_URL =
  'https://github.com/libnyanpasu/clash-nyanpasu/releases'

function openReleases() {
  return openExternal(GITHUB_RELEASES_URL)
}

const SOURCE_LABELS: Record<UpdateSource, () => string> = {
  nyanpasu: m.update_source_nyanpasu,
  github: m.update_source_github,
  ghfast: m.update_source_ghfast,
  sourceforge: m.update_source_sourceforge,
}

// Springs carry their velocity into the next target, so sections that open and
// close while the phase keeps changing do not restart from a standstill the way
// a fixed tween does. Opacity stays a tween so content never overshoots.
const expandTransition = {
  default: { type: 'spring', duration: 0.4, bounce: 0 },
  opacity: { duration: 0.2, ease: [0.2, 0, 0, 1] },
} satisfies Transition

const iconSwapTransition = {
  type: 'spring',
  duration: 0.35,
  bounce: 0.3,
} satisfies Transition

const instantTransition = { duration: 0 } satisfies Transition

const labelTransition = { duration: 0.12, ease: 'easeOut' } satisfies Transition

// The hero is the page's one expressive moment: its container tone follows the
// phase, so an offered or failed update reads before any text does.
const updateHeroVariants = cva(
  [
    'flex flex-col gap-6 p-6',
    'rounded-extra-large-increased',
    'transition-colors duration-300 motion-reduce:transition-none',
  ],
  {
    variants: {
      tone: {
        neutral:
          'bg-surface-container-lowest dark:bg-surface-container text-on-surface',
        primary: 'bg-primary-container text-on-primary-container',
        error: 'bg-error-container text-on-error-container',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
)

const updateHeroIconVariants = cva(
  [
    'grid size-20 shrink-0 place-content-center',
    'transition-colors duration-300 motion-reduce:transition-none',
  ],
  {
    variants: {
      tone: {
        neutral: 'bg-primary-container text-on-primary-container',
        primary: 'bg-primary text-on-primary',
        error: 'bg-error text-on-error',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
)

const STATUS_ICONS: Partial<
  Record<AppUpdatePhase, ComponentType<{ className?: string }>>
> = {
  up_to_date: CheckCircleRounded,
  available: DownloadRounded,
  downloading: DownloadRounded,
  ready: DeployedCodeUpdateOutlineRounded,
  failed: ErrorRounded,
  checking: SyncRounded,
  cancelling: SyncRounded,
  verifying: SyncRounded,
  installing: SyncRounded,
}

const SPINNING_PHASES = ['checking', 'cancelling', 'verifying', 'installing']

const EXPANDED_SECTION = {
  initial: { height: 0, opacity: 0 },
  animate: { height: 'auto', opacity: 1 },
  exit: { height: 0, opacity: 0 },
}

function UpdateLabel({
  value,
  ...props
}: Omit<ComponentProps<'div'>, 'children'> & { value: string }) {
  const reducedMotion = useReducedMotion()

  return (
    <div {...props} data-slot="about-update-label">
      <motion.span
        key={value}
        className="block"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={reducedMotion ? instantTransition : labelTransition}
      >
        {value}
      </motion.span>
    </div>
  )
}

function UpdateHeroNotice({
  blocked,
  error,
  phase,
}: {
  blocked: BlockReason | null | undefined
  error: string | null
  phase: AppUpdatePhase
}) {
  if (blocked) {
    const isFailed = phase === 'failed'

    return (
      <Alert
        variant="tonal"
        tone={isFailed ? 'error' : 'warning'}
        icon={isFailed ? <ErrorRounded /> : <WarningRounded />}
        role="alert"
        data-slot="about-update-error"
      >
        <AlertContent>
          <AlertDescription className="wrap-anywhere">
            {coreBlockMessage(blocked)}
          </AlertDescription>
        </AlertContent>
      </Alert>
    )
  }

  if (!error) {
    return null
  }

  return (
    <Alert
      variant="tonal"
      tone="error"
      icon={<ErrorRounded />}
      role="alert"
      data-slot="about-update-error"
    >
      <AlertContent>
        <AlertDescription className="wrap-anywhere">{error}</AlertDescription>
      </AlertContent>
    </Alert>
  )
}

function UpdateHeroPrimaryActions({
  canRepairCore,
  isDownloading,
  isErrorTone,
  isActionBusy,
  actionLabel,
  actionIcon: ActionIcon,
  onAction,
  onCheckAgain,
}: {
  canRepairCore: boolean
  isDownloading: boolean
  isErrorTone: boolean
  isActionBusy: boolean
  actionLabel: string
  actionIcon: ComponentType<{ className?: string }>
  onAction: () => void
  onCheckAgain: () => void
}) {
  if (canRepairCore) {
    return (
      <>
        <Button size="md" variant="flat" asChild>
          <Link to="/main/settings/clash/core-manager" hash="core-repair">
            <BuildRounded className="size-5" aria-hidden />
            {m.settings_clash_core_manager_repair()}
          </Link>
        </Button>

        <Button
          size="md"
          variant="tonal"
          className="min-w-0"
          disabled={isActionBusy}
          onClick={onCheckAgain}
        >
          <span className="grid size-5 place-content-center" aria-hidden>
            {isActionBusy ? (
              <CircularProgress className="size-5" indeterminate />
            ) : (
              <SyncRounded className="size-5" />
            )}
          </span>

          <UpdateLabel
            className="min-w-0 font-semibold whitespace-nowrap"
            aria-live="polite"
            aria-atomic="true"
            value={m.settings_about_update_check_again()}
          />
        </Button>
      </>
    )
  }

  return (
    <Button
      size="md"
      variant={isDownloading ? 'stroked' : 'flat'}
      className={cn(
        'min-w-0',
        isErrorTone && !isDownloading && 'bg-error text-on-error',
      )}
      disabled={isActionBusy}
      onClick={onAction}
    >
      <span className="grid size-5 place-content-center" aria-hidden>
        {isActionBusy ? (
          <CircularProgress className="size-5" indeterminate />
        ) : (
          <ActionIcon className="size-5" />
        )}
      </span>

      <UpdateLabel
        className="min-w-0 font-semibold whitespace-nowrap"
        aria-live="polite"
        aria-atomic="true"
        value={actionLabel}
      />
    </Button>
  )
}

export default function UpdateStatusHero() {
  const reducedMotion = useReducedMotion()
  const {
    currentVersion,
    snapshot,
    isDesktop,
    isLoading,
    isPending,
    check,
    download,
    cancelDownload,
    install,
    discardPackage,
  } = useNyanpasuUpdate()

  const transition = reducedMotion ? instantTransition : expandTransition
  const iconTransition = reducedMotion ? instantTransition : iconSwapTransition
  const phase = snapshot?.phase ?? 'idle'
  const release = snapshot?.release
  const lastCheckedLabel = snapshot?.last_checked_at
    ? m.settings_about_update_last_checked({
        date: new Date(snapshot.last_checked_at).toLocaleString(),
      })
    : null
  const progress =
    snapshot?.total && snapshot.total > 0
      ? Math.min((snapshot.downloaded / snapshot.total) * 100, 100)
      : undefined

  const run = useLockFn(async (operation: () => Promise<unknown>) => {
    try {
      await operation()
    } catch (error) {
      message(formatError(error), {
        kind: 'error',
        error,
        title: m.settings_about_update_error_title(),
      })
    }
  })

  const checkUpdate = () => run(check)
  const downloadUpdate = () => run(download)
  const cancelUpdateDownload = () => run(cancelDownload)
  const installUpdate = () => run(install)
  const discardUpdatePackage = () => run(discardPackage)

  const phaseLabel: Record<AppUpdatePhase, string> = {
    idle: m.settings_about_update_idle(),
    checking: m.settings_about_update_checking(),
    up_to_date: m.settings_label_about_update_no_update(),
    available: m.settings_label_about_update_has_new_version(),
    downloading: m.settings_about_update_downloading(),
    cancelling: m.settings_about_update_cancelling(),
    cancelled: m.settings_about_update_cancelled(),
    verifying: m.settings_about_update_verifying(),
    ready: m.settings_about_update_ready(),
    installing: m.settings_label_about_update_installing(),
    failed: m.settings_about_update_failed(),
  }

  const canUpdate = isDesktop && snapshot?.supported !== false
  const versionLabel = m.settings_label_about_version({
    version: currentVersion,
  })
  // Before the first check the phase names the action, not a state, so the
  // headline shows the installed version instead.
  const headline =
    canUpdate && phase !== 'idle' ? phaseLabel[phase] : versionLabel
  const blocked = snapshot?.core_compatibility
  const canRepairCore = Boolean(
    blocked && blocked !== 'invalid_policy' && blocked !== 'busy',
  )
  const tone = (() => {
    if (!canUpdate) return 'neutral'
    if (phase === 'failed') return 'error'
    if (blocked) return 'neutral'
    if (phase === 'available' || phase === 'ready') return 'primary'
    return 'neutral'
  })()
  const StatusIcon = (canUpdate && STATUS_ICONS[phase]) || UpdateRounded
  const releaseDate = release?.date
    ? new Date(release.date).toLocaleDateString()
    : null
  const snapshotSource = snapshot?.source
    ? SOURCE_LABELS[snapshot.source]()
    : null
  const snapshotError = snapshot?.error ?? null
  const isTransitioning = SPINNING_PHASES.includes(phase)
  const isDownloading = phase === 'downloading' || phase === 'cancelling'
  // One bar serves the download and its verification: a section for each would
  // show two bars while one collapses and the other expands.
  const showProgress = isDownloading || phase === 'verifying'
  const showMore =
    canUpdate &&
    Boolean(release) &&
    ['available', 'cancelled', 'failed', 'ready'].includes(phase)

  const action = (() => {
    if (!canUpdate) {
      return {
        label: m.settings_label_about_update_to_github_releases(),
        icon: OpenInNewRounded,
        handleClick: openReleases,
      }
    }
    if (!snapshot && isLoading) {
      return {
        label: m.settings_about_update_loading(),
        icon: SyncRounded,
        handleClick: checkUpdate,
      }
    }
    if (blocked) {
      return {
        label: m.settings_about_update_check_again(),
        icon: SyncRounded,
        handleClick: checkUpdate,
      }
    }
    if (isDownloading) {
      return {
        label: m.settings_about_update_cancel_download(),
        icon: CloseRounded,
        handleClick: cancelUpdateDownload,
      }
    }
    if (phase === 'ready' || phase === 'verifying' || phase === 'installing') {
      return {
        label: m.settings_about_update_install(),
        icon: DeployedCodeUpdateOutlineRounded,
        handleClick: installUpdate,
      }
    }
    if (
      release &&
      (phase === 'available' || phase === 'cancelled' || phase === 'failed')
    ) {
      return {
        label:
          phase === 'failed'
            ? m.settings_about_update_retry_download()
            : m.settings_label_about_update_to_update_button(),
        icon: phase === 'failed' ? SyncRounded : DownloadRounded,
        handleClick: downloadUpdate,
      }
    }
    return {
      label: m.settings_about_update_idle(),
      icon: SyncRounded,
      handleClick: checkUpdate,
    }
  })()
  const isActionBusy = canUpdate && (isLoading || isPending || isTransitioning)
  const ActionIcon = action.icon

  return (
    <section
      aria-label={m.settings_label_updates()}
      className={updateHeroVariants({ tone })}
      data-slot="about-update-hero"
      data-phase={phase}
    >
      <div
        className="flex flex-wrap items-center gap-5"
        data-slot="about-update-status"
      >
        <MaterialShape
          petals={9}
          depth={6}
          spinning={isTransitioning}
          spinDuration={12}
          aria-hidden
          className={updateHeroIconVariants({ tone })}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={isTransitioning ? 'spinning' : phase}
              className="grid place-content-center"
              initial={{ scale: 0.4, rotate: -90, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              exit={{ scale: 0.4, rotate: 90, opacity: 0 }}
              transition={iconTransition}
            >
              <StatusIcon className="size-9" />
            </motion.span>
          </AnimatePresence>
        </MaterialShape>

        <div
          className="flex min-w-60 flex-1 flex-col gap-1"
          data-slot="about-update-status-content"
        >
          <UpdateLabel
            className="text-3xl leading-tight font-semibold"
            role="status"
            aria-atomic="true"
            value={headline}
          />

          {release && canUpdate ? (
            <p
              className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 tabular-nums"
              data-slot="about-update-versions"
            >
              <span className="line-through opacity-70">v{currentVersion}</span>

              <ArrowForwardRounded className="size-4 self-center" aria-hidden />

              <span className="text-xl font-bold">
                {m.settings_about_update_version({ version: release.version })}
              </span>

              {releaseDate && (
                <span className="text-sm opacity-80">{releaseDate}</span>
              )}
            </p>
          ) : (
            headline !== versionLabel && (
              <p className="text-sm opacity-80">{versionLabel}</p>
            )
          )}

          {!isDesktop && (
            <p className="text-on-surface-variant text-sm">
              {m.settings_about_update_desktop_only()}
            </p>
          )}

          {snapshot?.supported === false && (
            <p className="text-on-surface-variant text-sm">
              {m.settings_about_update_unsupported()}
            </p>
          )}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {canUpdate && showProgress && (
          <motion.div
            key="progress"
            className="overflow-hidden"
            {...EXPANDED_SECTION}
            transition={transition}
          >
            <div
              className="flex flex-col"
              data-slot="about-update-progress"
              aria-live="polite"
            >
              <LinearProgress
                variant="wavy"
                size="md"
                value={progress}
                indeterminate={phase === 'verifying' || progress === undefined}
              />

              <AnimatePresence initial={false}>
                {isDownloading && (
                  <motion.div
                    key="transfer"
                    className="overflow-hidden"
                    {...EXPANDED_SECTION}
                    transition={transition}
                  >
                    {/* Padding, not a parent gap, so the space collapses too. */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 text-sm tabular-nums">
                      <span>
                        {formatBytes(snapshot?.downloaded ?? 0)}
                        {snapshot?.total != null
                          ? ` / ${formatBytes(snapshot.total)}`
                          : ` · ${m.settings_about_update_total_unknown()}`}
                        {` · ${formatBytes(snapshot?.speed ?? 0)}/s`}
                      </span>

                      {snapshotSource && (
                        <Badge variant="neutral" size="md">
                          {m.settings_about_update_current_source({
                            source: snapshotSource,
                          })}
                        </Badge>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        )}

        {canUpdate && phase === 'installing' && (
          <motion.p
            key="installing"
            className="overflow-hidden text-sm opacity-80"
            aria-live="polite"
            {...EXPANDED_SECTION}
            transition={transition}
          >
            {m.settings_about_update_installing_description()}
          </motion.p>
        )}
      </AnimatePresence>

      <UpdateHeroNotice blocked={blocked} error={snapshotError} phase={phase} />

      <div
        className="flex flex-wrap items-center gap-x-3 gap-y-2"
        data-slot="about-update-actions"
      >
        <UpdateHeroPrimaryActions
          canRepairCore={canRepairCore}
          isDownloading={isDownloading}
          isErrorTone={tone === 'error'}
          isActionBusy={isActionBusy}
          actionLabel={action.label}
          actionIcon={ActionIcon}
          onAction={action.handleClick}
          onCheckAgain={checkUpdate}
        />
        <span className="flex-1" />

        {canUpdate && lastCheckedLabel && (
          <span
            className="text-xs opacity-80"
            data-slot="about-update-last-checked"
          >
            {lastCheckedLabel}
          </span>
        )}

        {showMore && (
          <DropdownMenu align="end">
            <DropdownMenuTrigger asChild>
              <Button
                icon
                variant="basic"
                className="size-12 shrink-0 text-current"
                disabled={isPending}
                aria-label={m.settings_about_update_more_actions()}
              >
                <MoreHorizRounded className="size-6" />
              </Button>
            </DropdownMenuTrigger>

            <DropdownMenuContent>
              <DropdownMenuItem disabled={isPending} onSelect={checkUpdate}>
                {m.settings_about_update_check_again()}
              </DropdownMenuItem>

              {phase === 'ready' && (
                <DropdownMenuItem
                  disabled={isPending}
                  onSelect={discardUpdatePackage}
                >
                  {m.settings_about_update_discard()}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </section>
  )
}
