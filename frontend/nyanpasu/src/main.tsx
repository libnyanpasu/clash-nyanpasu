/// <reference types="vite/client" />
/// <reference types="vite-plugin-svgr/client" />
import React from 'react'
import { createRoot } from 'react-dom/client'
import { ResizeObserver } from '@juggle/resize-observer'
// Styles
import '@csstools/normalize.css/normalize.css'
import '@csstools/normalize.css/opinionated.css'
import '@fontsource-variable/inter'
import {
  createHashHistory,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import '@nyanpasu/theme/styles/fonts.css'
import '@nyanpasu/theme/styles/theme.css'
import './assets/styles/index.css'
import './assets/styles/tailwind.css'
import { routeTree } from './route-tree.gen'
// installs error reporting before the app runs
import { reactRootErrorOptions } from './services/error-reporting'
import { getRuntime } from './services/runtime'
// manually import language utils, inject paraglide custom strategy
import '@/utils/language'
import { applyDocumentFont, getCachedSystemFont } from '@/utils/system-font'

if (!window.ResizeObserver) {
  window.ResizeObserver = ResizeObserver
}

// Prevent native link drags from exporting shortcuts or HTML outside the app.
document.addEventListener(
  'dragstart',
  (event) => {
    if (event.target instanceof Element && event.target.closest('a')) {
      event.preventDefault()
    }
  },
  true,
)

// prepare dark mode class on root element before React hydration to avoid FOUC
document.documentElement.classList.toggle(
  'dark',
  window.matchMedia('(prefers-color-scheme: dark)').matches,
)

// apply the cached font preference before the first paint to avoid a font swap
applyDocumentFont(getCachedSystemFont())

// Set up a Router instance
const router = createRouter({
  routeTree,
  context: { runtime: getRuntime() },
  // Static hosting has no rewrites, and the studio embeds the demo in a frame.
  history:
    import.meta.env.VITE_NYANPASU_BACKEND === 'mock'
      ? createHashHistory()
      : undefined,
  defaultPreload: 'intent',
})

if (import.meta.env.VITE_NYANPASU_BACKEND === 'mock') {
  import('./demo/install')
    .then(({ installDemo }) => installDemo((to) => router.history.push(to)))
    .catch((error: unknown) =>
      console.error('failed to install the demo', error),
    )
}

// Register things for typesafety
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

const container = document.getElementById('root')!

createRoot(container, reactRootErrorOptions).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
)
