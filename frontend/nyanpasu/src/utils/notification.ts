import {
  requestBrowserAsk,
  requestFeedback,
} from '@/components/providers/feedback-provider'
import { commands } from '@/services/rpc'
import { detectRuntime, showWebNotification } from '@nyanpasu/platform'
import { isIpcError, rpcDomainError, RpcFailure } from '@nyanpasu/rpc'
import type { NativeDialogKind } from '@nyanpasu/rpc/types'
import { formatError } from './index'
import { candidateSnapshotId } from './ipc-error'
import { profileDialogLabel, profileMessageParts } from './profile-label'

export type NotificationOptions = {
  title: string
  body?: string
  type?: NotificationType
}

export enum NotificationType {
  Success = 'success',
  Info = 'info',
  Error = 'error',
}

export const notification = async ({ title, body }: NotificationOptions) => {
  if (!title) {
    throw new Error('missing message argument!')
  }
  const runtime = detectRuntime()
  if (runtime.platform.surface === 'browser') {
    await showWebNotification({ title, body })
    return
  }
  if (
    runtime.platform.surface === 'desktop' &&
    runtime.platform.clientOs === 'windows' &&
    (await commands.isPortable())
  ) {
    await message(body ? `${title}: ${body}` : title, {
      title: 'Clash Nyanpasu',
    })
    return
  }

  if (runtime.bridge !== 'tauri')
    throw new Error('Notifications are unavailable in this runtime')
  await commands.showNativeNotification(title, body ?? null)
}

type MessageButtons =
  | 'Ok'
  | 'OkCancel'
  | 'YesNo'
  | 'YesNoCancel'
  | { ok?: string; cancel?: string; yes?: string; no?: string }

export type MessageOptions = {
  title?: string
  kind?: NativeDialogKind
  buttons?: MessageButtons
  okLabel?: string
  /**
   * The caught error; a failed command adds a copy-details button, and one
   * that kept a candidate adds a button that opens it on the desktop.
   */
  error?: unknown
  /** A kept candidate to offer when there is no error to name it. */
  candidate?: string
}

export const ask = async (
  value: string,
  options?: string | Pick<MessageOptions, 'title' | 'kind'>,
) => {
  const runtime = detectRuntime()
  if (runtime.platform.surface === 'browser') {
    return await requestBrowserAsk({
      message: value,
      title: typeof options === 'string' ? options : options?.title,
      kind: typeof options === 'string' ? 'info' : (options?.kind ?? 'info'),
    })
  }
  if (runtime.bridge !== 'tauri')
    throw new Error('Dialogs are unavailable in this runtime')

  const title = typeof options === 'string' ? options : (options?.title ?? null)
  const kind = typeof options === 'string' ? 'info' : (options?.kind ?? 'info')
  return await commands.askNativeDialog(value, title, kind)
}

export const message = async (
  value: string,
  options?: string | MessageOptions | undefined,
) => {
  const dialog = typeof options === 'object' ? options : undefined
  const error = dialog?.error
  const domain = error instanceof RpcFailure ? rpcDomainError(error) : error
  const details =
    error instanceof RpcFailure
      ? JSON.stringify(
          { method: error.method, envelope: error.envelope },
          null,
          2,
        )
      : isIpcError(error)
        ? typeof error.detail === 'string'
          ? error.detail
          : undefined
        : undefined

  if (isIpcError(domain)) {
    const parts = profileMessageParts((label) => formatError(error, label))
    if (parts.some((part) => typeof part !== 'string')) {
      try {
        const profiles = await commands.getProfilesListing()
        const lookup = new Map(
          profiles.items.map((profile) => [profile.uid, profile]),
        )
        value = value.replace(formatError(error), () =>
          formatError(error, (id) => profileDialogLabel(lookup, id)),
        )
      } catch {
        // A failed name lookup must not hide the original command failure.
      }
    }
  }

  requestFeedback({
    message: value,
    kind: dialog?.kind ?? (error ? 'error' : 'info'),
    details: details ?? (error instanceof Error ? error.message : undefined),
    candidate:
      detectRuntime().bridge === 'tauri'
        ? (dialog?.candidate ?? candidateSnapshotId(error))
        : undefined,
  })
}
