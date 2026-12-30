import { simulatedRuntime } from '@/demo/runtime'
import { detectRuntime, type RuntimeInfo } from '@nyanpasu/platform'

/**
 * Single application entrypoint for runtime detection.
 * In mock demo builds, honors `?platform=`; in production builds, delegates
 * directly to `detectRuntime()`.
 */
export function getRuntime(): RuntimeInfo {
  return import.meta.env.VITE_NYANPASU_BACKEND === 'mock'
    ? simulatedRuntime(
        typeof window === 'undefined' ? '' : window.location.search,
      )
    : detectRuntime()
}

/**
 * True only for the native desktop Tauri shell (`desktop + tauri`), preserving
 * browser Web APIs on Android (`mobile + tauri`), LuCI (`browser + luci`),
 * HTTP WebUI (`browser + none`), and simulated web demo surfaces.
 */
export const hasDesktopNativeBridge = (runtime: RuntimeInfo): boolean =>
  runtime.bridge === 'tauri' && runtime.platform?.surface === 'desktop'
