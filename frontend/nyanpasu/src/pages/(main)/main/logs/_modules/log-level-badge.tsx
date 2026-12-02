import { ComponentProps } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import HighlightText from '@nyanpasu/ui/highlight-text'
import { cn } from '@nyanpasu/utils'

export default function LogLevelBadge({
  className,
  searchText = '',
  children,
  ...props
}: ComponentProps<'div'> & { children: string; searchText?: string }) {
  const childrenLower = children?.toLowerCase()

  return (
    <Badge
      shape="rounded"
      size="sm"
      className={cn(
        'py-1 font-sans leading-none font-semibold tracking-wide uppercase',
        childrenLower === 'info' &&
          'bg-primary-container text-on-primary-container',
        (childrenLower === 'warn' || childrenLower === 'warning') &&
          'bg-tertiary-container text-on-tertiary-container',
        (childrenLower === 'error' || childrenLower === 'fatal') &&
          'bg-error-container text-on-error-container',
        className,
      )}
      {...props}
    >
      <HighlightText searchText={searchText}>
        {childrenLower === 'warning' ? 'warn' : children}
      </HighlightText>
    </Badge>
  )
}
