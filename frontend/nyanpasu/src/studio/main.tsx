/// <reference types="vite/client" />
import React from 'react'
import { createRoot } from 'react-dom/client'
import '@csstools/normalize.css/normalize.css'
import '@csstools/normalize.css/opinionated.css'
import '@fontsource-variable/inter'
import '@nyanpasu/theme/styles/fonts.css'
import '@nyanpasu/theme/styles/theme.css'
import '../assets/styles/index.css'
import '../assets/styles/tailwind.css'
import { TooltipProvider } from '@nyanpasu/ui/tooltip'
// Installs the Paraglide locale strategy shared with the main application
import '@/utils/language'
import { loadThemeWasm } from '@nyanpasu/theme/wasm'
import { StudioApp } from './studio-app'

const container = document.getElementById('root')!

loadThemeWasm()
  .then(() => {
    createRoot(container).render(
      <React.StrictMode>
        <TooltipProvider>
          <StudioApp />
        </TooltipProvider>
      </React.StrictMode>,
    )
  })
  .catch((error) => {
    console.error('failed to initialize theme WASM for Theme Studio', error)
  })
