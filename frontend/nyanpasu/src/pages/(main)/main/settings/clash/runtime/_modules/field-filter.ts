import { useMemo } from 'react'
import CLASH_FIELD from '@/assets/json/clash-field.json'
import { useProfile } from '@nyanpasu/query'

export type FieldGroup = keyof typeof CLASH_FIELD

export const FIELD_GROUPS = Object.keys(CLASH_FIELD) as FieldGroup[]

export const isFieldGroup = (value: string): value is FieldGroup =>
  (FIELD_GROUPS as string[]).includes(value)

// Nyanpasu's own control fields are always enabled and cannot be toggled.
export const isControlFieldGroup = (group: FieldGroup) =>
  group === 'default' || group === 'handle'

export const useEnabledFields = () => {
  const { query } = useProfile()

  return useMemo(
    () => [
      ...Object.keys(CLASH_FIELD.default),
      ...Object.keys(CLASH_FIELD.handle),
      ...(query.data?.valid ?? []),
    ],
    [query.data],
  )
}
