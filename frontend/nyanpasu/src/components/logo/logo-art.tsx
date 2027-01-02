import { ComponentProps } from 'react'
import LogoSvg from '@/assets/image/logo.svg?react'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useLogoEasterEgg } from '@nyanpasu/query'
import { cn } from '@nyanpasu/utils'
import { LogoEasterEggAccessory } from './logo-easter-egg'
import { catOpticalCenterVariants } from './optical-center'

/**
 * The app logo wearing the day's easter egg. It fills its parent, which must be
 * positioned for the accessory to lie over it.
 */
export default function LogoArt({
  className,
  ...props
}: ComponentProps<typeof LogoSvg>) {
  const isDesktop = useMatchesPlatform('desktop')
  const { query: easterEggQuery } = useLogoEasterEgg({ enabled: isDesktop })
  const easterEgg = easterEggQuery.data

  return (
    <>
      <LogoSvg
        className={cn(
          'logo-colorized h-full w-full',
          catOpticalCenterVariants(),
          className,
        )}
        {...props}
      />

      {easterEgg != null && <LogoEasterEggAccessory egg={easterEgg} />}
    </>
  )
}
