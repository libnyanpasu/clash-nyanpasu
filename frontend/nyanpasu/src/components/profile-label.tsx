import { useMemo } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nyanpasu/ui/tooltip'
import { profileTypeOf } from '@/pages/(main)/main/profiles/_modules/utils'
import type { LabelPart, ProfileLookup } from '@/utils/profile-label'
import { useProfileListing } from '@nyanpasu/query'
import { useNavigate } from '@tanstack/react-router'

export { stepParts, stepKind, stepSubject } from '@/utils/profile-label'
export type { LabelPart, ProfileLookup } from '@/utils/profile-label'

/** A profile that no longer exists falls back to its raw id. */
export function profileName(profiles: ProfileLookup, id: string): string {
  return profiles.get(id)?.name ?? id
}

export function partsText(parts: LabelPart[], profiles: ProfileLookup) {
  return parts
    .map((part) =>
      typeof part === 'string' ? part : profileName(profiles, part.profileId),
    )
    .join('')
}

export function useProfileLookup(options?: {
  enabled?: boolean
}): ProfileLookup {
  const query = useProfileListing(options)
  return useMemo(
    () => new Map(query.data?.items?.map((item) => [item.uid, item]) ?? []),
    [query.data?.items],
  )
}

/** Opens the detail page of a profile; unknown ids are ignored. */
export function useOpenProfile(profiles: ProfileLookup) {
  const navigate = useNavigate()
  return (id: string) => {
    const profile = profiles.get(id)
    if (!profile) return
    navigate({
      to: '/main/profiles/$type/detail/$uid',
      params: { type: profileTypeOf(profile), uid: profile.uid },
    })
  }
}

export function StepLabel({
  parts,
  profiles,
  onOpenProfile,
}: {
  parts: LabelPart[]
  profiles: ProfileLookup
  onOpenProfile: (id: string) => void
}) {
  return parts.map((part, index) =>
    typeof part === 'string' ? (
      part
    ) : (
      <Tooltip key={index}>
        <TooltipTrigger asChild>
          <Badge
            variant="tertiary"
            shape="rounded"
            size="sm"
            className="h-auto max-w-full justify-start px-1.5 py-0.5 text-xs [overflow-wrap:anywhere] whitespace-normal"
            onDoubleClick={() => onOpenProfile(part.profileId)}
          >
            {profileName(profiles, part.profileId)}
          </Badge>
        </TooltipTrigger>
        <TooltipContent className="font-mono">{part.profileId}</TooltipContent>
      </Tooltip>
    ),
  )
}
