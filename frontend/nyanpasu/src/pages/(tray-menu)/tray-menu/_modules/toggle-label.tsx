import TextMarquee from '@nyanpasu/ui/text-marquee'
import { m } from '@/paraglide/messages'

/**
 * The name of a toggle tile, which may scroll, above its state on a line of
 * its own, so the state is always readable.
 */
export function ToggleLabel({
  name,
  active,
}: {
  name: string
  active: boolean
}) {
  return (
    <span className="flex w-full min-w-0 flex-col">
      <TextMarquee className="w-full min-w-0">{name}</TextMarquee>

      <span data-slot="tray-menu-toggle-state" className="text-xs font-normal">
        {active ? m.common_enabled() : m.common_disabled()}
      </span>
    </span>
  )
}
