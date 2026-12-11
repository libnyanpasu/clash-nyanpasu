import { createContext, use, type PropsWithChildren } from 'react'
import type { CreditSource, OpenSourceCredits } from './use-open-source-credits'

type CreditsContextValue = {
  credits: OpenSourceCredits
  search: string
  onSearchChange: (search: string) => void
  /** The source the list is narrowed to; null lists every source. */
  source: CreditSource | null
  onSourceChange: (source: CreditSource | null) => void
}

const CreditsContext = createContext<CreditsContextValue | null>(null)

/**
 * The loaded credits and the list's filters, kept by the credits route so a
 * package page opens and closes without losing them.
 */
export function CreditsProvider({
  children,
  ...value
}: PropsWithChildren<CreditsContextValue>) {
  return <CreditsContext value={value}>{children}</CreditsContext>
}

export function useCredits() {
  const context = use(CreditsContext)

  if (!context) {
    throw new Error('useCredits must be used within CreditsProvider')
  }

  return context
}
