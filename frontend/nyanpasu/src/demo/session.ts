import type { RpcDescribeSnapshot } from '@/components/auth/capabilities'
import type { ConnectionDetailsTransport } from '@nyanpasu/rpc'
import type { ClashConnectionDetails_Serialize } from '@nyanpasu/rpc/types'

export interface ActiveDemoSession {
  connectionDetails?: ConnectionDetailsTransport<ClashConnectionDetails_Serialize>
  describeSnapshot: RpcDescribeSnapshot
  dispose: () => void
}

let activeDemoSession: ActiveDemoSession | null = null

export const getActiveDemoSession = (): ActiveDemoSession | null =>
  activeDemoSession

export const setActiveDemoSession = (
  session: ActiveDemoSession | null,
): void => {
  activeDemoSession = session
}
