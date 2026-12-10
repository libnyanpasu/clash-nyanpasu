import type { ComponentType, SVGProps } from 'react'
import ChristmasHatSvg from '@/assets/image/easter-eggs/christmas-hat.svg?react'
import KagamiMochiSvg from '@/assets/image/easter-eggs/kagami-mochi.svg?react'
import LeekSvg from '@/assets/image/easter-eggs/leek.svg?react'
import PartyHatSvg from '@/assets/image/easter-eggs/party-hat.svg?react'
import PinkRemoteSvg from '@/assets/image/easter-eggs/pink-remote.svg?react'
import PumpkinSvg from '@/assets/image/easter-eggs/pumpkin.svg?react'
import WitchHatSvg from '@/assets/image/easter-eggs/witch-hat.svg?react'
import type { LogoEasterEgg } from '@nyanpasu/rpc/types'

/**
 * The art each look draws over the cat, on the logo's own canvas. The upside
 * down look turns the cat instead.
 */
const ACCESSORIES: Record<
  Exclude<LogoEasterEgg, 'upside_down'>,
  ComponentType<SVGProps<SVGSVGElement>>
> = {
  christmas_hat: ChristmasHatSvg,
  kagami_mochi: KagamiMochiSvg,
  leek: LeekSvg,
  party_hat: PartyHatSvg,
  pink_remote: PinkRemoteSvg,
  pumpkin: PumpkinSvg,
  witch_hat: WitchHatSvg,
}

/**
 * `egg`'s accessory over a logo filling the same box. It may reach past the
 * box, as far as the window icons' canvas, and lets clicks through.
 */
export function LogoEasterEggAccessory({ egg }: { egg: LogoEasterEgg }) {
  if (egg === 'upside_down') {
    return null
  }

  const Accessory = ACCESSORIES[egg]

  return (
    <Accessory
      aria-hidden
      data-slot="app-logo-easter-egg"
      className="logo-accessory pointer-events-none absolute inset-0 size-full overflow-visible"
    />
  )
}
