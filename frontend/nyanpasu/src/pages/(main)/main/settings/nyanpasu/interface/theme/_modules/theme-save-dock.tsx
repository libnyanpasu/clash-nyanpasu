import { FloatingSaveDock } from '@/components/floating-save-dock'
import { m } from '@/paraglide/messages'

/** The save actions for the theme: they stay while a save is in flight. */
export function ThemeSaveDock({
  dirty,
  applying,
  onDiscard,
  onApply,
}: {
  dirty: boolean
  applying: boolean
  onDiscard: () => void
  onApply: () => Promise<unknown>
}) {
  return (
    <FloatingSaveDock
      slot="theme-save-dock"
      visible={dirty || applying}
      dirty={dirty}
      saving={applying}
      discardLabel={m.settings_user_interface_theme_discard()}
      saveLabel={m.common_apply()}
      onDiscard={onDiscard}
      onSave={onApply}
    />
  )
}
