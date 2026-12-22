import { useLayoutEffect } from 'react'
import { createSystemBarsAdapter, SHELL_INSETS_EVENT } from '@nyanpasu/platform'

/**
 * The mobile shell draws the page behind the system bars: publishes the areas
 * they cover as the `--safe-area-*` variables and tells the shell which theme
 * mode is under them.
 */
export default function SystemBarsSync() {
  useLayoutEffect(() => {
    const bars = createSystemBarsAdapter()
    if (!bars) return
    const root = document.documentElement

    const applyInsets = () => {
      for (const [edge, size] of Object.entries(bars.safeAreaInsets())) {
        root.style.setProperty(`--safe-area-${edge}`, `${size}px`)
      }
    }
    const applyThemeMode = () => {
      bars.setDarkTheme(root.classList.contains('dark'))
    }

    root.dataset.systemBars = ''
    applyInsets()
    applyThemeMode()

    // The theme mode is a class on the root.
    const observer = new MutationObserver(applyThemeMode)
    observer.observe(root, { attributeFilter: ['class'] })
    window.addEventListener(SHELL_INSETS_EVENT, applyInsets)
    return () => {
      observer.disconnect()
      window.removeEventListener(SHELL_INSETS_EVENT, applyInsets)
    }
  }, [])

  return null
}
