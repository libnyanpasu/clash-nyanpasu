import { useCapabilities } from '@/components/auth/capabilities'
import { useBlockTask } from '@/components/providers/block-task-provider'
import {
  getServiceModuleHint,
  useServiceManagement,
} from '@/hooks/use-service-management'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import {
  useClashSetting,
  useClashSettings,
  useClashSystemSetting,
  useClashSystemSettings,
  useQueryApi,
  useServiceView,
  useSetting,
  useSystemSetting,
} from '@nyanpasu/query'
import { useQuery, useQueryClient } from '@tanstack/react-query'

export const useSystemProxy = () => {
  // Android has no system proxy an app may set.
  const isMobileApp = useMatchesPlatform('mobile')
  const { canCall } = useCapabilities()
  const canControl = canCall('patch_system_settings')
  const systemProxy = useSystemSetting('enable_system_proxy', {
    enabled: canCall('get_app_settings'),
  })

  const blockTask = useBlockTask('system-proxy', async () => {
    if (!canControl) return
    await systemProxy.upsert(!systemProxy.value)
  })

  return {
    ...blockTask,
    visible: !isMobileApp,
    isActive: Boolean(systemProxy.value),
    disabled: !canControl,
  }
}

export const useTunMode = () => {
  const { hasPermissions, canCall } = useCapabilities()
  // The full config is where TUN is written, and it is sensitive: a caller
  // that may not both write the system and read it uses the safe view.
  const canControl =
    hasPermissions(['system:write', 'settings:read']) &&
    canCall('get_clash_config') &&
    canCall('patch_clash_system_config')
  const tunSafe = useClashSetting('enable_tun_mode', { enabled: !canControl })
  const tunMode = useClashSystemSetting('enable_tun_mode', {
    enabled: canControl,
  })
  const tunValue = canControl ? tunMode.value : tunSafe.value
  const transparentProxy = useClashSetting('transparent_proxy')
  const serviceManagement = useServiceManagement()
  const service = useServiceView()
  const moduleHint =
    service.kind === 'ready' && !service.modeEnabled
      ? null
      : getServiceModuleHint(service.kind)
  const serviceHint = moduleHint ?? m.service_module_hint_enable_mode()
  // Why the saved setting captures nothing, where only the service can.
  const inactiveReason =
    serviceManagement === 'external' &&
    tunValue &&
    service.coreHost === 'local' &&
    service.kind !== 'loading' &&
    !service.hostSwitching
      ? m.settings_system_proxy_tun_mode_not_in_effect_reason({
          hint: serviceHint,
        })
      : null
  const disabled =
    !canControl ||
    (!tunValue &&
      transparentProxy.value?.mode != null &&
      transparentProxy.value.mode !== 'disabled')

  const blockTask = useBlockTask('tun-mode', async () => {
    // On Android only the service may create the TUN device, not the app's own
    // core.
    if (
      serviceManagement === 'external' &&
      !tunValue &&
      service.coreHost !== 'service'
    ) {
      await message(
        m.settings_system_proxy_tun_mode_requires_service({
          hint: serviceHint,
        }),
        { title: m.settings_system_proxy_tun_mode_label() },
      )
      return
    }

    await tunMode.upsert(!tunValue)
  })

  return {
    ...blockTask,
    isActive: Boolean(tunValue),
    disabled,
    inactiveReason,
  }
}

export const useTransparentProxy = () => {
  const supportedHost = useMatchesPlatform({
    surface: 'desktop',
    clientOs: 'linux',
  })
  const core = useSetting('core')
  const serviceMode = useSetting('enable_service_mode')
  const { hasPermissions, canCall } = useCapabilities()
  const canControl =
    hasPermissions(['system:write', 'settings:read']) &&
    canCall('get_clash_config') &&
    canCall('patch_clash_system_config')
  const clash = useClashSystemSettings({ enabled: canControl })
  const clashSafe = useClashSettings({ enabled: !canControl })
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const supportedCore = core.value === 'mihomo' || core.value === 'mihomo-alpha'
  const visible = supportedHost && supportedCore
  const config = canControl ? clash.query.data : clashSafe.query.data
  const mode = config?.transparent_proxy?.mode ?? 'disabled'
  const isActive = mode !== 'disabled'
  const statusOptions = api.queries.getTransparentProxyStatusSummary()
  const status = useQuery({
    ...statusOptions,
    enabled: visible && Boolean(serviceMode.value),
    refetchInterval: serviceMode.value ? 2000 : false,
  })
  const task = useBlockTask('transparent-proxy', async () => {
    if (!config) return
    await clash.upsert.mutateAsync({
      transparent_proxy: { mode: isActive ? 'disabled' : 'tproxy' },
      ...(!isActive && !config.tproxy_port
        ? { tproxy_port: { kind: 'fixed', start_port: 7894 } }
        : {}),
    })
    await queryClient.invalidateQueries({ queryKey: statusOptions.queryKey })
  })
  const disabled =
    !canControl ||
    !config ||
    (!isActive &&
      (!serviceMode.value ||
        status.data?.supported !== true ||
        config.enable_tun_mode))
  const reason = !serviceMode.value
    ? m.settings_clash_transparent_proxy_service_mode_required()
    : config?.enable_tun_mode && !isActive
      ? m.error_transparent_proxy_tun_conflict()
      : status.isError
        ? m.settings_clash_transparent_proxy_status_unavailable()
        : status.isPending && serviceMode.value
          ? m.settings_clash_transparent_proxy_status_loading()
          : status.data && !status.data.supported
            ? m.settings_clash_transparent_proxy_status_unsupported()
            : undefined
  const applied = isActive
    ? status.data?.active && status.data.mode === mode
    : !status.data?.active

  const execute = async () => {
    try {
      await task.execute()
    } catch (error) {
      message(formatError(error), { title: 'Error', kind: 'error', error })
    }
  }
  return {
    visible,
    serviceModeEnabled: Boolean(serviceMode.value),
    isActive,
    isPending: task.isPending,
    disabled,
    reason,
    applied,
    status: status.data,
    mode,
    execute,
  }
}
