import AddIcon from '~icons/material-symbols/add-rounded'
import DeleteRounded from '~icons/material-symbols/delete-rounded'
import EditSquareRounded from '~icons/material-symbols/edit-square-rounded'
import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import { AnimatePresence, motion } from 'motion/react'
import { ChangeEvent, PropsWithChildren, useMemo } from 'react'
import { Controller, useForm } from 'react-hook-form'
import z from 'zod'
import { Button } from '@nyanpasu/ui/button'
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  useDialog,
} from '@nyanpasu/ui/dialog'
import { Input } from '@nyanpasu/ui/input'
import TextMarquee from '@nyanpasu/ui/text-marquee'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { message } from '@/utils/notification'
import { zodResolver } from '@hookform/resolvers/zod'
import { useLockFn } from '@nyanpasu/hooks'
import { useClashInfo, useClashSystemSetting } from '@nyanpasu/query'
import { openExternal } from '../../../_modules/open-external'
import { SettingsCardAnimatedItem } from '../../../../_modules/settings-card'
import {
  SettingsList,
  SettingsListActions,
  SettingsListContent,
  SettingsListItem,
} from '../../../../_modules/settings-list'

const useUrlLabels = () => {
  const { data } = useClashInfo()

  return useMemo(() => {
    let host = '127.0.0.1'
    let port = 7890

    if (data?.server) {
      const [h, p] = data.server.split(':')

      host = h
      port = Number(p)
    }

    return {
      host,
      port,
      secret: data?.secret,
    }
  }, [data])
}

const useFormattedUrl = (url: string) => {
  const labels = useUrlLabels()

  return useMemo(() => {
    let result = url

    for (const key of Object.keys(labels) as Array<keyof typeof labels>) {
      const regex = new RegExp(`%${key}`, 'g')

      result = result.replace(regex, String(labels[key] ?? ''))
    }

    return result
  }, [url, labels])
}

const PreviewItem = ({ url }: { url: string }) => {
  const formattedUrl = useFormattedUrl(url)

  return (
    <motion.div
      className="outline-outline-variant rounded-large overflow-hidden p-3 outline"
      initial={{
        height: 0,
        opacity: 0,
      }}
      animate={{
        height: 'auto',
        opacity: 1,
      }}
      exit={{
        height: 0,
        opacity: 0,
      }}
      transition={{
        height: {
          duration: 0.2,
          ease: 'easeInOut',
        },
        opacity: {
          duration: 0.15,
        },
      }}
    >
      <div>{m.settings_web_ui_preview_title()}</div>
      <TextMarquee className="w-full">{formattedUrl}</TextMarquee>
    </motion.div>
  )
}

/**
 * Whether the template opens an http(s) page. Placeholders may stand anywhere,
 * the authority included, so it is checked with sample values in them.
 */
const isWebUiUrl = (template: string) => {
  const sample = template
    .replaceAll('%host', 'localhost')
    .replaceAll('%port', '9090')
    .replaceAll('%secret', 'secret')

  return /^https?:\/\//i.test(sample) && URL.canParse(sample)
}

const formSchema = z.object({
  url: z
    .string()
    .trim()
    .refine(isWebUiUrl, { error: () => m.settings_web_ui_input_invalid() }),
})

/** `index` names the entry being edited; without it the form adds one. */
type EditItemProps = PropsWithChildren<{ index?: number }>

const EditItemButton = (props: EditItemProps) => (
  <Dialog>
    <EditItemForm {...props} />
  </Dialog>
)

const EditItemForm = ({ index, children }: EditItemProps) => {
  const { setOpen } = useDialog()

  const { value, upsert } = useClashSystemSetting('web_ui_list')

  const defaultUrl = index === undefined ? '' : (value?.[index] ?? '')

  const labels = useUrlLabels()

  const form = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      url: defaultUrl,
    },
  })

  const urlValue = form.watch('url')

  const handleSubmit = useLockFn(
    form.handleSubmit(async (data) => {
      const list = value ?? []

      try {
        await upsert(
          index === undefined
            ? [...list, data.url]
            : list.with(index, data.url),
        )
        setOpen(false)
      } catch (error) {
        message(formatError(error), {
          kind: 'error',
          error,
        })
      }
    }),
  )

  return (
    <>
      <DialogTrigger asChild>{children}</DialogTrigger>

      <DialogContent
        dismissible={!form.formState.isSubmitting}
        onOpenAutoFocus={() => form.reset({ url: defaultUrl })}
        surfaceClassName="w-96 max-w-[calc(100vw-2rem)]"
      >
        <DialogHeader>
          <DialogTitle>
            {index === undefined
              ? m.settings_web_ui_add_button()
              : m.settings_web_ui_edit_title()}
          </DialogTitle>
        </DialogHeader>

        <DialogBody>
          <Controller
            control={form.control}
            name="url"
            render={({ field }) => {
              const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
                field.onChange(event.target.value)
              }

              return (
                <>
                  <Input
                    variant="outlined"
                    label={m.settings_web_ui_input_label()}
                    value={field.value ?? ''}
                    onChange={handleChange}
                  />

                  {form.formState.errors.url && (
                    <SettingsCardAnimatedItem
                      className="text-error"
                      role="alert"
                    >
                      {form.formState.errors.url.message}
                    </SettingsCardAnimatedItem>
                  )}
                </>
              )
            }}
          />

          <p className="flex flex-wrap items-center gap-1 text-sm select-text">
            <span>{m.settings_web_ui_replace_with_label()}</span>

            {Object.entries(labels).map(([key], index) => {
              return (
                <span
                  key={index}
                  className="bg-on-primary rounded-full px-2 py-0.5"
                >
                  %{key}
                </span>
              )
            })}
          </p>

          <AnimatePresence>
            {urlValue && <PreviewItem url={urlValue} />}
          </AnimatePresence>
        </DialogBody>

        <DialogFooter>
          <DialogClose disabled={form.formState.isSubmitting}>
            {m.common_cancel()}
          </DialogClose>

          <Button
            variant="flat"
            onClick={handleSubmit}
            loading={form.formState.isSubmitting}
            disabled={form.formState.isSubmitting}
          >
            {m.common_save()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </>
  )
}

const WebUIItem = ({ url, index }: { url: string; index: number }) => {
  const formattedUrl = useFormattedUrl(url)

  const handleOpen = useLockFn(() => openExternal(formattedUrl))

  const { value, upsert } = useClashSystemSetting('web_ui_list')

  const handleDelete = useLockFn(async () => {
    await upsert(value?.filter((item) => item !== url) || [])
  })

  return (
    <SettingsListItem data-slot="web-ui-item">
      <TextMarquee className="relative w-0 min-w-0 flex-1 text-base">
        {formattedUrl}
      </TextMarquee>

      <div
        className="flex shrink-0 items-center gap-1"
        data-slot="web-ui-item-actions"
      >
        <Button variant="flat" icon onClick={handleOpen}>
          <OpenInNewRounded className="size-5" />
        </Button>

        <EditItemButton index={index}>
          <Button icon>
            <EditSquareRounded className="size-5" />
          </Button>
        </EditItemButton>

        <Button icon onClick={handleDelete}>
          <DeleteRounded className="size-5" />
        </Button>
      </div>
    </SettingsListItem>
  )
}

export default function WebUI() {
  const { value } = useClashSystemSetting('web_ui_list')

  return (
    <SettingsList data-slot="web-ui-card">
      <SettingsListContent
        data-slot="web-ui-card-content"
        empty={!value?.length}
        emptyMessage={m.settings_web_ui_empty_item()}
      >
        {value?.map((item, index) => (
          <WebUIItem key={index} index={index} url={item} />
        ))}
      </SettingsListContent>

      <SettingsListActions>
        <EditItemButton>
          <Button
            className="flex items-center justify-center gap-1 px-4"
            variant="raised"
          >
            <AddIcon className="size-6" />
            <span>{m.settings_web_ui_add_button()}</span>
          </Button>
        </EditItemButton>
      </SettingsListActions>
    </SettingsList>
  )
}
