import {
  requestBrowserAsk,
  requestBrowserMessage,
} from '@/components/providers/browser-feedback-provider'
import { m } from '@/paraglide/messages'
import { commands } from '@/services/rpc'
import { writeClipboardText } from '@/utils/clipboard'
import { detectRuntime, showWebNotification } from '@nyanpasu/platform'
import { isIpcError, rpcDomainError, RpcFailure } from '@nyanpasu/rpc'
import type { NativeDialogButtons, NativeDialogKind } from '@nyanpasu/rpc/types'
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

const nativeButtons = (
  buttons: MessageButtons | undefined,
  okLabel: string | undefined,
  cancelLabel: string,
): NativeDialogButtons => {
  if (typeof buttons === 'string') {
    const types = {
      Ok: 'ok',
      OkCancel: 'ok_cancel',
      YesNo: 'yes_no',
      YesNoCancel: 'yes_no_cancel',
    } as const
    return { type: types[buttons] }
  }
  if (buttons?.yes && buttons.no) {
    return {
      type: 'yes_no_cancel_custom',
      yes: buttons.yes,
      no: buttons.no,
      cancel: buttons.cancel ?? cancelLabel,
    }
  }
  if (buttons?.ok && buttons.cancel) {
    return {
      type: 'ok_cancel_custom',
      ok: buttons.ok,
      cancel: buttons.cancel,
    }
  }
  if (buttons?.ok ?? okLabel) {
    return { type: 'ok_custom', ok: buttons?.ok ?? okLabel! }
  }
  if (buttons?.cancel) {
    return {
      type: 'ok_cancel_custom',
      ok: 'Ok',
      cancel: buttons.cancel,
    }
  }
  return { type: buttons?.yes ? 'yes_no' : 'ok' }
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

  const runtime = detectRuntime()
  if (runtime.platform.surface === 'browser') {
    await requestBrowserMessage({
      message: value,
      title: dialog?.title,
      kind: dialog?.kind ?? 'info',
      details,
    })
    return
  }
  if (runtime.bridge !== 'tauri')
    throw new Error('Dialogs are unavailable in this runtime')

  const copyLabel = m.common_copy_error_details()
  const buttons = nativeButtons(
    dialog?.buttons,
    dialog?.okLabel,
    m.common_close(),
  )
  // Only the desktop can open a kept candidate; the browser returned above.
  const candidate = dialog?.candidate ?? candidateSnapshotId(error)
  if (details !== undefined || candidate !== undefined) {
    return showErrorMessage(value, dialog, copyLabel, details, candidate)
  }

  const title =
    typeof options === 'string'
      ? options
      : dialog?.title
        ? `Clash Nyanpasu - ${dialog.title}`
        : 'Clash Nyanpasu'
  await commands.showNativeMessageDialog(
    value,
    title,
    dialog?.kind ?? 'info',
    buttons,
  )
}

const showErrorMessage = async (
  value: string,
  dialog: MessageOptions | undefined,
  copyLabel: string,
  details: string | undefined,
  candidate: string | undefined,
) => {
  const title = dialog?.title
    ? `Clash Nyanpasu - ${dialog.title}`
    : 'Clash Nyanpasu'
  const viewLabel = m.inspect_candidate_view()
  const close = m.common_close()
  const buttons: NativeDialogButtons =
    candidate === undefined
      ? { type: 'ok_cancel_custom', ok: copyLabel, cancel: close }
      : details === undefined
        ? { type: 'ok_cancel_custom', ok: viewLabel, cancel: close }
        : {
            type: 'yes_no_cancel_custom',
            yes: viewLabel,
            no: copyLabel,
            cancel: close,
          }
  const result = await commands.showNativeMessageDialog(
    value,
    title,
    dialog?.kind ?? 'info',
    buttons,
  )
  if (candidate !== undefined && result === viewLabel) {
    await commands.openCandidateConfigWindow(candidate)
  } else if (details !== undefined && result === copyLabel) {
    await writeClipboardText(details)
  }
}
