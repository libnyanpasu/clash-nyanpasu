import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { FloatingInsetProvider } from '@nyanpasu/ui/floating-inset'
import { ToastProvider } from '@nyanpasu/ui/toast'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
import {
  ActivityProvider,
  usePublish,
} from '@/components/activity/activity-provider'
import { AuthBootstrapGate } from '@/components/auth/auth-bootstrap-gate'
import { useCapabilities } from '@/components/auth/capabilities'
import { ImportUrlProvider } from '@/components/profile-import/import-url-provider'
import { useProfileLookup } from '@/components/profile-label'
import { BlockTaskProvider } from '@/components/providers/block-task-provider'
import CustomCssProvider from '@/components/providers/custom-css-provider'
import { FeedbackProvider } from '@/components/providers/feedback-provider'
import { LanguageProvider } from '@/components/providers/language-provider'
import SystemBackHandler from '@/components/providers/system-back-handler'
import SystemBarsSync from '@/components/providers/system-bars-sync'
import SystemFontSync from '@/components/providers/system-font-sync'
import {
  ExperimentalThemeProvider,
  useExperimentalThemeContext,
} from '@/components/providers/theme-provider'
import { FirstRunGate } from '@/components/usage-notice/first-run-gate'
import { useMatchesAppWindow } from '@/components/window/app-window'
import { getActiveDemoSession } from '@/demo/session'
import { m } from '@/paraglide/messages'
import { queryClient, rpc } from '@/services/rpc'
import { getRuntime, hasDesktopNativeBridge } from '@/services/runtime'
import { formatError } from '@/utils'
import {
  degradationCandidateId,
  degradationReasonMessage,
  publicDegradationReasonMessage,
} from '@/utils/ipc-error'
import { profileDialogLabel, type ProfileLabel } from '@/utils/profile-label'
import { windowBoot } from '@/utils/window-boot'
import { createEmbedHostAdapter, type RuntimeInfo } from '@nyanpasu/platform'
import {
  PlatformProvider,
  useMatchesPlatform,
  usePlatform,
  useRuntime,
  useWindowAdapter,
} from '@nyanpasu/platform/react'
import {
  NyanpasuQueryProvider,
  useDetachedSections,
  useSettings,
  type AnyDegradation,
} from '@nyanpasu/query'
import { type DegradationPhase } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import {
  createRootRouteWithContext,
  ErrorComponentProps,
  Outlet,
  redirect,
} from '@tanstack/react-router'

// The backend shows a window once its frontend has rendered.
const reportWindowReady = () => {
  if (hasDesktopNativeBridge(getRuntime())) {
    rpc
      .reportWindowReady()

      .catch((error) =>
        console.error('failed to report the window ready', error),
      )
  }
}

type RootContext = { runtime?: RuntimeInfo }

function RootPlatformBoundary({ children }: { children: ReactNode }) {
  const contextRuntime = Route.useRouteContext({
    select: (context) => context.runtime,
  })
  const [runtime] = useState(() => contextRuntime ?? getRuntime())
  return (
    <PlatformProvider platform={runtime.platform} bridge={runtime.bridge}>
      <SystemBarsSync />
      <SystemBackHandler>{children}</SystemBackHandler>
    </PlatformProvider>
  )
}

/** Adds the backend's host, known only after `rpc_describe`, to the detected platform. */
export function BackendPlatformBoundary({ children }: { children: ReactNode }) {
  const { server } = useCapabilities()
  const { platform, bridge } = useRuntime()
  const appWindow = useWindowAdapter()
  const hosted = useMemo(
    () => ({ ...platform, backendHost: server.host }),
    [platform, server.host],
  )
  return (
    <PlatformProvider platform={hosted} bridge={bridge} window={appWindow}>
      {children}
    </PlatformProvider>
  )
}

function CloseWindowButton() {
  const appWindow = useWindowAdapter()
  const isMobileApp = useMatchesPlatform('mobile')

  // The mobile app has no window to close.
  if (isMobileApp) return null

  return (
    <button
      className="bg-surface-container-high text-on-surface cursor-pointer px-3 py-2"
      onClick={() => appWindow?.close()}
    >
      Close Window
    </button>
  )
}

export const Catch = ({ error }: ErrorComponentProps) => {
  // A window that failed to render is still shown, with the error.
  useEffect(reportWindowReady, [])

  return (
    <RootPlatformBoundary>
      <div
        className={cn(
          'bg-surface text-on-surface h-dvh',
          'flex flex-col gap-4 px-4',
          'pt-[calc(1rem+var(--safe-area-top,0px))]',
          'pb-[calc(1rem+var(--safe-area-bottom,0px))]',
        )}
      >
        <div
          className="fixed top-0 left-0 z-10 h-6 w-full"
          data-tauri-drag-region
        />

        <h1 data-tauri-drag-region>Oops!</h1>

        <p>Something went wrong... Caught in error boundary.</p>

        <pre className="overflow-x-auto font-mono whitespace-pre-wrap select-text">
          {error instanceof Error ? (
            <>
              {error.message}
              {error.stack}
            </>
          ) : (
            formatError(error)
          )}
        </pre>

        <div className="flex items-center gap-2">
          <button
            className="bg-surface-container-high text-on-surface cursor-pointer px-3 py-2"
            onClick={() => window.location.reload()}
          >
            Reload Resource
          </button>

          <CloseWindowButton />
        </div>
      </div>
    </RootPlatformBoundary>
  )
}

export const Pending = () => (
  <RootPlatformBoundary>
    <div>Loading from _root...</div>
  </RootPlatformBoundary>
)

const TanStackRouterDevtools = import.meta.env.PROD
  ? () => null // Render nothing in production
  : lazy(() =>
      // Lazy load in development
      import('@tanstack/react-router-devtools').then((res) => ({
        default: res.TanStackRouterDevtools,
        // For Embedded Mode
        // default: res.TanStackRouterDevtoolsPanel
      })),
    )

const DemoFloatingToolbar =
  import.meta.env.VITE_NYANPASU_BACKEND === 'mock'
    ? lazy(() =>
        import('@/demo/demo-floating-toolbar').then((mod) => ({
          default: mod.DemoFloatingToolbar,
        })),
      )
    : () => null

export const Route = createRootRouteWithContext<RootContext>()({
  beforeLoad: ({ context, location }) => {
    if (
      (context.runtime ?? getRuntime()).bridge !== 'tauri' &&
      location.pathname === '/'
    ) {
      throw redirect({ to: '/main/dashboard' })
    }
  },
  component: App,
  errorComponent: Catch,
  pendingComponent: Pending,
})

// A theme that fails to arrive must not keep the window hidden.
const THEME_WAIT_MS = 2000

function WindowReadyReporter({ canRead }: { canRead: boolean }) {
  const { query } = useSettings({ enabled: canRead })
  // Painted from the cache, or once the backend has computed it.
  const isThemed = useExperimentalThemeContext().themePalette !== undefined
  const hasReported = useRef(false)

  // The main window leaves these pages out of its navigation bar, so it is
  // shown only once it knows them.
  const isMainWindow = useMatchesAppWindow('main')
  const { isPending: isDetachedPending } = useDetachedSections({
    enabled: isMainWindow,
  })
  const isWaiting = isMainWindow && isDetachedPending

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') {
        e.preventDefault()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [])

  useEffect(() => {
    if (isWaiting || (canRead && !query.isSuccess && !query.isError)) {
      return
    }

    const report = () => {
      if (!hasReported.current) {
        hasReported.current = true
        reportWindowReady()
      }
    }

    if (!canRead || query.isError || isThemed) {
      report()
      return
    }

    const timeout = window.setTimeout(report, THEME_WAIT_MS)

    return () => window.clearTimeout(timeout)
  }, [canRead, isWaiting, query.isSuccess, query.isError, isThemed])

  return null
}

function localizeDegradationPhase(phase: DegradationPhase): string {
  switch (phase) {
    case 'profile_materialization':
      return m.mutation_degradation_phase_profile_materialization()
    case 'runtime_build':
      return m.mutation_degradation_phase_runtime_build()
    case 'runtime_apply':
      return m.mutation_degradation_phase_runtime_apply()
    case 'system_effect':
      return m.mutation_degradation_phase_system_effect()
    case 'ui_effect':
      return m.mutation_degradation_phase_ui_effect()
    default: {
      const _exhaustive: never = phase
      return String(_exhaustive)
    }
  }
}

function formatDegradationItem(
  degradation: AnyDegradation,
  profileLabel: ProfileLabel,
): string {
  const detail =
    'message' in degradation
      ? degradationReasonMessage(degradation.reason, profileLabel)
      : publicDegradationReasonMessage(degradation.reason)
  return m.mutation_degraded_item({
    phase: localizeDegradationPhase(degradation.phase),
    detail,
  })
}

type DegradationHandler = (degradations: AnyDegradation[]) => void

function MutationDegradationNotifier({
  handler,
  canRead,
}: {
  handler: RefObject<DegradationHandler | null>
  canRead: boolean
}) {
  const publish = usePublish()
  const { bridge } = useRuntime()
  const profiles = useProfileLookup({ enabled: canRead })
  useEffect(() => {
    const notify: DegradationHandler = (degradations) => {
      if (degradations.length === 0) {
        return
      }

      // Backend `message` is diagnostic-only; primary copy is phase + reason.
      for (const degradation of degradations) {
        console.warn('[mutation-degradation]', {
          phase: degradation.phase,
          reason: degradation.reason,
          retryable: degradation.retryable,
          message: 'message' in degradation ? degradation.message : undefined,
        })
      }

      for (const degradation of degradations) {
        const phase = localizeDegradationPhase(degradation.phase)
        const candidate =
          bridge === 'tauri' && 'message' in degradation
            ? degradationCandidateId(degradation.reason)
            : undefined
        const detail = formatDegradationItem(degradation, (id) =>
          profileDialogLabel(profiles, id),
        )
        publish({
          type: 'upsert',
          increment: true,
          notice: {
            key: 'degradation:' + degradation.phase,
            source: 'config',
            severity: 'warning',
            title: {
              key: 'mutation_degraded_summary',
              params: { items: phase },
            },
            detail,
            candidate,
            actions: candidate
              ? [{ kind: 'details' }, { kind: 'candidate', id: candidate }]
              : [{ kind: 'details' }],
          },
        })
      }
    }
    handler.current = notify
    return () => {
      if (handler.current === notify) handler.current = null
    }
  }, [handler, profiles, publish, bridge])
  return null
}

function BootstrapErrorFallback({
  error,
  retry,
}: {
  error: unknown
  retry: () => void
}) {
  useEffect(reportWindowReady, [])

  return (
    <div
      className={cn(
        'bg-surface text-on-surface flex h-dvh flex-col gap-4 px-4',
        'pt-[calc(1rem+var(--safe-area-top,0px))]',
        'pb-[calc(1rem+var(--safe-area-bottom,0px))]',
      )}
    >
      <div
        className="fixed top-0 left-0 z-10 h-6 w-full"
        data-tauri-drag-region
      />
      <h1 data-tauri-drag-region>Connection error</h1>
      <pre className="overflow-x-auto font-mono whitespace-pre-wrap select-text">
        {formatError(error)}
      </pre>
      <div>
        <button
          type="button"
          className="bg-surface-container-high text-on-surface cursor-pointer px-3 py-2"
          onClick={retry}
        >
          Retry
        </button>
      </div>
    </div>
  )
}

function AuthenticatedApp() {
  const { surface } = usePlatform()
  const [embedHost] = useState(createEmbedHostAdapter)
  const { hasPermission } = useCapabilities()
  const canReadSettings = hasPermission('settings:read')
  const canReadProfiles = hasPermission('profile:read')
  const canReadTraffic = hasPermission('traffic:read')
  const degradationHandler = useRef<DegradationHandler | null>(null)
  const onDegraded = useCallback(
    (items: AnyDegradation[]) => degradationHandler.current?.(items),
    [],
  )

  // The LuCI host stops waiting for its escape button once the app rendered.
  useEffect(() => embedHost?.notifyMounted(), [embedHost])

  const appTree = (
    <TooltipProvider>
      <FloatingInsetProvider>
        <ToastProvider>
          <ActivityProvider>
            <FeedbackProvider>
              <ImportUrlProvider>
                <WindowReadyReporter canRead={canReadSettings} />
                <SystemFontSync />
                <MutationDegradationNotifier
                  handler={degradationHandler}
                  canRead={canReadProfiles}
                />
                {surface === 'browser' ? (
                  <FirstRunGate>
                    <Outlet />
                  </FirstRunGate>
                ) : (
                  <Outlet />
                )}
                <Suspense fallback={null}>
                  <DemoFloatingToolbar />
                </Suspense>
              </ImportUrlProvider>
            </FeedbackProvider>
          </ActivityProvider>
        </ToastProvider>
      </FloatingInsetProvider>
    </TooltipProvider>
  )

  const demoSession = getActiveDemoSession()

  return (
    <NyanpasuQueryProvider
      rpc={rpc}
      queryClient={queryClient}
      onDegraded={onDegraded}
      kvPersistence={canReadSettings ? 'backend' : 'local'}
      clashWsEnabled={canReadTraffic}
      connectionDetailsTransport={demoSession?.connectionDetails}
    >
      <BlockTaskProvider>
        <LanguageProvider enabled={canReadSettings}>
          <ExperimentalThemeProvider enabled={canReadSettings}>
            {canReadSettings ? (
              <CustomCssProvider>{appTree}</CustomCssProvider>
            ) : (
              appTree
            )}
          </ExperimentalThemeProvider>

          <TanStackRouterDevtools />
        </LanguageProvider>
      </BlockTaskProvider>
    </NyanpasuQueryProvider>
  )
}

export default function App() {
  const demoSession = getActiveDemoSession()

  return (
    <RootPlatformBoundary>
      <AuthBootstrapGate
        initialSnapshot={
          demoSession
            ? demoSession.describeSnapshot
            : windowBoot.constants?.describe
        }
        describe={() => rpc.rpcDescribe()}
        queryClient={queryClient}
        reload={demoSession ? () => {} : undefined}
        renderError={(error, retry) => (
          <BootstrapErrorFallback error={error} retry={retry} />
        )}
      >
        <BackendPlatformBoundary>
          <AuthenticatedApp />
        </BackendPlatformBoundary>
      </AuthBootstrapGate>
    </RootPlatformBoundary>
  )
}
