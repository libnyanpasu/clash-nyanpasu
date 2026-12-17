import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useLogoEasterEgg } from '@nyanpasu/query'
import { type LogoEasterEgg } from '@nyanpasu/rpc/types'

/** The select's value for following the date instead of a preview. */
const FOLLOW_DATE = 'follow_date'

const LABELS: Record<LogoEasterEgg, string> = {
  baguette: 'Baguette (4/1, 10/10)',
  christmas_hat: 'Christmas hat (12/24)',
  kagami_mochi: 'Kagami mochi (1/1)',
  leek: 'Leek (3/9, 8/31)',
  party_hat: 'Party hat (12/3)',
  pink_remote: 'Pink remote (7/21)',
  pumpkin: 'Pumpkin (10/31)',
  witch_hat: 'Witch hat (10/17)',
}

export default function LogoEasterEggPreview() {
  const { query, mutation } = useLogoEasterEgg({ enabled: true })
  const current = query.data

  const handleChange = useLockFn(async (value: string) => {
    try {
      await mutation.mutateAsync(
        value === FOLLOW_DATE ? null : (value as LogoEasterEgg),
      )
    } catch (error) {
      message(formatError(error), { kind: 'error', error })
    }
  })

  return (
    <ItemSection data-slot="logo-easter-egg-preview-section">
      <ItemSectionHeader>
        <ItemSectionTitle>Logo Easter Eggs</ItemSectionTitle>
      </ItemSectionHeader>

      <ItemGroup>
        <Item data-slot="logo-easter-egg-preview">
          <ItemContent>
            <ItemTitle>Preview</ItemTitle>

            <ItemDescription>
              Dresses the logo and the window icons until the app quits.
            </ItemDescription>
          </ItemContent>

          <ItemTrailing>
            <Select
              variant="chip"
              value={current ?? FOLLOW_DATE}
              disabled={query.isPending || mutation.isPending}
              onValueChange={handleChange}
            >
              <SelectTrigger aria-label="Logo easter egg preview">
                <SelectValue>
                  {current == null ? 'Follow the date' : LABELS[current]}
                </SelectValue>
              </SelectTrigger>

              <SelectContent>
                <SelectItem value={FOLLOW_DATE}>Follow the date</SelectItem>

                {(Object.keys(LABELS) as LogoEasterEgg[]).map((egg) => (
                  <SelectItem key={egg} value={egg}>
                    {LABELS[egg]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </ItemTrailing>
        </Item>
      </ItemGroup>
    </ItemSection>
  )
}
