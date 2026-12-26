import { useEffect, useRef } from 'react'
import { usePublish } from '@/components/activity/activity-provider'
import { useImportUrl } from '@/components/profile-import/import-url-provider'
import { commands, events } from '@/services/rpc'
import { formatError } from '@/utils'
import {
  parseInstallConfigDeepLink,
  parseSettingsDeepLink,
  receiveDeepLinks,
} from '@/utils/deep-link'
import { useNavigate } from '@tanstack/react-router'

// Guard against duplicate registration across React StrictMode's double-mount
// and against multiple hook consumers: only one global listener should exist.
let listenerRegistered = false

/**
 * Imports the profile described by each `install-config` deep link, one at a
 * time, as the user confirms it in the import dialog, and opens the page of
 * each `settings` link. The backend queues every
 * link until a frontend takes it and pokes listeners through the
 * `scheme-request-received` Tauri event, so a link that arrives before this
 * hook listens, or while the webview reloads, is taken once it does. Because
 * links are handled in turn, an import confirmation left open
 * holds back later links, which stay queued in the backend meanwhile. Mount
 * once, in the main window, inside `ImportUrlProvider`.
 */
export function useDeepLinkImport() {
  const publish = usePublish()
  const sequence = useRef(0)
  const importUrl = useImportUrl()
  const navigate = useNavigate()

  // Keep the latest importer without re-registering the listener on every render.
  const importUrlRef = useRef(importUrl)
  importUrlRef.current = importUrl

  useEffect(() => {
    if (listenerRegistered) {
      return
    }
    listenerRegistered = true

    const handleDeepLink = async (raw: string) => {
      const settingsPage = parseSettingsDeepLink(raw)

      if (settingsPage) {
        await navigate({ to: settingsPage })
        return
      }

      const key = 'import.deep_link:' + ++sequence.current
      const parsed = parseInstallConfigDeepLink(raw)
      if (!parsed) {
        publish({
          type: 'upsert',
          notice: {
            key,
            source: 'import',
            severity: 'warning',
            title: { key: 'deep_link_import_invalid_message' },
          },
        })
        return
      }

      try {
        const uid = await importUrlRef.current({
          url: parsed.url,
          name: parsed.name,
          option: null,
        })
        // The user cancelled the import.
        if (uid === null) {
          return
        }

        publish({
          type: 'upsert',
          notice: {
            key,
            source: 'import',
            severity: 'success',
            title: {
              key: 'deep_link_import_success_message',
              params: { name: parsed.name ?? uid },
            },
            actions: [
              { kind: 'profile', id: uid },
              { kind: 'activate', id: uid },
            ],
          },
        })
      } catch (error) {
        publish({
          type: 'upsert',
          notice: {
            key,
            source: 'import',
            severity: 'error',
            title: { key: 'deep_link_import_failed_message' },
            detail: formatError(error),
            actions: [{ kind: 'details' }],
          },
        })
      }
    }

    const stop = receiveDeepLinks(
      {
        listen: (onPoke) =>
          events.schemeRequestReceivedEvent.listen(onPoke).catch((error) => {
            listenerRegistered = false
            throw error
          }),
        take: async () => await commands.takePendingDeepLinks(),
      },
      handleDeepLink,
      (error) => {
        console.error('[deep-link] delivery failed:', error)
      },
    )

    return () => {
      stop()
      listenerRegistered = false
    }
  }, [publish, navigate])
}
