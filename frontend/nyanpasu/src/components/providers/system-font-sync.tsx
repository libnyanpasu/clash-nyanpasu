import { useEffect } from 'react'
import useSystemFont from '@/hooks/use-system-font'
import { applyDocumentFont } from '@/utils/system-font'

/**
 * Keeps the root font stack in step with the saved preference, including
 * changes made in another window. `main.tsx` applies the cached value before
 * the first paint.
 */
export default function SystemFontSync() {
  const [systemFont] = useSystemFont()

  useEffect(() => {
    applyDocumentFont(systemFont)
  }, [systemFont])

  return null
}
