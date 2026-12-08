import { Button } from '@nyanpasu/ui/button'
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nyanpasu/ui/dialog'
import { Modal, ModalTrigger } from '@nyanpasu/ui/modal'
import { RequireCapability } from '@/components/auth/capabilities'
import { UsageNoticeContent } from '@/components/usage-notice/usage-notice-content'
import { m } from '@/paraglide/messages'
import { getLocale } from '@/paraglide/runtime'
import { formatDate } from '@/utils/date'
import { useFirstRunStatus } from '@nyanpasu/query'
import {
  ItemContainer,
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
  SettingsCard,
  SettingsCardContent,
} from '../../../_modules/settings-card'

export function UsageNoticeRow() {
  return (
    <RequireCapability permission="settings:read">
      <AcceptedUsageNoticeRow />
    </RequireCapability>
  )
}

function AcceptedUsageNoticeRow() {
  const { data } = useFirstRunStatus()
  const notice = data?.notice
  if (notice?.kind !== 'accepted') return null

  const accepted = m.settings_about_usage_notice_accepted({
    date: formatDate(notice.accepted_at, 'PPp', getLocale()),
    revision: notice.revision,
  })
  return (
    <Modal>
      <SettingsCard data-slot="usage-notice-row">
        <SettingsCardContent>
          <ItemContainer>
            <ItemLabel>
              <ItemLabelText>
                {m.settings_about_usage_notice_title()}
              </ItemLabelText>
              <ItemLabelDescription>{accepted}</ItemLabelDescription>
            </ItemLabel>
            <ModalTrigger asChild>
              <Button type="button" variant="stroked">
                {m.settings_about_usage_notice_view()}
              </Button>
            </ModalTrigger>
          </ItemContainer>
        </SettingsCardContent>
      </SettingsCard>
      <DialogContent size="lg" data-slot="usage-notice-dialog">
        <DialogHeader>
          <DialogTitle>{m.settings_about_usage_notice_title()}</DialogTitle>
          <DialogDescription>{accepted}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <h3 className="mb-3 text-sm font-medium">
            {m.settings_about_usage_notice_current_text()}
          </h3>
          <UsageNoticeContent />
        </DialogBody>
        <DialogFooter>
          <DialogClose>{m.settings_about_usage_notice_close()}</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}
