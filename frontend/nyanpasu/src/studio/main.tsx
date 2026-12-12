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
// installs the paraglide language strategy the app uses
import '@/utils/language'
import { StudioApp } from './studio-app'

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <TooltipProvider>
      <StudioApp />
    </TooltipProvider>
  </React.StrictMode>,
)
