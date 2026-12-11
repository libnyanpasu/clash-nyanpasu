import { CircularProgress } from '@nyanpasu/ui/progress'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../../_modules/settings-card'

/** What stands in for the credits until they are loaded. */
export default function CreditsStatus({
  error,
  isPending,
}: {
  error: unknown
  isPending: boolean
}) {
  if (isPending) {
    return (
      <div
        className="text-on-surface-variant flex items-center gap-2 px-2 text-sm"
        data-slot="credits-loading"
      >
        <CircularProgress className="size-4" indeterminate />
        {m.settings_about_credits_loading()}
      </div>
    )
  }

  if (error) {
    return (
      <p className="text-error px-2 text-sm" role="alert">
        {m.settings_about_credits_failed({ error: formatError(error) })}
      </p>
    )
  }

  return (
    <SettingsCard data-slot="credits-missing">
      <SettingsCardContent>
        <p className="text-on-surface-variant text-sm">
          {m.settings_about_credits_missing()}
        </p>
      </SettingsCardContent>
    </SettingsCard>
  )
}
