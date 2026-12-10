import { useMemo } from 'react'
import { ClashProxiesProviderQueryItem } from '@nyanpasu/query'

const clampPercentage = (value: number) => Math.min(100, Math.max(0, value))

// Providers may send garbage negative counters; usage never goes below zero.
const nonNegative = (value: number) => Math.max(0, value)

export const useProxiesSubscription = (data: ClashProxiesProviderQueryItem) => {
  return useMemo(() => {
    let progress = 0
    let total = 0
    let used = 0
    let upload = 0
    let download = 0
    let expire = 0

    // A provider without a subscription header reports null usage.
    const subscriptionInfo = data.subscriptionInfo
    const hasSubscriptionInfo = subscriptionInfo != null

    if (hasSubscriptionInfo) {
      total = nonNegative(subscriptionInfo.Total)

      upload = nonNegative(subscriptionInfo.Upload)
      download = nonNegative(subscriptionInfo.Download)
      used = upload + download
      expire = subscriptionInfo.Expire

      if (total > 0) {
        progress = clampPercentage((used / total) * 100)
      }
    }

    return {
      progress,
      total,
      used,
      upload,
      download,
      expire,
      hasSubscriptionInfo,
    }
  }, [data])
}
