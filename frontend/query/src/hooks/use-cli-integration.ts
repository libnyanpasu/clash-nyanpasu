import type { SkillAgent } from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { invokeMutation } from '../ipc/query-options'
import { useQueryApi } from '../provider/rpc-provider'

/**
 * What the bundled `nyanpasu-cli` reports about itself and the agent skill: whether it can be
 * called by name, and where each agent stands with the skill. The user fixes `PATH` and agent
 * folders outside the app, so it refreshes when the window regains focus. Desktop only.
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
