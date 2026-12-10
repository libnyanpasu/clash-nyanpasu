import { useMemo } from 'react'
import { useClashSystemSettings, useConfigFeatures } from '@nyanpasu/query'
import type {
  DnsSettings,
  FallbackFilter,
  OneOrMany,
} from '@nyanpasu/rpc/types'

/**
 * The saved DNS settings. Their fields have serde defaults, so the generated
 * type marks them optional, but the backend serializes every one.
 */
export type DnsValues = Required<Omit<DnsSettings, 'fallback-filter'>> & {
  'fallback-filter': Required<FallbackFilter>
}

export type Hosts = Record<string, OneOrMany>

/** The `dns` and `hosts` settings, which are saved together. */
export type DnsDraft = {
  dns: DnsValues
  hosts: Hosts
}

/** The saved DNS settings and the selected core's DNS features. */
export const useSavedDns = () => {
  const { query } = useClashSystemSettings()

  const features = useConfigFeatures()

  const saved = useMemo<DnsDraft | undefined>(
    () =>
      query.data?.dns && query.data.hosts
        ? { dns: query.data.dns as DnsValues, hosts: query.data.hosts }
        : undefined,
    [query.data],
  )

  return { saved, features: features.data?.dns }
}
