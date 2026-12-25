import { NAVIGATION_SECTIONS } from '@/utils/sections'
import type { NavigationSection } from '@nyanpasu/rpc/types'

export type EditorWindowKind =
  'editor-profile' | 'editor-css' | 'editor-dns-hosts'

export type AppWindowKind =
  | 'main'
  | 'first-run'
  | 'tray-menu'
  | 'section'
  | 'editor'
  | EditorWindowKind
  | 'unknown'

/** The page that the window labeled `label` was opened for, if it is one. */
export function sectionOfWindow(
  label: string | null,
): NavigationSection | null {
  return (
    NAVIGATION_SECTIONS.find((section) => label === `section-${section}`) ??
    null
  )
}

export type AppWindowCondition =
  AppWindowKind | readonly [AppWindowKind, ...AppWindowKind[]]

export type AppWindowMatchCases<T> = {
  cases: readonly { when: AppWindowCondition; run: () => T }[]
  default?: () => T
}

export type AppWindowMatchMap<T> = Partial<Record<AppWindowKind, () => T>> & {
  default?: () => T
}

export function resolveAppWindowKind(
  label: string | null,
): AppWindowKind | null {
  if (label === null) return null
  if (
    label === 'main' ||
    label === 'first-run' ||
    label === 'tray-menu' ||
    label === 'unknown'
  ) {
    return label
  }
  if (sectionOfWindow(label) !== null) return 'section'
  if (label === 'editor-dns-hosts') return 'editor-dns-hosts'
  if (label === 'editor-profile' || label.startsWith('editor-profile-')) {
    return 'editor-profile'
  }
  if (label === 'editor-css' || label.startsWith('editor-css-')) {
    return 'editor-css'
  }
  if (label === 'editor' || label.startsWith('editor-')) return 'editor'
  return 'unknown'
}

export function isEditorWindowKind(
  kind: AppWindowKind | null,
): kind is 'editor' | EditorWindowKind {
  return (
    kind === 'editor' ||
    kind === 'editor-profile' ||
    kind === 'editor-css' ||
    kind === 'editor-dns-hosts'
  )
}

function matchesAppWindowCondition(
  kind: AppWindowKind,
  when: AppWindowKind,
): boolean {
  if (when === 'editor') return isEditorWindowKind(kind)
  return kind === when
}

export function matchesAppWindow(
  kind: AppWindowKind | null,
  when: AppWindowCondition,
): boolean {
  if (kind === null) return false
  if (typeof when !== 'string') {
    return when.some((condition) => matchesAppWindowCondition(kind, condition))
  }
  return matchesAppWindowCondition(kind, when)
}

export function matchAppWindow<T>(
  kind: AppWindowKind | null,
  options: AppWindowMatchCases<T> | AppWindowMatchMap<T>,
): T | undefined {
  if ('cases' in options) {
    const found = options.cases.find(({ when }) => matchesAppWindow(kind, when))
    return found ? found.run() : options.default?.()
  }
  if (kind === null) return options.default?.()
  if (isEditorWindowKind(kind)) {
    if (kind !== 'editor') {
      const specific = options[kind]
      if (specific) return specific()
    }
    const editor = options.editor
    if (editor) return editor()
    return options.default?.()
  }
  const selected = options[kind]
  return selected ? selected() : options.default?.()
}
