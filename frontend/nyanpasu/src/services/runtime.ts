import { simulatedRuntime } from '@/demo/runtime'
import { detectRuntime, type RuntimeInfo } from '@nyanpasu/platform'

/**
 * This page's runtime snapshot. The web demo simulates the platform chosen in
 * its URL; every other build probes the real one on each call.
 */
export function getRuntime(): RuntimeInfo {
  return import.meta.env.VITE_NYANPASU_BACKEND === 'mock'
    ? simulatedRuntime(window.location.search)
    : detectRuntime()
}
