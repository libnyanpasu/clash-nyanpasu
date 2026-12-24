import type {
  ApplicationPreferencesPatch_Deserialize,
  ApplicationSettings_Serialize,
  ClashConfig,
  ClashSettings,
  ClashSettingsPatch_Deserialize,
  ClashSystemPatch_Deserialize,
  NyanpasuAppConfig_Serialize,
  RpcUnitMutationOutcome_Serialize,
  SystemSettingsPatch_Deserialize,
} from '@nyanpasu/rpc/types'
import {
  useMutation,
  useQuery,
  useQueryClient,
  type MutationKey,
  type NetworkMode,
  type QueryKey,
} from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'
import { invokeMutation, invokeQuery } from './query-options'

type ConfigQuery<TConfig> = {
  queryKey: QueryKey
  queryFn?: (context: never) => TConfig | Promise<TConfig>
}

type ConfigMutation<TPatch> = {
  mutationKey?: MutationKey
  mutationFn?: (
    input: { patch: TPatch },
    context: never,
  ) => Promise<RpcUnitMutationOutcome_Serialize>
}

type QueryApi = ReturnType<typeof useQueryApi>
type ConfigOptions = { enabled?: boolean; networkMode?: NetworkMode }

/** The safe and the full application config queries, which a patch refreshes. */
const appSettingsKeys = (api: QueryApi) => [
  api.queries.getAppSettings().queryKey,
  api.queries.getAppConfig().queryKey,
]

/** The safe and the full persistent clash config queries. */
const clashSettingsKeys = (api: QueryApi) => [
  api.queries.getClashSettings().queryKey,
  api.queries.getClashConfig().queryKey,
]

/**
 * `refreshKeys` are every query that reads the patched config: the safe view
 * and the full one are cached separately, so a patch must refresh both.
 */
const useTypedConfig = <TConfig, TPatch>(
  configQuery: ConfigQuery<TConfig>,
  patchConfig: ConfigMutation<TPatch>,
  refreshKeys: readonly QueryKey[],
  options?: ConfigOptions,
) => {
  const queryClient = useQueryClient()
  const network = options?.networkMode
    ? { networkMode: options.networkMode }
    : {}

  const query = useQuery({
    ...network,
    queryKey: configQuery.queryKey,
    queryFn: async () => await invokeQuery(configQuery),
    enabled: options?.enabled,
  })

  const upsert = useMutation({
    ...network,
    mutationKey: patchConfig.mutationKey,
    // Returns the whole MutationOutcome so the MutationCache can see
    // `committed_degraded`: a settings change whose side effects degraded is
    // still committed, so it stays on the success path. Do not collapse it to
    // a bare value.
    mutationFn: async (patch: TPatch) => {
      return await invokeMutation(patchConfig, { patch })
    },
    // Returning the refetch keeps the patch pending until the config is read
    // back, so the next patch is built from saved values, not stale ones.
    onSuccess: () =>
      Promise.all(
        refreshKeys.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  })

  return {
    query,
    upsert,
  }
}

const useTypedConfigField = <
  TConfig,
  TPatch,
  K extends keyof TConfig,
  TClearable extends keyof TPatch = never,
>(
  { query, upsert: update }: ReturnType<typeof useTypedConfig<TConfig, TPatch>>,
  key: K,
) => {
  // Read only what is returned: React Query re-renders an observer for each
  // result field it read, so enumerating the result (a rest spread) made every
  // consumer re-render on each fetch start and end.
  const data = query.data
  const value = data?.[key]

  /**
   * A composite field (for example `mixed_port`) takes a nested patch: pass
   * only the sub-fields to change. Only a `TClearable` field (for example
   * `socks_port`) takes `null`, which clears it; any other field reads JSON
   * `null` as "not set", so the patch would silently change nothing.
   * Does nothing until the config has loaded.
   */
  const upsert = async (
    value: K extends keyof TPatch
      ? K extends TClearable
        ? Exclude<TPatch[K], undefined>
        : NonNullable<TPatch[K]>
      : never,
  ) => {
    if (!data) {
      return
    }

    await update.mutateAsync({ [key]: value } as TPatch)
  }

  return {
    value,
    upsert,
    /** Whether a patch is in flight. */
    isPending: update.isPending,
    refetch: query.refetch,
  }
}

/**
 * Ordinary application preferences only (`settings` scope). System-affecting
 * fields use `useSystemSettings`; host-bound hotkeys, service mode and the core
 * selection use their own commands. Keep nested patches optional when they are
 * untouched.
 */
type AppConfigPatch = Partial<ApplicationPreferencesPatch_Deserialize>

/**
 * The application settings the interface reads (`ApplicationSettings`): the
 * secret-free view, so ordinary readers need only `read`. The PAC URL and the
 * default latency test URL are reduced to `pac_configured` and
 * `latency_test_configured`; an editor that needs the URL itself uses
 * `useFullSettings`. A patch refreshes both views.
 *
 * @example
 * ```tsx
 * const { query, upsert } = useSettings()
 *
 * upsert.mutate({ theme_mode: 'dark' })
 * ```
 */
export const useSettings = (options?: ConfigOptions) => {
  const api = useQueryApi()
  return useTypedConfig<ApplicationSettings_Serialize, AppConfigPatch>(
    api.queries.getAppSettings(),
    api.mutations.patchAppConfig(),
    appSettingsKeys(api),
    options,
  )
}

/**
 * One field of the application settings, addressed by its typed name.
 *
 * @example
 * ```tsx
 * const { value, upsert } = useSetting('theme_mode')
 * ```
 */
export const useSetting = <K extends keyof ApplicationSettings_Serialize>(
  key: K,
  options?: { enabled?: boolean },
) => {
  return useTypedConfigField(useSettings(options), key)
}

/** Desktop-only preference. Neither general settings patch accepts this field. */
export function useActivityNotifications() {
  const api = useQueryApi()
  const client = useQueryClient()
  const { value } = useSetting('enable_activity_notifications')
  const update = useMutation({
    ...api.mutations.setActivityNotifications(),
    onSuccess: () =>
      Promise.all(
        appSettingsKeys(api).map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      ),
  })

  return { value, update }
}

/**
 * The full application config (`NyanpasuAppConfig`, `sensitive_read`), for the
 * editors of a field the safe view reduces to a flag: the default latency test
 * URL and the PAC URL. Ordinary readers must use `useSettings`.
 */
export const useFullSettings = (options?: { enabled?: boolean }) => {
  const api = useQueryApi()
  return useTypedConfig<NyanpasuAppConfig_Serialize, AppConfigPatch>(
    api.queries.getAppConfig(),
    api.mutations.patchAppConfig(),
    appSettingsKeys(api),
    options,
  )
}

/**
 * One field of the full application config, for an editor of a field the safe
 * view omits.
 *
 * @example
 * ```tsx
 * const { value, upsert } = useFullSetting('default_latency_test')
 * ```
 */
export const useFullSetting = <K extends keyof NyanpasuAppConfig_Serialize>(
  key: K,
  options?: { enabled?: boolean },
) => {
  return useTypedConfigField(useFullSettings(options), key)
}

/**
 * The system-affecting application settings (`system` scope): autostart, the
 * system proxy with its guard and bypass list, and the PAC URL. It reads the
 * safe view like `useSettings`, so the PAC URL is only written through it.
 *
 * @example
 * ```tsx
 * const { query, upsert } = useSystemSettings()
 *
 * upsert.mutate({ enable_system_proxy: true })
 * ```
 */
export const useSystemSettings = (options?: { enabled?: boolean }) => {
  const api = useQueryApi()
  return useTypedConfig<
    ApplicationSettings_Serialize,
    SystemSettingsPatch_Deserialize
  >(
    api.queries.getAppSettings(),
    api.mutations.patchSystemSettings(),
    appSettingsKeys(api),
    options,
  )
}

/**
 * One system-affecting application setting that the safe view carries,
 * addressed by its typed name.
 *
 * @example
 * ```tsx
 * const { value, upsert } = useSystemSetting('enable_system_proxy')
 * ```
 */
export const useSystemSetting = <
  K extends keyof ApplicationSettings_Serialize &
    keyof SystemSettingsPatch_Deserialize,
>(
  key: K,
  options?: { enabled?: boolean },
) => {
  return useTypedConfigField<
    ApplicationSettings_Serialize,
    SystemSettingsPatch_Deserialize,
    K
  >(useSystemSettings(options), key)
}

/**
 * The full application config (`sensitive_read`) written under the `system`
 * scope, for the editor of a system setting the safe view reduces to a flag:
 * the network rules, which name the user's Wi-Fi networks and gateway MAC
 * addresses. Ordinary readers must use `useSystemSettings`.
 */
export const useFullSystemSettings = () => {
  const api = useQueryApi()
  return useTypedConfig<
    NyanpasuAppConfig_Serialize,
    SystemSettingsPatch_Deserialize
  >(
    api.queries.getAppConfig(),
    api.mutations.patchSystemSettings(),
    appSettingsKeys(api),
  )
}

/**
 * One system-affecting setting of the full application config, for an editor
 * of a field the safe view omits.
 *
 * @example
 * ```tsx
 * const { value, upsert } = useFullSystemSetting('network_automation')
 * ```
 */
export const useFullSystemSetting = <
  K extends keyof NyanpasuAppConfig_Serialize &
    keyof SystemSettingsPatch_Deserialize,
>(
  key: K,
) => {
  return useTypedConfigField<
    NyanpasuAppConfig_Serialize,
    SystemSettingsPatch_Deserialize,
    K
  >(useFullSystemSettings(), key)
}

/**
 * The persistent clash settings the interface reads (`ClashSettings`): the
 * secret-free view, without the web UI templates. Writes only the ordinary
 * settings (`settings` scope); the control plane uses `useClashSystemSettings`.
 */
export const useClashSettings = (options?: { enabled?: boolean }) => {
  const api = useQueryApi()
  return useTypedConfig<ClashSettings, ClashSettingsPatch_Deserialize>(
    api.queries.getClashSettings(),
    api.mutations.patchClashConfig(),
    clashSettingsKeys(api),
    options,
  )
}

/**
 * One field of the persistent clash settings, addressed by its typed name. Any
 * field can be read; `upsert` accepts only the ordinary fields, and is typed
 * `never` for a control-plane field (use `useClashSystemSetting` to write it).
 *
 * @example
 * ```tsx
 * const { value, upsert } = useClashSetting('expand_include_all')
 * ```
 */
export const useClashSetting = <K extends keyof ClashSettings>(
  key: K,
  options?: { enabled?: boolean },
) => {
  return useTypedConfigField<ClashSettings, ClashSettingsPatch_Deserialize, K>(
    useClashSettings(options),
    key,
  )
}

/**
 * The full persistent clash config (`ClashConfig`, `sensitive_read`), written
 * through the control-plane request (`system` scope): controller, ports, TUN,
 * transparent capture, the DNS and hosts tables, web UI templates and the
 * field filter. It is the editor
 * of the control plane, so it keeps the web UI templates the safe view omits.
 */
export const useClashSystemSettings = (options?: { enabled?: boolean }) => {
  const api = useQueryApi()
  return useTypedConfig<ClashConfig, ClashSystemPatch_Deserialize>(
    api.queries.getClashConfig(),
    api.mutations.patchClashSystemConfig(),
    clashSettingsKeys(api),
    options,
  )
}

/**
 * The clash fields whose patch is a double option, so `null` clears them. The
 * generated patch type cannot tell them apart from the other fields.
 */
type ClearableClashField =
  'socks_port' | 'http_port' | 'redir_port' | 'tproxy_port'

/**
 * One control-plane field of the full persistent clash config, addressed by
 * its typed name.
 *
 * @example
 * ```tsx
 * const { value, upsert } = useClashSystemSetting('enable_tun_mode')
 * ```
 */
export const useClashSystemSetting = <
  K extends keyof ClashConfig & keyof ClashSystemPatch_Deserialize,
>(
  key: K,
  options?: { enabled?: boolean },
) => {
  return useTypedConfigField<
    ClashConfig,
    ClashSystemPatch_Deserialize,
    K,
    ClearableClashField
  >(useClashSystemSettings(options), key)
}
