import z from 'zod'
import { definitionOf as importDefinitionOf } from '@/components/profile-import/import-kind'
import { m } from '@/paraglide/messages'
import { formatDate } from '@/utils/date'
import { ProfileTemplate } from '@nyanpasu/query'
import {
  type ProfileDefinition_Deserialize,
  type ProfileImportKind,
  type ProfileSource_Deserialize,
} from '@nyanpasu/rpc/types'
import { ProfileType } from './consts'

export const CONFIG_KINDS = ['file', 'composition'] as const

export const TRANSFORM_KINDS = [
  ProfileType.JavaScript,
  ProfileType.Lua,
  ProfileType.Merge,
] as const

export type CreateKind =
  (typeof CONFIG_KINDS)[number] | (typeof TRANSFORM_KINDS)[number]

/** The sources of a created profile; a remote one goes through URL import. */
export type CreateSource = 'local' | 'external'

export const formSchema = z
  .object({
    kind: z.enum([...CONFIG_KINDS, ...TRANSFORM_KINDS]),
    source: z.enum(['local', 'external']),
    name: z.string(),
    desc: z.string(),
    fileName: z.string().nullable(),
    fileContent: z.string().nullable(),
    externalPath: z.string(),
    externalMode: z.enum(['mirror', 'symlink']),
    members: z.array(z.string()),
  })
  .superRefine((data, ctx) => {
    if (data.kind === 'composition') {
      if (data.members.length < 2) {
        ctx.addIssue({
          code: 'custom',
          path: ['members'],
          message: m.profile_composition_min_members_hint(),
        })
      }
      return
    }

    // A picker cannot be relied on to narrow the choice.
    const extensions = ACCEPT_EXTENSIONS[data.kind]
    const fileName = data.fileName?.toLowerCase()
    if (
      data.source === 'local' &&
      fileName &&
      !extensions.some((extension) => fileName.endsWith(extension))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['fileName'],
        message: m.profile_import_local_file_type_label({
          types: extensions.join(', '),
        }),
      })
    }

    if (data.source === 'external' && !data.externalPath) {
      ctx.addIssue({
        code: 'custom',
        path: ['externalPath'],
        message: m.profile_external_path_required(),
      })
    }
  })

export type FormValues = z.infer<typeof formSchema>

export const getDefaultValues = (
  kind: CreateKind,
  source: CreateSource,
): FormValues => ({
  kind,
  source,
  name: '',
  desc: '',
  fileName: null,
  fileContent: null,
  externalPath: '',
  externalMode: 'mirror',
  members: [],
})

export const KIND_LABELS = {
  file: () => m.profile_kind_file(),
  composition: () => m.profile_kind_composition(),
  [ProfileType.JavaScript]: () => 'JavaScript',
  [ProfileType.Lua]: () => 'Lua',
  [ProfileType.Merge]: () => 'YAML',
} satisfies Record<CreateKind, () => string>

export const ACCEPT_EXTENSIONS = {
  file: ['.yaml', '.yml'],
  composition: [],
  [ProfileType.JavaScript]: ['.js'],
  [ProfileType.Lua]: ['.lua'],
  [ProfileType.Merge]: ['.yaml', '.yml'],
} satisfies Record<CreateKind, string[]>

const TEMPLATES = {
  file: ProfileTemplate.profile,
  composition: null,
  [ProfileType.JavaScript]: ProfileTemplate.javascript,
  [ProfileType.Lua]: ProfileTemplate.luascript,
  [ProfileType.Merge]: ProfileTemplate.merge,
} satisfies Record<CreateKind, string | null>

export const templateOf = (kind: CreateKind) => TEMPLATES[kind]

const IMPORT_KINDS = {
  file: 'config',
  [ProfileType.JavaScript]: 'javascript',
  [ProfileType.Lua]: 'lua',
  [ProfileType.Merge]: 'overlay',
} satisfies Record<Exclude<CreateKind, 'composition'>, ProfileImportKind>

export const definitionOf = (
  kind: Exclude<CreateKind, 'composition'>,
  source: ProfileSource_Deserialize,
): ProfileDefinition_Deserialize =>
  importDefinitionOf(IMPORT_KINDS[kind], source)

const baseName = (path: string) =>
  path
    .split(/[\\/]/)
    .at(-1)
    ?.replace(/\.[^.]+$/, '') ?? ''

/** The user's name, else the picked file's stem, else a timestamped label. */
export const fallbackName = (values: FormValues) => {
  const picked =
    values.source === 'external' ? values.externalPath : values.fileName
  return (
    values.name.trim() ||
    (picked && baseName(picked)) ||
    `${KIND_LABELS[values.kind]()} - ${formatDate(new Date())}`
  )
}
