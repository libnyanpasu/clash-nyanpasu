import { m } from '@/paraglide/messages'
import type { ClashCoresDetail } from '@nyanpasu/query'
import type {
  ChecksumKind,
  CoreSource,
  ResourceTag_Serialize,
} from '@nyanpasu/rpc/types'

export const SOURCE_LABELS = {
  bundled: m.settings_clash_core_manager_bundled,
  external: m.settings_clash_core_manager_external,
  managed: m.settings_clash_core_manager_managed,
  invalid: m.settings_clash_core_manager_invalid,
  missing: m.settings_clash_core_manager_missing,
} satisfies Record<CoreSource, () => string>

export function checksumLabel(checksum: ChecksumKind) {
  if (checksum === 'authoritative') {
    return m.settings_clash_core_manager_authoritative()
  }

  if (checksum === 'parsed') {
    return m.settings_clash_core_manager_parsed()
  }

  return m.settings_clash_core_manager_unverified()
}

export function tagLabel(tag: ResourceTag_Serialize) {
  switch (tag.id) {
    case 'channel:stable':
      return m.settings_clash_core_manager_card_channel_stable()
    case 'channel:alpha':
      return m.settings_clash_core_manager_card_channel_alpha()
    default:
      return tag.name
  }
}

export function variantKey(ids: string[]) {
  return JSON.stringify(ids.toSorted())
}

export function getInstalledVariant(item?: ClashCoresDetail | null) {
  if (item?.installedTags?.length) {
    const installed = variantKey(item.installedTags)
    return item.catalog?.variants.find(
      ({ tags }) => variantKey(tags.map((tag) => tag.id)) === installed,
    )
  }

  // The desktop bundle ships the channel-only build, independent of saved preferences.
  if (item?.slot?.source === 'bundled') {
    return item.catalog?.variants.find(
      ({ tags }) => tags.length === 1 && tags[0]?.id.startsWith('channel:'),
    )
  }
}

export function getExtraVariantLabels(item?: ClashCoresDetail | null) {
  if (!item?.installedTags?.length) {
    return []
  }

  const installed = getInstalledVariant(item)

  if (!installed) {
    return item.installedTags.filter((tag) => !tag.startsWith('channel:'))
  }

  return installed.tags
    .filter((tag) => !tag.id.startsWith('channel:'))
    .map(tagLabel)
}
