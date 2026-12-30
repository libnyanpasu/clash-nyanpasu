import type { RpcMutationOutcome_Serialize } from '@nyanpasu/rpc/types'

/** What a mutation answers once it has committed. */
export const committed = <T>(value: T): RpcMutationOutcome_Serialize<T> => ({
  status: 'committed',
  value,
  commits: [],
  notifications_pending: false,
})
