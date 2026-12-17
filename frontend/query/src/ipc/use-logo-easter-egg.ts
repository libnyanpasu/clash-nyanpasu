import { type LogoEasterEgg } from '@nyanpasu/rpc/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useQueryApi } from '../provider/rpc-provider'

const queryKey = ['getLogoEasterEgg'] as const

/** How long after the local midnight to ask again, so the backend's day turned. */
const AFTER_MIDNIGHT_MS = 1000

/** Milliseconds from `now` until just after the next local midnight. */
export function untilTomorrow(now: Date): number {
  const tomorrow = new Date(now)
  tomorrow.setHours(24, 0, 0, 0)

  return tomorrow.getTime() - now.getTime() + AFTER_MIDNIGHT_MS
}

/**
 * The look the logo wears today, asked again when the day turns, and the
 * developer preview that replaces it. The backend owns both; it exists on
 * the desktop only, so other surfaces pass `enabled: false`.
 */
export const useLogoEasterEgg = ({ enabled }: { enabled: boolean }) => {
  const api = useQueryApi()
  const queryClient = useQueryClient()

  const query = useQuery({
    queryKey,
    queryFn: async () => await api.getLogoEasterEgg(),
    enabled,
    refetchInterval: () => untilTomorrow(new Date()),
  })

  const mutation = useMutation({
    mutationFn: async (egg: LogoEasterEgg | null) =>
      await api.setLogoEasterEggPreview(egg),
    onSuccess: () => queryClient.invalidateQueries({ queryKey }),
  })

  return { query, mutation }
}
