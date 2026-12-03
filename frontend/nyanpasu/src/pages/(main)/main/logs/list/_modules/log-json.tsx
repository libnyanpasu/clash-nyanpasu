import { useMemo } from 'react'
import { HighlightedCode } from '@/components/ui/highlighted-code'

export default function LogJson({ raw }: { raw: string }) {
  const code = useMemo(() => {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2)
    } catch {
      return raw
    }
  }, [raw])

  return (
    <HighlightedCode
      data-slot="log-json"
      code={code}
      lang="json"
      className="rounded-medium mt-2"
      contentProps={{
        className: 'wrap-anywhere whitespace-pre-wrap leading-relaxed',
      }}
    />
  )
}
