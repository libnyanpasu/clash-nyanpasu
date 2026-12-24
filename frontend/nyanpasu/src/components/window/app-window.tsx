import type { ReactNode } from 'react'
import {
  matchesAppWindow,
  resolveAppWindowKind,
  sectionOfWindow,
  type AppWindowCondition,
  type AppWindowKind,
  type EditorWindowKind,
} from '@/utils/app-window'
import { useWindowLabel } from '@nyanpasu/platform/react'
import type { NavigationSection } from '@nyanpasu/rpc/types'

export type { AppWindowCondition, AppWindowKind, EditorWindowKind }

export function useAppWindowKind(): AppWindowKind | null {
  return resolveAppWindowKind(useWindowLabel())
}

/** The page this window was opened for, or null in every other window. */
export function useWindowSection(): NavigationSection | null {
  return sectionOfWindow(useWindowLabel())
}

export function useMatchesAppWindow(when: AppWindowCondition): boolean {
  return matchesAppWindow(useAppWindowKind(), when)
}

export function AppWindow({
  when,
  fallback = null,
  children,
}: {
  when: AppWindowCondition
  fallback?: ReactNode
  children?: ReactNode
}) {
  return useMatchesAppWindow(when) ? <>{children}</> : fallback
}

export function MainWindow(
  props: Omit<Parameters<typeof AppWindow>[0], 'when'>,
) {
  return <AppWindow when="main" {...props} />
}

export function FirstRunWindow(
  props: Omit<Parameters<typeof AppWindow>[0], 'when'>,
) {
  return <AppWindow when="first-run" {...props} />
}

export function TrayMenuWindow(
  props: Omit<Parameters<typeof AppWindow>[0], 'when'>,
) {
  return <AppWindow when="tray-menu" {...props} />
}

export function EditorWindow(
  props: Omit<Parameters<typeof AppWindow>[0], 'when'>,
) {
  return <AppWindow when="editor" {...props} />
}

export function ProfileEditorWindow(
  props: Omit<Parameters<typeof AppWindow>[0], 'when'>,
) {
  return <AppWindow when="editor-profile" {...props} />
}

export function CssEditorWindow(
  props: Omit<Parameters<typeof AppWindow>[0], 'when'>,
) {
  return <AppWindow when="editor-css" {...props} />
}

export function DnsHostsEditorWindow(
  props: Omit<Parameters<typeof AppWindow>[0], 'when'>,
) {
  return <AppWindow when="editor-dns-hosts" {...props} />
}
