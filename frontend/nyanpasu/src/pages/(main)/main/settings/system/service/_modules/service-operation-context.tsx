import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import { useVpnConsent } from '@/hooks/use-vpn-consent'
import { m } from '@/paraglide/messages'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import {
  useClashSystemSetting,
  useServiceMode,
  useServiceView,
  useSystemService,
} from '@nyanpasu/query'

export type ServiceOperation =
  | 'install'
  | 'start'
  | 'restart'
  | 'stop'
  | 'update'
  | 'uninstall'
  | 'enable_mode'
  | 'disable_mode'

export interface ServiceOperationFailure {
  operation: ServiceOperation
  error: unknown
}

export interface ServiceOperationContextValue {
  pending: ServiceOperation | null
  failure: ServiceOperationFailure | null
  run: (operation: ServiceOperation) => Promise<void>
}

const ServiceOperationContext =
  createContext<ServiceOperationContextValue | null>(null)

export function ServiceOperationProvider({ children }: PropsWithChildren) {
  const view = useServiceView()
  const serviceMode = useServiceMode()
  const { upsert } = useSystemService({ enabled: false })
  const isMobileApp = useMatchesPlatform('mobile')
  const tunMode = useClashSystemSetting('enable_tun_mode', {
    enabled: isMobileApp,
  })
  const requestVpnConsent = useVpnConsent()

  const [pending, setPending] = useState<ServiceOperation | null>(null)
  const [failure, setFailure] = useState<ServiceOperationFailure | null>(null)
  const previousKindRef = useRef(view.kind)

  useEffect(() => {
    if (previousKindRef.current !== view.kind) {
      // Leaving `busy` is the outcome of the operation whose failure this shows.
      if (previousKindRef.current !== 'busy') {
        setFailure(null)
      }
      previousKindRef.current = view.kind
    }
  }, [view.kind])

  // Without the service, TUN on a phone needs the VPN. Without consent it is
  // turned off first, so that the core never moves with it on.
  const keepTunOnlyWithVpn = async () => {
    if (!isMobileApp || !tunMode.value || (await requestVpnConsent())) {
      return
    }

    await tunMode.upsert(false)
    await message(m.settings_system_proxy_tun_mode_vpn_refused_off(), {
      title: m.settings_system_proxy_tun_mode_label(),
    })
  }

  const run = useLockFn(async (operation: ServiceOperation) => {
    setPending(operation)

    try {
      if (operation === 'disable_mode') {
        await keepTunOnlyWithVpn()
      }

      if (operation === 'enable_mode' || operation === 'disable_mode') {
        await serviceMode.mutate(operation === 'enable_mode')
      } else {
        await upsert.mutateAsync(operation)
      }

      setFailure(null)
    } catch (error) {
      setFailure({ operation, error })
    } finally {
      setPending(null)
    }
  })

  const value = useMemo(
    () => ({
      pending,
      failure,
      run,
    }),
    [pending, failure, run],
  )

  return (
    <ServiceOperationContext.Provider value={value}>
      {children}
    </ServiceOperationContext.Provider>
  )
}

export function useServiceOperation() {
  const context = useContext(ServiceOperationContext)

  if (context === null) {
    throw new Error(
      'useServiceOperation must be used within a ServiceOperationProvider',
    )
  }

  return context
}
