import DataObjectRounded from '~icons/material-symbols/data-object-rounded'
import { Button } from '@nyanpasu/ui/button'
import { m } from '@/paraglide/messages'
import { rpc } from '@/services/rpc'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { cn } from '@nyanpasu/utils'
import { useDnsDraft } from './dns-draft'

/**
 * Saves or discards the draft as a whole. A failed save keeps the draft, so
 * the core's complaint can be fixed in place.
 */
export default function DnsSaveBar() {
  const { dirty, dirtyPages, saving, save, discard } = useDnsDraft()

  const handleSave = useLockFn(async () => {
    try {
      await save()
    } catch (error) {
      message(`${m.settings_clash_dns_save_failed()}\n${formatError(error)}`, {
        title: 'Error',
        kind: 'error',
        error,
      })
    }
  })

  // The editor window edits the saved settings, not this page's draft.
  const handleOpenEditor = useLockFn(async () => {
    if (dirty) {
      message(m.settings_clash_dns_yaml_unsaved_notice(), { kind: 'warning' })
      return
    }

    try {
      await rpc.createEditorWindow('dns-hosts', null)
    } catch (error) {
      message(formatError(error), { title: 'Error', kind: 'error', error })
    }
  })

  return (
    <div
      className={cn(
        'sticky bottom-0 z-10 flex flex-wrap items-center gap-2 py-3',
        'bg-surface/90 backdrop-blur',
      )}
      data-slot="dns-save-bar"
    >
      <Button
        className="flex items-center gap-1 px-4"
        variant="stroked"
        onClick={handleOpenEditor}
      >
        <DataObjectRounded className="size-5" />
        <span>{m.settings_clash_dns_yaml_open()}</span>
      </Button>

      <div className="flex-1" />

      {dirtyPages.length > 0 && (
        <span
          className="text-on-surface-variant text-sm"
          data-slot="dns-save-bar-dirty-pages"
        >
          {m.settings_clash_dns_dirty_pages({ count: dirtyPages.length })}
        </span>
      )}

      <Button variant="stroked" disabled={!dirty || saving} onClick={discard}>
        {m.settings_clash_dns_discard()}
      </Button>

      <Button
        variant="flat"
        disabled={!dirty || saving}
        loading={saving}
        onClick={handleSave}
      >
        {m.settings_clash_dns_save()}
      </Button>
    </div>
  )
}
