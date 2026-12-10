import { useEffect, useState } from 'react'
import { FloatingSaveDock } from '@/components/floating-save-dock'
import { m } from '@/paraglide/messages'

/** How long the dock confirms a saved theme before it leaves. */
const APPLIED_NOTICE_MS = 2000

/**
 * The unsaved-changes dock for the theme: after a save it confirms briefly
 * before leaving.
 */
export function ThemeSaveDock({
  dirty,
  applying,
  onDiscard,
  onApply,
}: {
  dirty: boolean
  applying: boolean
  onDiscard: () => void
  onApply: () => Promise<boolean>
}) {
  const [applied, setApplied] = useState(false)

  useEffect(() => {
    if (!applied) {
      return
    }

    const timer = setTimeout(() => setApplied(false), APPLIED_NOTICE_MS)

    return () => clearTimeout(timer)
  }, [applied])

  const status = applying
    ? m.settings_user_interface_theme_applying()
    : dirty
      ? m.settings_user_interface_theme_unsaved()
      : applied
        ? m.settings_user_interface_theme_applied()
        : null

  const handleApply = async () => {
    setApplied(await onApply())
  }

  const handleDiscard = () => {
    setApplied(false)
    onDiscard()
  }

  return (
    <FloatingSaveDock
      slot="theme-save-dock"
      status={status}
      dirty={dirty}
      saving={applying}
      discardLabel={m.settings_user_interface_theme_discard()}
      saveLabel={m.common_apply()}
      onDiscard={handleDiscard}
      onSave={handleApply}
    />
  )
}
