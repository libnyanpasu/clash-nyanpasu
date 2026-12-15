import {
  Item,
  ItemContent,
  ItemDescription,
  ItemTitle,
  ItemTrailing,
} from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { usePlatform } from '@nyanpasu/platform/react'
import { invokeMutation, useFullSetting, useQueryApi } from '@nyanpasu/query'
import { type ProfileFileOpener } from '@nyanpasu/rpc/types'
import { useMutation, useQueryClient } from '@tanstack/react-query'

export default function ProfileFileOpenerSelector() {
  const { clientOs } = usePlatform()
  const { value } = useFullSetting('profile_file_opener')
  const api = useQueryApi()
  const queryClient = useQueryClient()
  const command = api.mutations.setProfileFileOpener()
  const update = useMutation({
    mutationKey: command.mutationKey,
    mutationFn: (opener: ProfileFileOpener) =>
      invokeMutation(command, { opener }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: api.queries.getAppConfig().queryKey,
      }),
  })

  const options = [
    {
      type: 'system_default',
      label: m.settings_user_interface_file_opener_default(),
    },
    { type: 'vs_code', label: 'VS Code' },
    { type: 'zed', label: 'Zed' },
    { type: 'notepad_plus_plus', label: 'Notepad++' },
    { type: 'custom', label: m.settings_user_interface_file_opener_custom() },
  ] as const

  const handleSelect = useLockFn(async (type: ProfileFileOpener['type']) => {
    try {
      if (type === 'custom') {
        const path = await api.rpc.openNativeFileDialog(
          m.settings_user_interface_file_opener_custom(),
          clientOs === 'windows'
            ? [
                {
                  name: m.settings_user_interface_file_opener_custom(),
                  extensions: ['exe'],
                },
              ]
            : [],
        )
        if (path) await update.mutateAsync({ type, path })
        return
      }
      await update.mutateAsync({ type })
    } catch (error) {
      await message(formatError(error), {
        title: m.settings_user_interface_file_opener(),
        kind: 'error',
        error,
      })
    }
  })

  return (
    <Item data-slot="profile-file-opener-selector">
      <ItemContent>
        <ItemTitle>{m.settings_user_interface_file_opener()}</ItemTitle>
        {value?.type === 'custom' ? (
          <ItemDescription className="truncate">{value.path}</ItemDescription>
        ) : null}
      </ItemContent>

      <ItemTrailing>
        <Select
          variant="chip"
          value={value?.type}
          disabled={!value || update.isPending}
          onValueChange={(type) =>
            handleSelect(type as ProfileFileOpener['type'])
          }
        >
          <SelectTrigger aria-label={m.settings_user_interface_file_opener()}>
            <SelectValue />
          </SelectTrigger>

          <SelectContent>
            {options
              .filter(
                (option) =>
                  option.type !== 'notepad_plus_plus' || clientOs === 'windows',
              )
              .map(({ type, label }) => (
                <SelectItem key={type} value={type}>
                  {label}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </ItemTrailing>
    </Item>
  )
}
