import { useCallback, useRef, useState } from 'react'
import { Snackbar } from '@nyanpasu/ui/snackbar'
import AnimatedLogo from '@/components/logo/animated-logo'
import { useNyanpasuUpdate } from '@/components/providers/nyanpasu-update-provider'
import { m } from '@/paraglide/messages'
import {
  advanceDebugUnlockTap,
  useDebugPageVisibility,
  type TapSequenceState,
} from '../../_modules/debug-visibility'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../_modules/settings-card'

export default function NyanpasuVersion() {
  const { currentVersion } = useNyanpasuUpdate()
  const { visible: isDebugVisible, unlock: unlockDebug } =
    useDebugPageVisibility()
  const tapStateRef = useRef<TapSequenceState>({ count: 0, lastTapAt: null })
  const [toastOpen, setToastOpen] = useState(false)

  const handleLogoActivate = useCallback(() => {
    if (isDebugVisible) {
      return
    }

    const result = advanceDebugUnlockTap(tapStateRef.current, Date.now())
    tapStateRef.current = result.next

    if (result.unlocked) {
      unlockDebug()
      setToastOpen(true)
    }
  }, [isDebugVisible, unlockDebug])

  return (
    <>
      <SettingsCard data-slot="about-version-card">
        <SettingsCardContent className="p-3">
          <div
            className="flex flex-col items-center gap-3 px-5 py-6"
            data-slot="about-version-hero"
          >
            <AnimatedLogo
              className="size-32"
              indeterminate
              onActivate={handleLogoActivate}
            />

            <div className="text-on-surface max-w-full truncate text-xl font-semibold">
              Clash Nyanpasu~(∠・ω&lt; )⌒☆
            </div>

            <span className="bg-surface-container-highest text-on-surface-variant rounded-full px-3 py-1 text-sm font-medium">
              {m.settings_label_about_version({ version: currentVersion })}
            </span>
          </div>
        </SettingsCardContent>
      </SettingsCard>

      <Snackbar open={toastOpen} onOpenChange={setToastOpen} duration={3000}>
        {m.settings_debug_unlocked_toast()}
      </Snackbar>
    </>
  )
}
