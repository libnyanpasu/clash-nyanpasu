import { Alert } from '@nyanpasu/ui/alert'

export default function Notice({
  error,
  children,
}: {
  error?: boolean
  children: string
}) {
  return error ? (
    <Alert tone="error" role="status">
      {children}
    </Alert>
  ) : (
    <p className="text-on-surface-variant py-6 text-center text-sm">
      {children}
    </p>
  )
}
