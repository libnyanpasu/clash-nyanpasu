import type { SkillAgent } from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { invokeMutation } from '../ipc/query-options'
import { useQueryApi } from '../provider/rpc-provider'

/**
 * Checks the bundled CLI and agent skill. Refresh on focus to pick up manual edits
 * to PATH or the agents' folders outside the app. Desktop only.
 */
export function useCliIntegration({
  enabled = true,
}: { enabled?: boolean } = {}) {
  const api = useQueryApi()

  return useQuery({
    ...api.queries.getCliIntegration(),
    enabled,
    refetchOnWindowFocus: true,
  })
}

/** Only the backend chooses the directory. Re-read both scopes after each Windows edit. */
export function useSetCliUserPath() {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const command = api.mutations.setCliUserPath()

  return useMutation({
    mutationKey: command.mutationKey,
    mutationFn: async (enabled: boolean) =>
      await invokeMutation(command, { enabled }),
    // A lost reply can still mean the registry write committed.
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: api.queries.getCliIntegration().queryKey,
      }),
  })
}

/**
 * Links the agent skill into one agent's folder, or copies it where links are refused. `force`
 * replaces a link to another folder; a folder the tool did not place is never replaced.
 */
export function useInstallAgentSkill() {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const command = api.mutations.installAgentSkill()

  return useMutation({
    mutationKey: command.mutationKey,
    mutationFn: async (input: { agent: SkillAgent; force: boolean }) =>
      await invokeMutation(command, input),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: api.queries.getCliIntegration().queryKey,
      }),
  })
}
