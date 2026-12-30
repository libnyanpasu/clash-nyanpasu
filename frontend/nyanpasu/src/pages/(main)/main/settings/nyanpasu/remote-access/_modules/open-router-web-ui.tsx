import { useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useRemoteAccess } from '@nyanpasu/query'
import { routerWebUiOrigin } from '../../_modules/web-ui-origin'

/**
 * Opens the router's web interface signed in as an operator. The tab is opened before the code is
 * requested, since a browser blocks one that no click opened.
 */
export default function OpenRouterWebUi({ port }: { port: number }) {
  const { http, issueLaunchCode } = useRemoteAccess()
  const [error, setError] = useState<string | null>(null)

  const reachable = http?.listen != null && http.listen !== 'local'
  const served = http?.serve_webui ?? true

  const handleOpen = async () => {
    setError(null)

    const tab = window.open('', '_blank')
    if (!tab) {
      setError(m.settings_remote_access_open_blocked())
      return
    }
    tab.opener = null

    try {
      const issued = await issueLaunchCode.mutateAsync({ role: 'operator' })
      if (!issued) {
        throw new Error(m.settings_remote_access_status_error())
      }

      const url = new URL(routerWebUiOrigin(port))
      url.searchParams.set('code', issued.code)
      tab.location.replace(url.href)
    } catch (failure) {
      tab.close()
      setError(formatError(failure))
    }
  }

  return (
    <div className="flex flex-col gap-2" data-slot="remote-access-open-router">
      <div>
        <Button
          variant="flat"
          data-slot="remote-access-open"
          disabled={!reachable || !served || issueLaunchCode.isPending}
          onClick={handleOpen}
        >
          {m.settings_remote_access_open()}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-error text-sm">
          {error}
        </p>
      )}
    </div>
  )
}
