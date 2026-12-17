import { m } from '@/paraglide/messages'
import type { MessageRef } from './types'

export function translate(ref: MessageRef) {
  if ('text' in ref) return ref.text
  const message = m[ref.key] as (
    params: Record<string, string | number>,
  ) => string
  return message(ref.params ?? {})
}
