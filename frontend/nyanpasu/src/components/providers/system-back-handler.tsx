import { useEffect } from 'react'
import { SHELL_BACK_EVENT } from '@nyanpasu/platform'

/**
 * The mobile system's back gesture closes the topmost dialog, sheet or menu
 * before it leaves the page. Overlays close on Escape and cancel that event.
 */
export default function SystemBackHandler() {
  useEffect(() => {
    const handleBack = (event: Event) => {
      const escape = new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      })
      const target = document.activeElement ?? document.body
      if (!target.dispatchEvent(escape)) event.preventDefault()
    }

    window.addEventListener(SHELL_BACK_EVENT, handleBack)
    return () => window.removeEventListener(SHELL_BACK_EVENT, handleBack)
  }, [])

  return null
}
