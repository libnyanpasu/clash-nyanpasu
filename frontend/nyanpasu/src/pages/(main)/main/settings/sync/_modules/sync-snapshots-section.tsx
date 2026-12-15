import HistoryRounded from '~icons/material-symbols/history-rounded'
import { Button } from '@nyanpasu/ui/button'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemLeading,
  ItemSection,
  ItemSectionDescription,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { formatDate } from '@/utils/date'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useSync } from '@nyanpasu/query'
import type { SnapshotSummary } from '@nyanpasu/rpc/types'

function SyncSnapshotItem({ snapshot }: { snapshot: SnapshotSummary }) {
  const sync = useSync()

  const handleRestore = useLockFn(async () => {
    try {
      await sync.restoreSnapshot.mutateAsync(snapshot.id)
      message(m.settings_sync_restored())
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <Item data-slot="sync-snapshot-item">
      <ItemLeading variant="tonal">
        <HistoryRounded />
      </ItemLeading>

      <ItemContent>
        <ItemTitle className="tabular-nums">
          {formatDate(snapshot.created_at, 'yyyy-MM-dd HH:mm')}
        </ItemTitle>

        <ItemDescription className="truncate" title={snapshot.items.join('\n')}>
          {m.settings_sync_snapshot_items({ count: snapshot.items.length })}
        </ItemDescription>
      </ItemContent>

      <ItemTrailing>
        <Button
          variant="stroked"
          disabled={sync.restoreSnapshot.isPending}
          onClick={handleRestore}
        >
          {m.settings_sync_restore()}
        </Button>
      </ItemTrailing>
    </Item>
  )
}

/** Local values sync replaced, each restorable as a whole. */
export default function SyncSnapshotsSection() {
  const { snapshots } = useSync()

  return (
    <ItemSection data-slot="sync-snapshots-section">
      <ItemSectionHeader>
        <ItemSectionTitle>{m.settings_sync_snapshots_title()}</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemSectionDescription>
        {m.settings_sync_snapshots_description()}
      </ItemSectionDescription>

      <ItemGroup>
        {snapshots.data?.map((snapshot) => (
          <SyncSnapshotItem key={snapshot.id} snapshot={snapshot} />
        ))}

        {snapshots.data?.length === 0 && (
          <Item>
            <ItemContent>
              <ItemDescription>
                {m.settings_sync_no_snapshots()}
              </ItemDescription>
            </ItemContent>
          </Item>
        )}
      </ItemGroup>
    </ItemSection>
  )
}
