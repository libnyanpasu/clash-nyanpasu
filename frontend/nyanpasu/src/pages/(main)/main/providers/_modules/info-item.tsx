import { PropsWithChildren } from 'react'
import {
  Item,
  ItemContent,
  ItemTitle,
  ItemValue,
} from '@nyanpasu/ui/item-group'

/** One labelled fact about a provider, such as its type or last update. */
export const InfoItem = ({
  label,
  children,
}: PropsWithChildren<{ label: string }>) => {
  return (
    <Item className="min-h-14 py-3">
      <ItemContent>
        <ItemTitle className="text-sm">{label}</ItemTitle>
      </ItemContent>

      <ItemValue className="text-on-surface font-semibold">
        {children}
      </ItemValue>
    </Item>
  )
}
