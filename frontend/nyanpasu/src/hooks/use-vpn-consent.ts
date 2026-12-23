import { createVpnAdapter } from '@nyanpasu/platform'
import { useMatchesPlatform } from '@nyanpasu/platform/react'

/**
 * Asks the user to allow Android's VPN, which carries TUN while the app runs
 * the core. Other surfaces need no consent.
 */
export const useVpnConsent = () => {
  const isMobileApp = useMatchesPlatform('mobile')

  return async () => {
    if (!isMobileApp) {
      return true
    }

    // Without the shell's bridge the backend still decides.
    return (await createVpnAdapter()?.requestConsent()) ?? true
  }
}
