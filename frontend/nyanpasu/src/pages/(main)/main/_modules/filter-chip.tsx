import { InputChip } from '@nyanpasu/ui/chip'
import { m } from '@/paraglide/messages'
import { cn } from '@nyanpasu/utils'

export default function FilterChip({
  label,
  title,
  onRemove,
  className,
}: {
  /** "Dimension: value" */
  label: string
  title?: string
  onRemove: () => void
  className?: string
}) {
  return (
    <span
      className={cn('inline-flex shrink-0', className)}
      data-slot="traffic-filter-chip"
      title={title}
    >
      <InputChip
        className="h-8"
        onRemove={onRemove}
        removeLabel={m.traffic_filter_remove({ filter: label })}
      >
        <span className="block max-w-56 truncate">{label}</span>
      </InputChip>
    </span>
  )
}
