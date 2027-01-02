import type { ComponentProps } from 'react'
import { catOpticalCenterVariants } from '@/components/logo/optical-center'
import type { TrayIcon } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { useQuery } from '@tanstack/react-query'
import { imagePixels, isSamePixels } from './icon-pixels'
import { CAT_ART } from './icon-set-presets'
import { useIconSetStore } from './icon-set-store'

// A saved icon reaches the page as a URL of its own and re-encoded, so a
// bundled cat is recognized by its decoded pixels.
const useIsCatArt = (src: string | undefined) => {
  const bundled = src !== undefined && CAT_ART.includes(src)

  const { data } = useQuery({
    queryKey: ['isCatArt', src],
    enabled: src !== undefined && !bundled,
    queryFn: async () => {
      const [pixels, ...cats] = await Promise.all(
        [src!, ...CAT_ART].map((url) => imagePixels(url)),
      )

      return cats.some((cat) => isSamePixels(pixels, cat))
    },
  })

  return bundled || data === true
}

/** Icon artwork shown on its own: a cat is centered optically. */
export function IconArt({
  src,
  className,
  ...props
}: Omit<ComponentProps<'img'>, 'src' | 'alt'> & { src: string }) {
  const cat = useIsCatArt(src)

  return (
    <img
      {...props}
      src={src}
      alt=""
      className={cn(className, cat && catOpticalCenterVariants())}
    />
  )
}

/** The current icon set's icon for a state, placed like `IconArt`. */
export function StoredIconArt({
  mode,
  version,
  className,
}: {
  mode: TrayIcon
  version?: number
  className?: string
}) {
  const store = useIconSetStore()

  const cat = useIsCatArt(store.useIcon(mode, version))

  return (
    <store.Image
      className={cn(className, cat && catOpticalCenterVariants())}
      mode={mode}
      version={version}
    />
  )
}
