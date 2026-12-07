import { createContext, useContext } from 'react'
import type { TrayIconStateMode } from './icon-set-presets'

/** A preset id, or `custom` for a set no preset describes. */
export type ActivePreset = string

/**
 * What the icon set editor and the previews beside it share: the mode the
 * saved icons amount to and the state under inspection.
 */
export interface IconSetSelection {
  /** Undefined while the saved icons are still being matched against presets. */
  activeMode: ActivePreset | undefined
  /** The state the preview shows and a custom icon is applied to. */
  selectedState: TrayIconStateMode
  selectState: (mode: TrayIconStateMode) => void
  /** Bumped when a state's icon was rewritten, to bypass cached images. */
  revisions: Record<TrayIconStateMode, number>
}

const IconSetSelectionContext = createContext<IconSetSelection | null>(null)

export const IconSetSelectionProvider = IconSetSelectionContext.Provider

export const useIconSetSelection = () => {
  const selection = useContext(IconSetSelectionContext)
  if (selection == null) {
    throw new Error('useIconSetSelection needs an icon set editor above it')
  }

  return selection
}
