import { type PropsWithChildren } from 'react'
import { Alert } from '@nyanpasu/ui/alert'
import { m } from '@/paraglide/messages'
import { useCapabilities, type PermissionName } from './capabilities'

/**
 * Keeps the controls of a page visible but inert for a caller that lacks one of
 * `permissions`, and says so, instead of letting every control fire a rejected
 * request. A caller holding every permission sees `children` unchanged.
 *
 * The fieldset only disables form controls, so it generates no box
 * (`contents`) and the slider, which is not one, is disabled by its role.
 */
export function ReadOnlyScope({
  permissions,
  commands,
  banner = true,
  children,
}: PropsWithChildren<{
  permissions?: readonly PermissionName[]
  /** Commands whose availability is also required to edit controls in this scope. */
  commands?: readonly string[]
  /** Leave the explanation to the one sibling scope that shows it. */
  banner?: boolean
}>) {
  const { hasPermissions, canCall, isHeadless } = useCapabilities()

  const allowed =
    (permissions === undefined || hasPermissions(permissions)) &&
    (commands === undefined || commands.every(canCall))

  if (allowed) {
    return <>{children}</>
  }

  return (
    <>
      {banner && (
        <Alert
          tone="neutral"
          role="status"
          data-slot="read-only-banner"
          className="mx-4 mb-4"
        >
          {isHeadless
            ? m.auth_read_only_banner_remote()
            : m.auth_read_only_banner()}
        </Alert>
      )}

      <fieldset
        disabled
        data-slot="read-only-scope"
        className="contents [&_[role=slider]]:pointer-events-none"
      >
        {children}
      </fieldset>
    </>
  )
}
