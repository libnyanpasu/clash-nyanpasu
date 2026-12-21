import {
  FloatingInsetProvider,
  ToastProvider,
  TooltipProvider,
} from '@nyanpasu/ui'
import { GalleryShell } from './shell/gallery-shell'
import { ThemeStudioProvider } from './studio/theme-studio-context'

export function App() {
  return (
    <ThemeStudioProvider>
      <TooltipProvider>
        <FloatingInsetProvider>
          <ToastProvider maxQueue={3}>
            <GalleryShell />
          </ToastProvider>
        </FloatingInsetProvider>
      </TooltipProvider>
    </ThemeStudioProvider>
  )
}
