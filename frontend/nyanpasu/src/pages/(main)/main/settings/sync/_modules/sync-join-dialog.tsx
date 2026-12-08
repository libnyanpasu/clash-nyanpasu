import { useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@nyanpasu/ui/card'
import {
  ModalClose,
  ModalContent,
  ModalDescription,
  ModalTitle,
  useModal,
} from '@nyanpasu/ui/modal'
import { RadioCard, RadioGroup } from '@nyanpasu/ui/radio-group'
import { m } from '@/paraglide/messages'
import type { JoinStrategy } from '@nyanpasu/rpc/types'

export default function SyncJoinDialog({
  pending,
  onEnable,
}: {
  pending: boolean
  onEnable: (strategy: JoinStrategy) => Promise<boolean>
}) {
  const { setOpen } = useModal()
  const [strategy, setStrategy] = useState<JoinStrategy>('prefer_remote')

  const submit = async () => {
    if (await onEnable(strategy)) setOpen(false)
  }

  return (
    <ModalContent dismissible={!pending}>
      <Card
        variant="raised"
        className="w-[28rem] max-w-[calc(100vw-2rem)]"
        data-slot="sync-join-dialog"
      >
        <CardHeader className="flex-col items-start gap-2">
          <ModalTitle>{m.settings_sync_join_title()}</ModalTitle>
          <ModalDescription className="text-on-surface-variant text-sm">
            {m.settings_sync_join_description()}
          </ModalDescription>
        </CardHeader>

        <CardContent>
          <RadioGroup
            aria-label={m.settings_sync_join_title()}
            value={strategy}
            onValueChange={(value) => setStrategy(value as JoinStrategy)}
            disabled={pending}
          >
            <RadioCard
              value="prefer_remote"
              title={m.settings_sync_join_prefer_remote()}
              description={m.settings_sync_join_prefer_remote_description()}
            />
            <RadioCard
              value="prefer_local"
              title={m.settings_sync_join_prefer_local()}
              description={m.settings_sync_join_prefer_local_description()}
            />
            <RadioCard
              value="review"
              title={m.settings_sync_join_review()}
              description={m.settings_sync_join_review_description()}
            />
          </RadioGroup>
        </CardContent>

        <CardFooter className="gap-2">
          <Button
            variant="flat"
            loading={pending}
            disabled={pending}
            onClick={submit}
          >
            {m.settings_sync_enable()}
          </Button>
          <ModalClose variant="stroked" disabled={pending}>
            {m.common_cancel()}
          </ModalClose>
        </CardFooter>
      </Card>
    </ModalContent>
  )
}
