import { ActionSwap } from '@nyanpasu/ui/action-swap-text'
import { LinearProgress } from '@nyanpasu/ui/progress'
import type { useCoreUpdateTask } from '@/components/activity/bridges/core-download'
import { m } from '@/paraglide/messages'

export function CoreUpdateProgress({
  update: { progress, indeterminate, step, stateLabel },
  size = 'sm',
}: {
  update: ReturnType<typeof useCoreUpdateTask>
  size?: 'sm' | 'md'
}) {
  return (
    <div className="flex flex-col gap-1.5" aria-live="polite">
      <LinearProgress
        variant="wavy"
        size={size}
        value={progress}
        indeterminate={indeterminate}
      />

      {/* Byte counts tick in place; only the next step rolls in. */}
      <ActionSwap
        className="text-on-surface-variant text-xs tabular-nums"
        contentKey={stateLabel ? step : 'waiting'}
      >
        {stateLabel ?? m.settings_clash_core_manager_card_loading()}
      </ActionSwap>
    </div>
  )
}
