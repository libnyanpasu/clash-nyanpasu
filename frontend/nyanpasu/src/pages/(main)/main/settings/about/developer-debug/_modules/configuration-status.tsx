import { useEffect } from 'react'
import { Button } from '@nyanpasu/ui/button'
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
import { ErrorMessage } from '@/components/error-message'
import { m } from '@/paraglide/messages'
import { commands, events, queries } from '@/services/rpc'
import { effectFailureMessage } from '@/utils/ipc-error'
import { usePlatform } from '@nyanpasu/platform/react'
import {
  acceptConfigurationStatus,
  attentionSources,
  invokeMutation,
  invokeQuery,
  MutationUnconfirmedError,
  sourceMessage,
} from '@nyanpasu/query'
import {
  type BackgroundChangeOrigin,
  type ConfigurationStatus,
  type ConvergenceHealth,
  type EffectKind,
  type SourceOutcome,
} from '@nyanpasu/rpc/types'
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'

function healthLabel(health: ConvergenceHealth) {
  const labels = {
    healthy: m.configuration_healthy,
    pending: m.configuration_pending,
    retry_scheduled: m.configuration_retry_scheduled,
    waiting_dependency: m.configuration_waiting_dependency,
    blocked: m.configuration_blocked,
  }
  return labels[health]()
}

function effectLabel(kind: EffectKind) {
  const labels = {
    system_proxy: m.settings_system_proxy_system_proxy_label,
    proxy_guard: m.settings_system_proxy_proxy_guard_label,
    auto_launch: m.settings_system_proxy_auto_launch_label,
    hotkeys: m.configuration_hotkeys,
    locale: m.header_settings_action_language,
    logger: m.settings_nyanpasu_app_log_level_label,
    core_log_level: m.settings_clash_settings_log_level_label,
    core_log_storage: m.configuration_core_log_storage,
    transparent_proxy: m.configuration_transparent_proxy,
    widget: m.settings_nyanpasu_network_statistic_widget_label,
    widget_logo: m.settings_nyanpasu_network_statistic_widget_logo_label,
    widget_theme: m.configuration_widget_theme,
    tray: m.configuration_tray,
  }
  return labels[kind]()
}

function originLabel(origin: BackgroundChangeOrigin) {
  const labels = {
    sync_application: m.configuration_refused_sync_application,
    sync_clash: m.configuration_refused_sync_clash,
    sync_profiles: m.configuration_refused_sync_profiles,
    action_clash_mode: m.configuration_refused_action_clash_mode,
    action_system_proxy: m.configuration_refused_action_system_proxy,
    action_tun_mode: m.configuration_refused_action_tun_mode,
    action_transparent_proxy: m.configuration_refused_action_transparent_proxy,
  }
  return labels[origin]()
}

const CONFIGURATION_MUTATIONS = new Set<unknown>([
  'patchAppConfig',
  'patchSystemSettings',
  'patchClashConfig',
  'patchClashSystemConfig',
  'patchRuntimeOverrides',
  'patchRuntimeAccess',
  'setProxyMode',
  'changeClashCore',
  'setHotkeys',
  'setServiceMode',
  'createProfile',
  'updateProfile',
  'patchProfileMetadata',
  'patchRemoteProfileOptions',
  'replaceProfileDefinition',
  'activateProfile',
  'setProfileValidFields',
  'reorderProfilesByList',
  'deleteProfile',
  'saveProfileFile',
])

const STATUS_KEY = ['getConfigurationStatus']

function sourceCandidate(outcome: SourceOutcome) {
  switch (outcome.kind) {
    case 'failed':
    case 'rejected':
      return outcome.candidate_snapshot_id
    case 'committed':
      return outcome.deferred?.candidate_snapshot_id
    case 'superseded':
      return undefined
  }
}

/** Opens the candidate a failure kept; only the desktop can show it. */
const CandidateAction = ({ id }: { id?: string | null }) => {
  const { surface } = usePlatform()
  if (!id || surface !== 'desktop') return null

  return (
    <Button
      variant="stroked"
      onClick={() => commands.openCandidateConfigWindow(id)}
    >
      {m.inspect_candidate_view()}
    </Button>
  )
}

const StatusItem = ({
  label,
  health,
  summary,
  message,
  retry,
  busy,
  candidate,
}: {
  label: string
  health: ConvergenceHealth
  /** The localized reason, when the failure has a code. */
  summary?: string | null
  /** The owner's diagnostic text, as reported. */
  message?: string | null
  retry?: () => void
  busy?: boolean
  /** The candidate the current failure kept for inspection. */
  candidate?: string | null
}) => (
  <Item>
    <ItemContent>
      <ItemTitle>{label}</ItemTitle>

      <ItemDescription>{healthLabel(health)}</ItemDescription>

      {summary && <ItemDescription>{summary}</ItemDescription>}

      {message && (
        <ItemDescription className="break-all">{message}</ItemDescription>
      )}
    </ItemContent>

    <ItemTrailing>
      <CandidateAction id={candidate} />

      {retry && (
        <Button variant="stroked" disabled={busy} onClick={retry}>
          {m.configuration_retry()}
        </Button>
      )}
    </ItemTrailing>
  </Item>
)

export default function ConfigurationStatus() {
  const queryClient = useQueryClient()
  const mutations = useMutationState({
    filters: {
      predicate: (mutation) =>
        CONFIGURATION_MUTATIONS.has(mutation.options.mutationKey?.[0]),
    },
    select: (mutation) => mutation.state,
  })
  let latest: (typeof mutations)[number] | undefined
  for (const mutation of mutations) {
    if (!latest || mutation.submittedAt > latest.submittedAt) latest = mutation
  }
  const unconfirmed = latest?.error instanceof MutationUnconfirmedError

  const statusOptions = queries.getConfigurationStatus()
  const { data: status, isError } = useQuery({
    queryKey: statusOptions.queryKey,
    // A late poll must not replace a newer event already in the cache.
    queryFn: async () => {
      const next = await invokeQuery(statusOptions)
      // Compare with the cache after the reply: an event may have landed meanwhile.
      return acceptConfigurationStatus(
        queryClient.getQueryData<ConfigurationStatus>(STATUS_KEY),
        next,
      )
    },
    refetchInterval: 10_000,
  })
  useEffect(() => {
    const listener = events.configurationStatusChanged
      .listen((event) =>
        queryClient.setQueryData<ConfigurationStatus>(STATUS_KEY, (previous) =>
          acceptConfigurationStatus(previous, event.payload),
        ),
      )
      .catch(() => undefined)
    return () => {
      listener.then((unlisten) => unlisten?.())
    }
  }, [queryClient])

  const retry = useMutation({
    mutationFn: async (kind?: EffectKind) =>
      await invokeMutation(
        {
          mutationFn: () =>
            kind
              ? commands.retryConfigurationEffect(kind)
              : commands.retryConfigurationRuntime(),
        },
        undefined,
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: STATUS_KEY }),
  })
  const busy = retry.isPending
  const error = retry.error ? (
    retry.error instanceof MutationUnconfirmedError ? (
      m.configuration_unconfirmed()
    ) : (
      <ErrorMessage error={retry.error} />
    )
  ) : isError ? (
    m.configuration_unconfirmed()
  ) : undefined

  const sources = status ? attentionSources(status) : []
  const operations = status?.recent_operations.slice(0, 8) ?? []
  const refused = status?.refused_changes ?? []

  return (
    <div data-slot="configuration-status-container" aria-live="polite">
      <ItemSection>
        <ItemSectionHeader>
          <ItemSectionTitle>{m.configuration_status()}</ItemSectionTitle>
        </ItemSectionHeader>

        <ItemGroup>
          <Item>
            <ItemContent className="gap-2">
              <ItemDescription>
                {m.configuration_committed_note()}
              </ItemDescription>

              {unconfirmed && (
                <ItemDescription className="text-error" role="status">
                  {m.configuration_unconfirmed()}
                </ItemDescription>
              )}

              {error && (
                <ItemDescription className="text-error" role="status">
                  {error}
                </ItemDescription>
              )}

              {!status && (
                <ItemDescription>{m.configuration_pending()}</ItemDescription>
              )}

              {status?.maintenance && (
                <ItemDescription>{status.maintenance}</ItemDescription>
              )}
            </ItemContent>
          </Item>

          {status && (
            <StatusItem
              label={m.configuration_runtime()}
              health={status.runtime.health}
              message={status.runtime.message}
              candidate={status.runtime.candidate_snapshot_id}
              retry={
                status.runtime.health !== 'healthy' || status.maintenance
                  ? () => retry.mutate(undefined)
                  : undefined
              }
              busy={busy}
            />
          )}

          {status?.effects.map((effect) => (
            <StatusItem
              key={effect.kind}
              label={effectLabel(effect.kind)}
              health={effect.health}
              summary={effect.code && effectFailureMessage(effect.code)}
              message={effect.message}
              retry={
                effect.health !== 'healthy'
                  ? () => retry.mutate(effect.kind)
                  : undefined
              }
              busy={busy}
            />
          ))}
        </ItemGroup>
      </ItemSection>

      {sources.length > 0 && (
        <ItemSection>
          <ItemSectionHeader>
            <ItemSectionTitle>{m.configuration_sources()}</ItemSectionTitle>
          </ItemSectionHeader>

          <ItemGroup>
            {sources.map((source) => (
              <StatusItem
                key={source.profile}
                label={source.name}
                health={source.health}
                message={sourceMessage(source)}
                candidate={sourceCandidate(source.outcome)}
              />
            ))}
          </ItemGroup>
        </ItemSection>
      )}

      {refused.length > 0 && (
        <ItemSection>
          <ItemSectionHeader>
            <ItemSectionTitle>
              {m.configuration_refused_changes()}
            </ItemSectionTitle>
          </ItemSectionHeader>

          <ItemGroup>
            {refused.map((change) => (
              <StatusItem
                key={change.origin}
                label={originLabel(change.origin)}
                health="blocked"
                message={change.message}
                candidate={change.candidate_snapshot_id}
              />
            ))}
          </ItemGroup>
        </ItemSection>
      )}

      {status && (status.active || operations.length > 0) && (
        <ItemSection>
          <ItemSectionHeader>
            <ItemSectionTitle>
              {m.configuration_recent_operations()}
            </ItemSectionTitle>
          </ItemSectionHeader>

          <ItemGroup>
            <Item>
              <ItemContent className="gap-3">
                {status.active && (
                  <p className="text-sm">
                    {m.configuration_pending()}: {status.active}
                  </p>
                )}

                {operations.map((operation) => (
                  <div
                    key={operation.operation_id}
                    className="text-sm break-all"
                  >
                    <code>{operation.operation_id}</code>

                    <p className="text-on-surface-variant">
                      {operation.domain} / {operation.outcome}
                    </p>

                    {operation.message && <p>{operation.message}</p>}
                  </div>
                ))}
              </ItemContent>
            </Item>
          </ItemGroup>
        </ItemSection>
      )}
    </div>
  )
}
