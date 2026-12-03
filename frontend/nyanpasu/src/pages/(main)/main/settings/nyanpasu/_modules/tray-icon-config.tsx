import CheckRounded from '~icons/material-symbols/check-rounded'
import { cva } from 'class-variance-authority'
import { motion, useReducedMotion } from 'motion/react'
import { useMemo, useState, type ReactNode } from 'react'
import { MaterialShape } from '@nyanpasu/ui/material-shape'
import { CircularProgress } from '@nyanpasu/ui/progress'
import { RadioCard, RadioGroup } from '@nyanpasu/ui/radio-group'
import { m } from '@/paraglide/messages'
import { pickFile, type SelectedFile } from '@/utils/file-picker'
import { message } from '@/utils/notification'
import { useLockFn } from '@nyanpasu/hooks'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { invokeMutation, useSetting } from '@nyanpasu/query'
import type { TrayNormalIconTone } from '@nyanpasu/rpc/types'
import { cn } from '@nyanpasu/utils'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { SettingsLabel } from '../../../_modules/settings-card'
import {
  ICON_SET_MODES,
  iconLibrary,
  type IconPreview,
  type IconSetPreset,
  type TrayIconStateMode,
  type UploadPreset,
} from './icon-set-presets'
import {
  IconSetStoreProvider,
  TRAY_ICON_STORE,
  useIconSetStore,
  type IconSetStore,
} from './icon-set-store'
import { TrayIconEditor, type TrayIconLibraryItem } from './tray-icon-editor'

const NO_REVISIONS: Record<TrayIconStateMode, number> = {
  normal: 0,
  tun: 0,
  system_proxy: 0,
  transparent_proxy: 0,
}

const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }

  return btoa(binary)
}

const imageBase64 = async (url: string) => {
  const response = await fetch(url)
  if (!response.ok)
    throw new Error(`Failed to load tray preset: ${response.status}`)

  return bytesToBase64(new Uint8Array(await response.arrayBuffer()))
}

const setIconFromSelection = async (
  store: IconSetStore,
  mode: TrayIconStateMode,
  selected: SelectedFile,
) => {
  if (selected.type === 'path') {
    await invokeMutation(store.setIcon, { mode, path: selected.path })
  } else {
    const bytes = new Uint8Array(await selected.file.arrayBuffer())
    await invokeMutation(store.setIconFromBytes, {
      mode,
      bytesBase64: bytesToBase64(bytes),
    })
  }
}

const IMAGE_FILTERS = [
  { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'ico'] },
]

/** A preset id, or `custom` for a set no preset describes. */
type ActivePreset = string

const imagePixels = async (src: string) => {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Failed to load icon pixels'))
    image.src = src
  })
  const canvas = document.createElement('canvas')
  canvas.width = image.naturalWidth
  canvas.height = image.naturalHeight
  const context = canvas.getContext('2d')!
  context.drawImage(image, 0, 0)

  return context.getImageData(0, 0, canvas.width, canvas.height)
}

const isSamePixels = (a: ImageData, b: ImageData) =>
  a.width === b.width &&
  a.height === b.height &&
  a.data.every((value, index) => value === b.data[index])

// With no icon stored, the bundled cats show in the configured tone. Otherwise
// the stored icons are matched against the upload presets on decoded pixels,
// as the backend re-encodes what it saves.
const useActivePreset = (revisions: Record<TrayIconStateMode, number>) => {
  const store = useIconSetStore()

  const { value: tone } = useSetting('tray_normal_icon_tone')

  const isSet = useQueries({
    queries: store.modes.map((mode) => store.isSetQuery(mode)),
  })

  const icons: Record<TrayIconStateMode, string> = {
    normal: store.useIcon('normal', revisions.normal),
    tun: store.useIcon('tun', revisions.tun),
    system_proxy: store.useIcon('system_proxy', revisions.system_proxy),
    transparent_proxy: store.useIcon(
      'transparent_proxy',
      revisions.transparent_proxy,
    ),
  }
  const urls = store.modes.map((mode) => icons[mode])
  const stored = isSet.map(({ data }) => data)

  return useQuery({
    queryKey: ['iconSetActivePreset', store.kind, urls, { tone, stored }],
    enabled:
      urls.every(Boolean) &&
      stored.every((value) => value !== undefined) &&
      tone !== undefined,
    queryFn: async (): Promise<ActivePreset> => {
      const tonePreset = store.presets.find(
        (preset) => preset.kind === 'tone' && preset.tone === tone,
      )
      if (tonePreset && !stored.some(Boolean)) return tonePreset.id

      const current = await Promise.all(urls.map((url) => imagePixels(url)))

      for (const preset of store.presets) {
        if (preset.kind !== 'upload') continue

        const candidates = await Promise.all(
          store.modes.map((mode) => imagePixels(preset.icons[mode])),
        )
        if (candidates.every((pixels, i) => isSamePixels(pixels, current[i]))) {
          return preset.id
        }
      }

      return 'custom'
    },
  })
}

// Fixed bar colors rather than theme tokens: a cat made for one bar color is
// previewed on that color whatever the app theme is. They sit at the ends of
// the scale so the shape stands out from the card in either theme.
const presetPreviewVariants = cva('size-12', {
  variants: {
    bar: {
      dark: 'bg-[#111318]',
      light: 'bg-white',
      none: 'bg-surface',
    },
  },
  defaultVariants: { bar: 'none' },
})

const PresetPreviews = ({ previews }: { previews: IconPreview[] }) => (
  <span
    data-slot="tray-icon-mode-previews"
    className="flex w-full justify-around gap-2"
  >
    {previews.map(({ src, bar }) => (
      <MaterialShape
        key={src}
        data-bar={bar}
        className={presetPreviewVariants({ bar })}
      >
        <img src={src} alt="" className="size-7" />
      </MaterialShape>
    ))}
  </span>
)

const ModeCard = ({
  value,
  selected,
  disabled,
  loading,
  title,
  children,
}: {
  value: ActivePreset
  selected: boolean
  disabled?: boolean
  loading?: boolean
  title: string
  children: ReactNode
}) => {
  const reducedMotion = useReducedMotion()

  return (
    <RadioCard
      value={value}
      data-slot="tray-icon-mode"
      data-selected={selected}
      disabled={disabled}
      className={cn(
        [
          'rounded-extra-large relative isolate h-auto min-h-0 min-w-0',
          'flex-col items-stretch gap-3 border-0 p-4 text-left',
          '[&>[data-slot=radio-card-ring]]:hidden',
        ],
        // The sliding indicator paints the selected background.
        selected
          ? 'text-on-primary-container! bg-transparent!'
          : 'text-on-surface-variant! bg-surface-container-high! hover:brightness-95',
      )}
    >
      {selected && (
        <motion.span
          layoutId="tray-icon-mode-indicator"
          data-slot="tray-icon-mode-indicator"
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: 'spring', stiffness: 520, damping: 40 }
          }
          className="bg-primary-container rounded-extra-large absolute inset-0 -z-10"
        />
      )}

      <span className="flex items-center justify-between gap-2">
        <span className="font-semibold">{title}</span>

        <span
          data-slot="tray-icon-mode-check"
          className={cn(
            'bg-primary text-on-primary flex size-5 items-center justify-center rounded-full',
            !selected && !loading && 'invisible',
          )}
        >
          {loading ? (
            <CircularProgress className="size-4" indeterminate />
          ) : (
            <CheckRounded className="size-4" />
          )}
        </span>
      </span>

      {children}
    </RadioCard>
  )
}

function TrayIconConfigContent() {
  const queryClient = useQueryClient()

  const store = useIconSetStore()

  const { upsert: upsertTone } = useSetting('tray_normal_icon_tone')

  const [applyingPreset, setApplyingPreset] = useState<string>()
  const [pendingMode, setPendingMode] = useState<TrayIconStateMode>()
  const [revisions, setRevisions] =
    useState<Record<TrayIconStateMode, number>>(NO_REVISIONS)
  // The mode the user picked. Until then it follows the preset the saved icons
  // match, so a custom mix that happens to equal a preset is not mistaken for
  // that preset after the user chose to edit it.
  const [chosenMode, setChosenMode] = useState<ActivePreset>()

  const detectedPreset = useActivePreset(revisions).data
  const activeMode = chosenMode ?? detectedPreset
  const isCustom = activeMode === 'custom'
  const busy = applyingPreset != null || pendingMode != null

  const lock = useLockFn(async (task: () => Promise<void>) => task())

  const refreshIcons = (modes: TrayIconStateMode[]) => {
    setRevisions((previous) => {
      const next = { ...previous }
      for (const mode of modes) next[mode] += 1

      return next
    })

    return Promise.all(
      modes.map((mode) =>
        queryClient.invalidateQueries({ queryKey: [store.isSetKey, mode] }),
      ),
    )
  }

  // Removing every stored icon brings back the bundled cats.
  const applyTone = async (tone: TrayNormalIconTone) => {
    for (const mode of store.modes) {
      await invokeMutation(store.setIcon, { mode, path: null })
    }
    await upsertTone(tone)
  }

  const uploadPreset = async (preset: UploadPreset) => {
    // Load all assets before changing any saved icon.
    const icons = await Promise.all(
      store.modes.map(async (mode) => ({
        mode,
        base64: await imageBase64(preset.icons[mode]),
      })),
    )
    for (const { mode, base64 } of icons) {
      await invokeMutation(store.setIconFromBytes, {
        mode,
        bytesBase64: base64,
      })
    }
  }

  const applyPreset = (preset: IconSetPreset) =>
    lock(async () => {
      setApplyingPreset(preset.id)
      try {
        if (preset.kind === 'tone') {
          await applyTone(preset.tone)
        } else {
          await uploadPreset(preset)
        }
        setChosenMode(preset.id)
        message(store.messages.setSuccess(), { kind: 'info' })
      } catch (error) {
        message(store.messages.setFailed(), {
          kind: 'error',
          error,
        })
      } finally {
        // Refresh even after a failure: earlier writes may have succeeded.
        await refreshIcons(store.modes)
        setApplyingPreset(undefined)
      }
    })

  // Runs one state's write. `task` resolves to the success message, or to
  // null when the user cancelled and nothing was written.
  const updateStateIcon = (
    mode: TrayIconStateMode,
    task: () => Promise<string | null>,
    failure: string,
  ) =>
    lock(async () => {
      setPendingMode(mode)
      try {
        const success = await task()
        if (success == null) {
          return
        }

        message(success, { kind: 'info' })
      } catch (error) {
        console.error(error)
        message(failure, { kind: 'error', error })
      } finally {
        await refreshIcons([mode])
        setPendingMode(undefined)
      }
    })

  const assignIcon = (mode: TrayIconStateMode, iconId: string) => {
    const item = library.find(({ id }) => id === iconId)
    if (!item) return

    return updateStateIcon(
      mode,
      async () => {
        await invokeMutation(store.setIconFromBytes, {
          mode,
          bytesBase64: await imageBase64(item.src),
        })

        return store.messages.setSuccess()
      },
      store.messages.setFailed(),
    )
  }

  const uploadIcon = (mode: TrayIconStateMode) =>
    updateStateIcon(
      mode,
      async () => {
        const selected = await pickFile(null, IMAGE_FILTERS)
        if (!selected) return null

        await setIconFromSelection(store, mode, selected)

        return store.messages.setSuccess()
      },
      store.messages.setFailed(),
    )

  const modeLabels = {
    normal: m.settings_nyanpasu_tray_icon_normal(),
    tun: m.settings_nyanpasu_tray_icon_tun(),
    system_proxy: m.settings_nyanpasu_tray_icon_system_proxy(),
    transparent_proxy: m.settings_nyanpasu_tray_icon_transparent_proxy(),
  } satisfies Record<TrayIconStateMode, string>

  const library: TrayIconLibraryItem[] = iconLibrary(store.modes).map(
    ({ id, src, family, mode }) => ({
      id,
      src,
      label: `${family()} · ${modeLabels[mode]}`,
    }),
  )

  return (
    <>
      <div
        data-slot="tray-icon-config"
        aria-busy={busy}
        className="flex flex-col"
      >
        <SettingsLabel>{store.messages.presetTitle()}</SettingsLabel>

        <RadioGroup
          value={activeMode ?? null}
          onValueChange={(value: ActivePreset) => {
            if (value === 'custom') {
              setChosenMode(value)
              return
            }

            const preset = store.presets.find((item) => item.id === value)
            if (preset) {
              applyPreset(preset)
            }
          }}
          aria-label={store.messages.label()}
          orientation="horizontal"
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          {store.presets.map((preset) => (
            <ModeCard
              key={preset.id}
              value={preset.id}
              title={preset.label()}
              selected={activeMode === preset.id}
              loading={applyingPreset === preset.id}
              disabled={busy}
            >
              <PresetPreviews previews={preset.previews} />
            </ModeCard>
          ))}

          <ModeCard
            value="custom"
            title={m.settings_nyanpasu_tray_icon_custom()}
            selected={isCustom}
            disabled={busy}
          >
            <span className="text-xs">
              {m.settings_nyanpasu_tray_icon_custom_description()}
            </span>
          </ModeCard>
        </RadioGroup>
      </div>

      {activeMode && (
        <TrayIconEditor
          editable={isCustom}
          library={library}
          modeLabels={modeLabels}
          pendingMode={pendingMode}
          busy={busy}
          revisions={revisions}
          onAssign={assignIcon}
          onUpload={uploadIcon}
        />
      )}
    </>
  )
}

export default function TrayIconConfig() {
  const inheritedStore = useIconSetStore()

  const linux = useMatchesPlatform({ surface: 'desktop', clientOs: 'linux' })

  // Only a Linux tray shows the transparent proxy state.
  const store = useMemo<IconSetStore>(
    () =>
      inheritedStore === TRAY_ICON_STORE && linux
        ? {
            ...TRAY_ICON_STORE,
            modes: [...ICON_SET_MODES, 'transparent_proxy'],
          }
        : inheritedStore,
    [inheritedStore, linux],
  )

  return (
    <IconSetStoreProvider value={store}>
      <TrayIconConfigContent />
    </IconSetStoreProvider>
  )
}
