/// <reference types="vite/client" />
import React from 'react'
import { createRoot } from 'react-dom/client'
import { ResizeObserver } from '@juggle/resize-observer'
// Styles
// NOTE: Loaded unlayered (kept for WebKit font rendering), so these rules beat
// Tailwind v4 `@layer utilities` regardless of specificity—e.g. `:where(h1)`
// enforces `font-size: 2em` / `margin-block: 0.67em` unless overridden with `!`.
// See docs/development/typescript.md#account-for-unlayered-normalizecss-rules.
import '@csstools/normalize.css/normalize.css'
import '@csstools/normalize.css/opinionated.css'
import '@fontsource-variable/inter'
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import '@nyanpasu/theme/styles/fonts.css'
import '@nyanpasu/theme/styles/theme.css'
import './assets/styles/index.css'
import './assets/styles/tailwind.css'
import {
  isStandaloneLuciDirectOpen,
  LUCI_OVERVIEW_PATH,
} from '@nyanpasu/platform'
import { createDemoHashHistory } from './demo/history'
import { routeTree } from './route-tree.gen'
// installs error reporting before the app runs
import { reactRootErrorOptions } from './services/error-reporting'
import { getRuntime } from './services/runtime'
import { applyWindowBoot } from './services/window-boot'
// manually import language utils, inject paraglide custom strategy
import '@/utils/language'
import { applyCachedCustomCss } from '@/utils/custom-css-cache'
import {
  registerInAppNavigator,
  routerNavigator,
} from '@/utils/in-app-navigation'
import { applyDocumentFont, getCachedSystemFont } from '@/utils/system-font'
import {
  applyDocumentThemeMode,
  applyThemeStyle,
  getCachedTheme,
  getCachedThemeMode,
} from '@/utils/theme-cache'
import { windowBoot } from '@/utils/window-boot'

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

const runtime = getRuntime()

// Before any cache below is read: this fills them.
try {
  applyWindowBoot(windowBoot)
} catch (error) {
  // The queries still ask for everything the shell would have handed over.
  console.error('failed to apply the window boot data', error)
}

if (runtime.bridge === 'tauri' && !windowBoot.constants) {
  console.warn('the shell handed this window no boot data')
}

// prepare dark mode class on root element before React hydration to avoid FOUC
applyDocumentThemeMode(getCachedThemeMode())

// apply the cached font preference before the first paint to avoid a font swap
applyDocumentFont(getCachedSystemFont())

// and the theme's colors, which also places its style element before any user
// CSS
applyThemeStyle(getCachedTheme())

// the user's CSS follows it, as last resolved
applyCachedCustomCss()

// Set up a Router instance. The LuCI dialog keeps its route in memory: its
// document URL is one fixed endpoint, so the address bar cannot hold a route.
const router = createRouter({
  routeTree,
  context: { runtime },
  defaultPreload: 'intent',
  ...(import.meta.env.VITE_NYANPASU_BACKEND === 'mock'
    ? { history: createDemoHashHistory() }
    : runtime.bridge === 'luci'
      ? {
          history: createMemoryHistory({
            initialEntries: ['/main/dashboard'],
          }),
        }
      : {}),
})

registerInAppNavigator(routerNavigator(router))

// Register things for typesafety
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

const container = document.getElementById('root')!

const mount = () => {
  createRoot(container, reactRootErrorOptions).render(
    <React.StrictMode>
      <RouterProvider router={router} />
    </React.StrictMode>,
  )
}

if (isStandaloneLuciDirectOpen()) {
  // No LuCI host frames this document, so nothing can answer its session
  // handshake: go to the page that opens the app.
  window.location.replace(LUCI_OVERVIEW_PATH)
} else if (import.meta.env.VITE_NYANPASU_BACKEND === 'mock') {
  import('./demo/bootstrap')
    .then(({ bootstrapDemo }) => {
      bootstrapDemo({
        currentPathname: () => router.state.location.pathname,
        navigate: (to) => {
          router.navigate({ to: to as never })
        },
      })
      mount()
    })
    .catch((error) => {
      console.error('failed to bootstrap demo backend', error)
    })
} else {
  mount()
}
