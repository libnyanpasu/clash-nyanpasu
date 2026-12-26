import { FormProvider, useForm } from 'react-hook-form'
import { expect, test } from 'vitest'
import { render } from 'vitest-browser-react'
import type { Surface } from '@nyanpasu/platform'
import { PlatformProvider } from '@nyanpasu/platform/react'
import { ProfileType } from '../src/pages/(main)/main/profiles/_modules/consts'
import { LocalFileField } from '../src/pages/(main)/main/profiles/_modules/create-profile-fields'
import {
  ACCEPT_EXTENSIONS,
  formSchema,
  getDefaultValues,
  type CreateKind,
} from '../src/pages/(main)/main/profiles/_modules/create-profile-schema'

const Field = ({ surface }: { surface: Surface }) => {
  const form = useForm({ defaultValues: getDefaultValues('file', 'local') })

  return (
    <PlatformProvider platform={{ surface, clientOs: 'unknown' }}>
      <FormProvider {...form}>
        <LocalFileField disabled={false} />
      </FormProvider>
    </PlatformProvider>
  )
}

test.for([
  ['mobile', null],
  ['browser', '.yaml,.yml'],
] as const)('the %s picker is filtered by %s', async ([surface, accept]) => {
  const view = await render(<Field surface={surface} />)

  expect(
    view.container.querySelector('input[type="file"]')!.getAttribute('accept'),
  ).toBe(accept)
})

const refused = (kind: CreateKind, fileName: string) =>
  formSchema
    .safeParse({ ...getDefaultValues(kind, 'local'), fileName })
    .error?.issues.map((issue) => issue.path.join('.')) ?? []

test.for([
  'file',
  ProfileType.JavaScript,
  ProfileType.Lua,
  ProfileType.Merge,
] as const)('a %s profile refuses a file of another type', (kind) => {
  expect(refused(kind, 'photo.png')).toEqual(['fileName'])
  for (const extension of ACCEPT_EXTENSIONS[kind]) {
    expect(refused(kind, `Name${extension.toUpperCase()}`)).toEqual([])
  }
})
