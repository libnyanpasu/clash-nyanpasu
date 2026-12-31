import { useRef, type ReactNode } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogAnchor,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@nyanpasu/ui/alert-dialog'
import { m } from '@/paraglide/messages'
import type { IconSetPreset } from './icon-set-presets'

/**
 * Asks before a preset replaces the user's custom icons. It is controlled: a
 * radio choice opens it, and only when there is something to lose.
 */
export function IconReplaceDialog({
  open,
  onOpenChange,
  count,
  preset,
  onConfirm,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  count: number
  preset: IconSetPreset | undefined
  onConfirm: (preset: IconSetPreset) => void
  /** The choices that open the dialog, which it animates from. */
  children: ReactNode
}) {
  const choicesRef = useRef<HTMLDivElement>(null)

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogAnchor ref={choicesRef} asChild>
        {children}
      </AlertDialogAnchor>

      <AlertDialogContent
        tone="destructive"
        data-slot="icon-replace-dialog"
        // An arrow key moves focus to the preset before asking, so send it back
        // to the choice that is still selected.
        onCloseAutoFocus={(event) => {
          const selected = choicesRef.current?.querySelector<HTMLElement>(
            '[role="radio"][aria-checked="true"]',
          )
          if (selected) {
            event.preventDefault()
            selected.focus()
          }
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {m.settings_nyanpasu_tray_icon_replace_title()}
          </AlertDialogTitle>

          <AlertDialogDescription>
            {m.settings_nyanpasu_tray_icon_replace_description({
              count,
              preset: preset?.label() ?? '',
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>

        <AlertDialogFooter>
          <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>

          <AlertDialogAction onClick={() => preset && onConfirm(preset)}>
            {m.settings_nyanpasu_tray_icon_replace_confirm()}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
