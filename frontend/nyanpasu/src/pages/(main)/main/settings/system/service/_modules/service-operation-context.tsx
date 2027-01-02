import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react'
import type { Feedback } from '@/components/providers/feedback-provider'
import { formatError } from '@/utils'
import { describeError } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import {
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
  feedback: Feedback
}

export interface ServiceOperationContextValue {
  serviceMode: ReturnType<typeof useServiceMode>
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

  const [pending, setPending] = useState<ServiceOperation | null>(null)
  const [failure, setFailure] = useState<ServiceOperationFailure | null>(null)
  const previousKindRef = useRef(view.kind)

  useEffect(() => {
    if (previousKindRef.current !== view.kind) {
      previousKindRef.current = view.kind
      setFailure(null)
    }
  }, [view.kind])

  const run = useLockFn(async (operation: ServiceOperation) => {
    setPending(operation)

    try {
      if (operation === 'enable_mode' || operation === 'disable_mode') {
        await serviceMode.mutate(operation === 'enable_mode')
      } else {
        await upsert.mutateAsync(operation)
      }

      setFailure(null)
    } catch (error) {
      setFailure({
        operation,
        feedback: {
          kind: 'error',
          ...(await describeError(formatError(error), error)),
        },
      })
    } finally {
      setPending(null)
    }
  })

  const value = useMemo(
    () => ({
      serviceMode,
      pending,
      failure,
      run,
    }),
    [serviceMode, pending, failure, run],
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
