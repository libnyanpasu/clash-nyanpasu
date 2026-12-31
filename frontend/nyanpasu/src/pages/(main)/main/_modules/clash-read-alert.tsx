import ErrorRounded from '~icons/material-symbols/error-outline-rounded'
import type { PropsWithChildren } from 'react'
import {
  Alert,
  AlertAction,
  AlertContent,
  AlertTitle,
} from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { m } from '@/paraglide/messages'

export function ClashReadAlert({
  message,
  retry,
  pending,
}: {
  message: string
  retry: () => void
  pending?: boolean
}) {
  return (
    <Alert
      variant="outline"
      tone="error"
      icon={<ErrorRounded />}
      className="items-center"
    >
      <AlertContent>
        <AlertTitle className="wrap-anywhere">{message}</AlertTitle>
      </AlertContent>
      <AlertAction>
        <Button
          type="button"
          variant="tonal"
          className="min-h-12"
          loading={pending}
          onClick={() => retry()}
        >
          {m.common_retry()}
        </Button>
      </AlertAction>
    </Alert>
  )
}

/** Reserve empty states for successful reads, including during a manual retry. */
export function ClashQueryResult({
  query,
  message,
  children,
  inset,
}: PropsWithChildren<{
  inset?: boolean
  query: {
    isPending: boolean
    isError: boolean
    isFetching: boolean
    refetch: () => Promise<unknown>
  }
  message: string
}>) {
  if (query.isPending) return null
  if (!query.isError) return children

  const alert = (
    <ClashReadAlert
      message={message}
      retry={query.refetch}
      pending={query.isFetching}
    />
  )

  if (inset) return <div className="p-3">{alert}</div>
  return alert
}
