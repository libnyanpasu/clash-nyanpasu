import { useState } from 'react'
import { useCapabilities } from '@/components/auth/capabilities'
import { useProfileLookup } from '@/components/profile-label'
import { m } from '@/paraglide/messages'
import { isRemoteItem, useProfileMutations } from '@nyanpasu/query'
import { Button, useToast } from '@nyanpasu/ui'
import { useActivityControls } from './activity-controls'
import type { Notice } from './types'

export function SubscriptionRetry({ group }: { group: Notice[] }) {
  const { canCall, hasPermission } = useCapabilities()
  const controls = useActivityControls()
  if (controls && (controls.readOnly || controls.state !== 'ready')) return null
  if (!hasPermission('profile:write') || !canCall('update_profile')) return null
  return <RetryButton group={group} />
}

function RetryButton({ group }: { group: Notice[] }) {
  const profiles = useProfileLookup()
  const { update } = useProfileMutations()
  const { snackbar } = useToast()
  const [busy, setBusy] = useState(false)
  const members = group.flatMap(({ key, subscription }) => {
    if (!subscription) return []
    const profile = profiles.get(subscription.uid)
    return profile && isRemoteItem(profile) ? [{ key, ...subscription }] : []
  })
  if (!members.length) return null
  async function retry() {
    setBusy(true)
    const results = await Promise.allSettled(
      members.map(async ({ uid }) => {
        await update.mutateAsync({ uid, option: null })
      }),
    )
    setBusy(false)
    const failures = results.flatMap((result, index) =>
      result.status === 'rejected' ? [members[index].name] : [],
    )
    if (failures.length)
      snackbar({
        tone: 'error',
        message: m.activity_manual_refresh({ name: failures.join(', ') }),
      })
  }
  return (
    <Button size="xs" variant="tonal" loading={busy} onClick={retry}>
      {members.length === group.length && members.length > 1
        ? m.activity_retry_all()
        : m.activity_retry()}
    </Button>
  )
}
