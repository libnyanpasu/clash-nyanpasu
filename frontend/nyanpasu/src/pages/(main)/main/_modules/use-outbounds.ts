import { useMemo } from 'react'
import { useClashRules } from '@nyanpasu/query'

/** The outbound names the rules can route to, in rule order. */
export function useOutbounds() {
  const { data } = useClashRules()

  return useMemo(() => {
    const proxies =
      data?.rules
        .map((rule) => rule.proxy)
        .filter((proxy): proxy is string => !!proxy) ?? []

    return [...new Set(proxies)]
  }, [data])
}
