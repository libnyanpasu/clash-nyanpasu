import { useId } from 'react'
import { Card, CardContent } from '@nyanpasu/ui/card'
import {
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { useNyanpasuUpdate } from '@/components/providers/nyanpasu-update-provider'
import { m } from '@/paraglide/messages'
import { AppUpdateChangelog } from '../../../_modules/app-update-changelog'

/** Notes of every release between the installed and the offered version. */
export default function UpdateChangelogSection() {
  const headingId = useId()
  const { currentVersion, snapshot } = useNyanpasuUpdate()
  const release = snapshot?.release

  if (!release || snapshot?.phase === 'up_to_date') {
    return null
  }

  return (
    <ItemSection
      aria-labelledby={headingId}
      data-slot="about-update-changelog-section"
    >
      <ItemSectionHeader>
        <ItemSectionTitle id={headingId}>
          {m.settings_about_update_changelog_title({
            version: release.version,
          })}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <Card>
        <CardContent className="px-5 py-5">
          <AppUpdateChangelog
            from={currentVersion}
            to={release.version}
            fallbackBody={release.body}
          />
        </CardContent>
      </Card>
    </ItemSection>
  )
}
