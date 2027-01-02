import CheckRounded from '~icons/material-symbols/check-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import { motion, useReducedMotion } from 'motion/react'
import { useMemo, useState, type ReactNode } from 'react'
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
import { IconPlate } from './icon-plate'
import { IconReplaceDialog } from './icon-replace-dialog'
import {
  ICON_SET_MODES,
  iconLibrary,
  MACOS_TRAY_ICON_PRESETS,
  stateLabels,
  type IconPreview,
  type IconSetPreset,
  type TrayIconStateMode,
  type UploadPreset,
} from './icon-set-presets'
import {
  IconSetSelectionProvider,
  type ActivePreset,
} from './icon-set-selection'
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

  // A runtime that serves no icons (a LuCI dialog) has no URL to match.
  const icons: Record<TrayIconStateMode, string | undefined> = {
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
      const tonePresets = store.presets.filter(
        (preset) => preset.kind === 'tone',
      )
      // When a platform offers only one tone preset (macOS), any saved tone
      // without stored icons resolves to it.
      const tonePreset =
        tonePresets.find((preset) => preset.tone === tone) ??
        (tonePresets.length === 1 ? tonePresets[0] : undefined)
      if (tonePreset && !stored.some(Boolean)) return tonePreset.id

      const current = await Promise.all(
        urls.filter((url) => url !== undefined).map((url) => imagePixels(url)),
      )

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

const PresetPlates = ({ previews }: { previews: IconPreview[] }) => (
  <span
    data-slot="tray-icon-mode-previews"
    className="flex shrink-0 items-center gap-1.5"
  >
    {previews.map(({ src, bar, alt }) => (
      <IconPlate
        key={src}
        bar={bar}
        altBar={alt?.bar}
        className="size-10"
        icon={<img src={src} alt="" className="size-5" />}
        altIcon={alt && <img src={alt.src} alt="" className="size-5" />}
      />
    ))}
  </span>
)

const ModeCard = ({
  value,
  selected,
  disabled,
  loading,
  title,
  description,
  icon,
}: {
  value: ActivePreset
  selected: boolean
  disabled?: boolean
  loading?: boolean
  title: string
  description?: string
  icon: ReactNode
}) => {
  const reducedMotion = useReducedMotion()

  return (
    <RadioCard
      value={value}
      data-slot="tray-icon-mode"
      data-selected={selected}
      disabled={disabled}
      icon={icon}
      title={
        <span className="flex w-full items-center justify-between gap-2">
          <span className="text-base leading-6 font-semibold">{title}</span>

          <span
            data-slot="tray-icon-mode-check"
            className={cn(
              'bg-primary text-on-primary flex size-6 shrink-0 items-center justify-center rounded-full',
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
      }
      description={
        description && (
          <span
            className={cn(
              'text-xs leading-4',
              selected
                ? 'text-on-primary-container/80'
                : 'text-on-surface-variant',
            )}
          >
            {description}
          </span>
        )
      }
      className={cn(
        [
          'rounded-extra-large relative isolate h-auto min-h-0 min-w-0',
          'items-center gap-4 border-0 px-4 py-3 text-left',
          'sm:min-h-40 sm:flex-col sm:items-stretch sm:justify-between sm:gap-3.5 sm:p-4',
          '[&>[data-slot=radio-card-ring]]:hidden',
          'sm:[&>[data-slot=radio-card-icon]]:justify-start',
        ],
        // The sliding indicator paints the selected background.
        selected
          ? 'text-on-primary-container! bg-transparent!'
          : [
              'bg-surface-container-lowest! dark:bg-surface-container!',
              'text-on-surface! hover:bg-surface-container-high!',
              'dark:hover:bg-surface-container-high!',
            ],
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
    </RadioCard>
  )
}

function TrayIconConfigContent({ preview }: { preview?: ReactNode }) {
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
  const [selectedState, setSelectedState] =
    useState<TrayIconStateMode>('normal')

  const detectedPreset = useActivePreset(revisions).data
  const activeMode = chosenMode ?? detectedPreset
  const isCustom = activeMode === 'custom'
  const busy = applyingPreset != null || pendingMode != null

  // Choosing a preset deletes the stored icons. They are the user's own when
  // no preset describes them, or while that is still being worked out.
  const storedCount = useQueries({
    queries: store.modes.map((mode) => store.isSetQuery(mode)),
  }).filter(({ data }) => data).length
  const replacesCustom =
    storedCount > 0 && (detectedPreset ?? chosenMode ?? 'custom') === 'custom'
  // Kept after closing, so the dialog's text does not change on the way out.
  const [replacement, setReplacement] = useState<IconSetPreset>()
  const [confirmingReplace, setConfirmingReplace] = useState(false)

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
        await task()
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

  const modeLabels = stateLabels()

  const library: TrayIconLibraryItem[] = iconLibrary(store.modes, {
    includeBlackCat: store.includeBlackCat,
  }).map(({ id, src, bar, group, family, mode }) => ({
    id,
    src,
    bar,
    group,
    label: `${family()} · ${modeLabels[mode]}`,
  }))

  return (
    <IconSetSelectionProvider
      value={{
        activeMode,
        selectedState,
        selectState: setSelectedState,
        revisions,
      }}
    >
      {preview}

      <div
        data-slot="tray-icon-config"
        aria-busy={busy}
        className="flex flex-col"
      >
        <SettingsLabel>{store.messages.presetTitle()}</SettingsLabel>

        <IconReplaceDialog
          open={confirmingReplace}
          onOpenChange={setConfirmingReplace}
          count={storedCount}
          preset={replacement}
          onConfirm={applyPreset}
        >
          <RadioGroup
            value={activeMode ?? null}
            onValueChange={(value: ActivePreset) => {
              if (value === 'custom') {
                setChosenMode(value)
                return
              }

              const preset = store.presets.find((item) => item.id === value)
              if (!preset) return
              if (replacesCustom) {
                setReplacement(preset)
                setConfirmingReplace(true)
                return
              }

              applyPreset(preset)
            }}
            aria-label={store.messages.label()}
            orientation="horizontal"
            className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] sm:gap-4"
          >
            {store.presets.map((preset) => (
              <ModeCard
                key={preset.id}
                value={preset.id}
                title={preset.label()}
                description={preset.hint?.()}
                selected={activeMode === preset.id}
                loading={applyingPreset === preset.id}
                disabled={busy}
                icon={<PresetPlates previews={preset.previews} />}
              />
            ))}

            <ModeCard
              value="custom"
              title={m.settings_nyanpasu_tray_icon_custom()}
              description={m.settings_nyanpasu_tray_icon_custom_description()}
              selected={isCustom}
              disabled={busy}
              icon={
                <span className="bg-secondary-container text-on-secondary-container flex size-12 items-center justify-center rounded-full">
                  <TuneRounded className="size-5" />
                </span>
              }
            />
          </RadioGroup>
        </IconReplaceDialog>
      </div>

      {activeMode && (
        <TrayIconEditor
          editable={isCustom}
          activePreset={store.presets.find(({ id }) => id === activeMode)}
          library={library}
          modeLabels={modeLabels}
          pendingMode={pendingMode}
          busy={busy}
          revisions={revisions}
          onAssign={assignIcon}
          onUpload={uploadIcon}
        />
      )}
    </IconSetSelectionProvider>
  )
}

/**
 * The icon set editor. `preview` renders above it and can read the editor's
 * selection with `useIconSetSelection`.
 */
export default function TrayIconConfig({ preview }: { preview?: ReactNode }) {
  const inheritedStore = useIconSetStore()

  const linux = useMatchesPlatform({ surface: 'desktop', clientOs: 'linux' })
  const macos = useMatchesPlatform({ surface: 'desktop', clientOs: 'macos' })

  // Only a Linux tray shows the transparent proxy state, and macOS does not
  // offer the automatic or black normal cat.
  const store = useMemo<IconSetStore>(() => {
    if (inheritedStore !== TRAY_ICON_STORE) return inheritedStore
    if (linux) {
      return {
        ...TRAY_ICON_STORE,
        modes: [...ICON_SET_MODES, 'transparent_proxy'],
      }
    }
    if (macos) {
      return {
        ...TRAY_ICON_STORE,
        presets: MACOS_TRAY_ICON_PRESETS,
        includeBlackCat: false,
      }
    }

    return inheritedStore
  }, [inheritedStore, linux, macos])

  return (
    <IconSetStoreProvider value={store}>
      <TrayIconConfigContent preview={preview} />
    </IconSetStoreProvider>
  )
}
