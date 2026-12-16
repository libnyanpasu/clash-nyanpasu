import { useId } from 'react'
import { Card, CardContent } from '@nyanpasu/ui/card'
import {
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
} from '@nyanpasu/ui/item-group'
import { useNyanpasuUpdate } from '@/components/providers/nyanpasu-update-provider'
import { m } from '@/paraglide/messages'
import { useAppUpdateChangelog } from '@nyanpasu/query'
import { AppUpdateChangelog } from '../../../_modules/app-update-changelog'

/**
 * Notes of every release between the installed and the offered version. With
 * no update on offer, the notes of the installed version itself.
 */
export default function UpdateChangelogSection() {
  const headingId = useId()
  const { currentVersion, snapshot } = useNyanpasuUpdate()
  const release = snapshot?.phase === 'up_to_date' ? null : snapshot?.release

  const version = release?.version ?? currentVersion

  // Shares its query with `AppUpdateChangelog`; a build without published
  // notes, such as a nightly, hides the section rather than leave it empty.
  const { data } = useAppUpdateChangelog(currentVersion, version)

  if (!release && data?.entries.length === 0) {
    return null
  }

  return (
    <ItemSection
      aria-labelledby={headingId}
      data-slot="about-update-changelog-section"
    >
      <ItemSectionHeader>
        <ItemSectionTitle id={headingId}>
          {m.settings_about_update_changelog_title({ version })}
        </ItemSectionTitle>
      </ItemSectionHeader>

      <Card>
        <CardContent className="px-5 py-5">
          <AppUpdateChangelog
            from={currentVersion}
            to={version}
            fallbackBody={release?.body}
          />
        </CardContent>
      </Card>
    </ItemSection>
  )
}
