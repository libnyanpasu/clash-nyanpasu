import AppsRounded from '~icons/material-symbols/apps'
import CheckCircleRounded from '~icons/material-symbols/check-circle-rounded'
import DeleteRounded from '~icons/material-symbols/delete-rounded'
import DescriptionRounded from '~icons/material-symbols/description-rounded'
import EditRounded from '~icons/material-symbols/edit-rounded'
import ErrorRounded from '~icons/material-symbols/error-rounded'
import HelpRounded from '~icons/material-symbols/help-rounded'
import InfoRounded from '~icons/material-symbols/info-rounded'
import LanguageRounded from '~icons/material-symbols/language-rounded'
import MoreVertRounded from '~icons/material-symbols/more-vert-rounded'
import NotificationsRounded from '~icons/material-symbols/notifications-rounded'
import PaletteRounded from '~icons/material-symbols/palette-rounded'
import RestartAltRounded from '~icons/material-symbols/restart-alt-rounded'
import SettingsRounded from '~icons/material-symbols/settings-rounded'
import ShareRounded from '~icons/material-symbols/share-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import WidgetsRounded from '~icons/material-symbols/widgets-outline-rounded'
import {
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type ReactNode,
} from 'react'
import {
  ActivityEntryButton,
  AdaptiveDialog,
  AdaptiveDialogBody,
  AdaptiveDialogClose,
  AdaptiveDialogContent,
  AdaptiveDialogDescription,
  AdaptiveDialogFooter,
  AdaptiveDialogHeader,
  AdaptiveDialogTitle,
  AdaptiveDialogTrigger,
  Alert,
  AlertAction,
  AlertContent,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  AlertTitle,
  Button,
  CircularProgress,
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerHandle,
  DrawerTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPillTrigger,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  FormDialogContent,
  FormDialogError,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  Input,
  ItemAction,
  ItemGroup,
  LinearProgress,
  LoadingIndicator,
  Modal,
  ModalAnchor,
  ModalClose,
  ModalContent,
  ModalDescription,
  ModalTitle,
  ModalTrigger,
  NoticeCard,
  NoticeStack,
  NumericInput,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ScrollArea,
  SharedTooltip,
  SharedTooltipTrigger,
  Slider,
  ToastPill,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useAlertDialog,
  useDialog,
  useFloatingBottomInset,
  useManualFloatingObstacle,
  useModal,
  useToast,
  type AlertTone,
} from '@nyanpasu/ui'
import { cn } from '@nyanpasu/utils'
import { PageHeader, SpecimenCard } from '../../studio/stage'

function LauncherContextMenuDemo({
  title,
  description,
  density,
}: {
  title: string
  description: string
  density?: ComponentProps<typeof ContextMenu>['density']
}) {
  const [showLabels, setShowLabels] = useState(true)

  return (
    <ContextMenu density={density}>
      <ContextMenuTrigger asChild>
        <div
          className={cn(
            'bg-surface-container-low border-outline-variant/40',
            'text-on-surface-variant rounded-extra-large border',
            'flex min-h-24 cursor-context-menu flex-col justify-center gap-1 p-4 select-none',
          )}
        >
          <span className="text-on-surface text-sm font-medium">{title}</span>
          <span className="text-xs">{description}</span>
        </div>
      </ContextMenuTrigger>

      <ContextMenuContent>
        <ContextMenuItem>
          <PaletteRounded />
          <span>Wallpaper & style</span>
        </ContextMenuItem>

        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <WidgetsRounded />
            <span>Widgets</span>
          </ContextMenuSubTrigger>

          <ContextMenuSubContent>
            <ContextMenuItem>
              <NotificationsRounded />
              <span>Notifications</span>
            </ContextMenuItem>

            <ContextMenuItem>
              <LanguageRounded />
              <span>Network</span>
            </ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>

        <ContextMenuItem disabled>
          <AppsRounded />
          <span>All apps</span>
        </ContextMenuItem>

        <ContextMenuItem>
          <SettingsRounded />
          <span>Home settings</span>
          <ContextMenuShortcut>Ctrl+,</ContextMenuShortcut>
        </ContextMenuItem>

        <ContextMenuSeparator />

        <ContextMenuCheckboxItem
          checked={showLabels}
          onCheckedChange={setShowLabels}
        >
          Show labels
        </ContextMenuCheckboxItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

function DeviceNameEditRow() {
  const { setOpen } = useDialog()
  const [deviceName, setDeviceName] = useState('WayDroid x86_64 Device')
  const [draft, setDraft] = useState(deviceName)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const handleSubmit = async () => {
    const trimmed = draft.trim()
    if (!trimmed) {
      setError('Device name cannot be empty.')
      return
    }

    setError(null)
    setSaving(true)
    await new Promise((resolve) => setTimeout(resolve, 450))
    setDeviceName(trimmed)
    setSaving(false)
    setOpen(false)
  }

  return (
    <>
      <DialogTrigger asChild>
        <ItemAction
          title="Device Name"
          description={deviceName}
          showChevron={false}
        />
      </DialogTrigger>

      <FormDialogContent
        title="Device Name"
        submitLabel="Confirm"
        cancelLabel="Cancel"
        submitting={saving}
        onOpen={() => {
          setDraft(deviceName)
          setError(null)
        }}
        onSubmit={handleSubmit}
      >
        <Input
          label="Device Name"
          aria-label="Device Name"
          aria-invalid={Boolean(error)}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value)
            if (error) setError(null)
          }}
          autoFocus
        />
        <FormDialogError message={error} />
      </FormDialogContent>
    </>
  )
}

function PortEditRow() {
  const { setOpen } = useDialog()
  const [port, setPort] = useState<number>(7890)
  const [draft, setDraft] = useState<number | null>(port)
  const [error, setError] = useState<string | null>(null)

  const handleSubmit = () => {
    if (draft == null || draft < 1024 || draft > 65535) {
      setError('Enter a valid port between 1024 and 65535.')
      return
    }

    setError(null)
    setPort(draft)
    setOpen(false)
  }

  return (
    <>
      <DialogTrigger asChild>
        <ItemAction title="Mixed Port" description={`Fixed · ${port}`} />
      </DialogTrigger>

      <FormDialogContent
        title="Mixed Port"
        description="Configure the local listening port for HTTP and SOCKS5 traffic."
        submitLabel="Apply"
        cancelLabel="Cancel"
        extraActions={
          <Button
            type="button"
            variant="basic"
            icon
            aria-label="Reset"
            title="Reset"
            onClick={() => {
              setDraft(7890)
              setError(null)
            }}
          >
            <RestartAltRounded className="size-5" aria-hidden />
          </Button>
        }
        onOpen={() => {
          setDraft(port)
          setError(null)
        }}
        onSubmit={handleSubmit}
      >
        <NumericInput
          variant="outlined"
          label="Port Number"
          aria-invalid={Boolean(error)}
          value={draft}
          min={1}
          max={65535}
          allowNegative={false}
          decimalScale={0}
          onChange={(next) => {
            setDraft(next)
            if (error) setError(null)
          }}
        />
        <FormDialogError message={error} />
      </FormDialogContent>
    </>
  )
}

function ServiceLicenseDialogRow() {
  return (
    <>
      <DialogTrigger asChild>
        <ItemAction
          title="Core Service & License Info"
          description="2xl dialog · header & footer dividers"
        />
      </DialogTrigger>

      <DialogContent size="2xl" divider>
        <DialogHeader>
          <DialogTitle>Clash Nyanpasu Core Service</DialogTitle>
          <DialogDescription>
            Large 2xl dialog with semantic header and footer dividers framing
            scrollable diagnostic or license content.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <div className="bg-surface-container rounded-large flex flex-col gap-2 p-4 text-xs leading-5">
            <div className="text-on-surface font-medium">
              Runtime Specification
            </div>
            <p className="text-on-surface-variant">
              When a dialog presents long license text, service diagnostics, or
              structured release notes, enable the <code>divider</code> prop on{' '}
              <code>DialogContent</code> together with <code>size="2xl"</code>{' '}
              so the header and trailing footer anchor cleanly while the body
              scrolls independently.
            </p>
          </div>
          <div className="text-on-surface-variant grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div className="bg-surface-container rounded-large p-3">
              <div className="text-on-surface font-medium">IPC Transport</div>
              <div className="mt-1 font-mono">unix:///run/nyanpasu.sock</div>
            </div>
            <div className="bg-surface-container rounded-large p-3">
              <div className="text-on-surface font-medium">Surface Width</div>
              <div className="mt-1 font-mono">min(92vw, 48rem)</div>
            </div>
          </div>
        </DialogBody>

        <DialogFooter>
          <DialogClose>Close</DialogClose>
          <DialogClose variant="flat">Acknowledge</DialogClose>
        </DialogFooter>
      </DialogContent>
    </>
  )
}

const SCROLL_DIALOG_RULES = Array.from(
  { length: 32 },
  (_, index) => `DOMAIN-SUFFIX,service-${index + 1}.example.com,Proxy`,
)

function ScrollableDialogRow() {
  return (
    <>
      <DialogTrigger asChild>
        <ItemAction
          title="Rule Preview"
          description="Scroll area body · fixed header & footer"
        />
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rule Preview</DialogTitle>
          <DialogDescription>
            Only the list scrolls; the title and actions stay in place.
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="p-0">
          <ScrollArea className="max-h-[50vh] min-h-0" fade="vertical">
            <ul className="flex flex-col gap-2 px-4 py-2">
              {SCROLL_DIALOG_RULES.map((rule) => (
                <li
                  key={rule}
                  className="bg-surface-container rounded-medium px-3 py-2 font-mono text-xs break-all"
                >
                  {rule}
                </li>
              ))}
            </ul>
          </ScrollArea>
        </DialogBody>

        <DialogFooter>
          <DialogClose variant="flat">Close</DialogClose>
        </DialogFooter>
      </DialogContent>
    </>
  )
}

function AsyncAlertDialogSpecimen({
  onResult,
}: {
  onResult: (message: string) => void
}) {
  const { setOpen } = useAlertDialog()
  const [pending, setPending] = useState(false)

  const handleConfirm = async (event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault()
    setPending(true)
    await new Promise((resolve) => setTimeout(resolve, 600))
    setPending(false)
    setOpen(false)
    onResult('Purged 148 cached rule providers (async)')
  }

  return (
    <>
      <AlertDialogTrigger asChild>
        <Button variant="stroked">Async Loading Confirm</Button>
      </AlertDialogTrigger>

      <AlertDialogContent tone="destructive" dismissible={!pending}>
        <AlertDialogHeader>
          <AlertDialogTitle>Purge Cached Rule Providers?</AlertDialogTitle>
          <AlertDialogDescription>
            This clears all downloaded GeoIP and ruleset caches from disk.
            Escape dismissal and cancel are locked while the cleanup runs.
          </AlertDialogDescription>
        </AlertDialogHeader>

        <AlertDialogFooter>
          <AlertDialogCancel
            disabled={pending}
            onClick={() => onResult('Cancelled async cache purge')}
          >
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            loading={pending}
            disabled={pending}
            onClick={handleConfirm}
          >
            Purge Cache
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </>
  )
}

const ALERT_SPECIMENS: readonly {
  tone: AlertTone
  title: string
  description: string
  icon: ReactNode
}[] = [
  {
    tone: 'neutral',
    title: 'System Proxy Ready',
    description:
      'Traffic is currently routed through the active local mixed port.',
    icon: <InfoRounded />,
  },
  {
    tone: 'info',
    title: 'Core Update Available',
    description:
      'Mihomo v1.19.2 is staged and ready to activate on next reload.',
    icon: <InfoRounded />,
  },
  {
    tone: 'warning',
    title: 'DNS Fallback Active',
    description:
      'Primary DoH upstream timed out; queries are using fallback servers.',
    icon: <WarningRounded />,
  },
  {
    tone: 'error',
    title: 'Core Service Unreachable',
    description:
      'Unable to connect to the privileged service socket. Check permissions.',
    icon: <ErrorRounded />,
  },
  {
    tone: 'success',
    title: 'Profile Validated',
    description: 'All 42 proxy groups and rule providers passed schema checks.',
    icon: <CheckCircleRounded />,
  },
]

function AnchorMenuTrigger() {
  const { setOpen } = useModal()

  return (
    <ModalAnchor>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="stroked" className="gap-1.5">
            <MoreVertRounded className="size-4" />
            <span>Open via Menu (ModalAnchor)</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => setOpen(true)}>
            <EditRounded />
            <span>Open anchored modal</span>
          </DropdownMenuItem>
          <DropdownMenuItem>
            <ShareRounded />
            <span>Copy link</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ModalAnchor>
  )
}

export function OverlaysFeedbackPage() {
  const toast = useToast()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [alertResult, setAlertResult] = useState(
    'No confirmation triggered yet',
  )
  const [progress, setProgress] = useState(62)
  const [sysProxy, setSysProxy] = useState(true)
  const [tunMode, setTunMode] = useState(false)
  const [proxyMode, setProxyMode] = useState('rule')
  const [themeChoice, setThemeChoice] = useState('system')

  return (
    <div className="flex flex-col gap-6" data-slot="gallery-overlays-page">
      <PageHeader
        eyebrow="Components · Overlays & Feedback"
        title="Modals, Drawers, Menus, Tooltips & Feedback"
        description="Persistent modal lifecycle with shared-layout origin morphing, AdaptiveDialog, Android 17 surface-container-high overlays, HoverCard previews, M3 progress indicators, and unified Toast pill feedback."
        badges={[
          'Dialog',
          'AlertDialog',
          'Alert',
          'FormDialog',
          'AdaptiveDialog',
          'Modal',
          'Drawer',
          'Popover',
          'HoverCard',
          'DropdownMenu',
          'ContextMenu',
          'Tooltip',
          'SharedTooltip',
          'LoadingIndicator',
          'Progress',
          'Toast',
        ]}
      />

      <SpecimenCard
        title="Dialog & FormDialog (Android 17 Edit-in-Dialog Pattern)"
        description="Built on Modal to preserve shared-layout origin morphing, focus return, and persistent mounting. Uses surface-container-high, 28px corners, trailing Cancel/Confirm actions, optional header/footer dividers, 2xl sizing, and built-in async submission lock."
        defaultSurface="canvas"
        slots={[
          'dialog-surface',
          'dialog-header',
          'dialog-footer',
          'form-dialog-form',
          'form-dialog-error',
        ]}
        code={`<Dialog>
  <DialogTrigger asChild>
    <ItemAction title="Core Service & License Info" />
  </DialogTrigger>
  <DialogContent size="2xl">
    <DialogHeader>
      <DialogTitle>Clash Nyanpasu Core Service</DialogTitle>
    </DialogHeader>
    <DialogBody className="p-0">
      <ScrollArea className="max-h-[50vh] min-h-0" fade="vertical">
        <div className="px-4 py-2">...</div>
      </ScrollArea>
    </DialogBody>
    <DialogFooter>
      <DialogClose>Close</DialogClose>
    </DialogFooter>
  </DialogContent>
</Dialog>`}
      >
        <div className="mx-auto max-w-2xl">
          <ItemGroup>
            <Dialog>
              <DeviceNameEditRow />
            </Dialog>
            <Dialog>
              <PortEditRow />
            </Dialog>
            <Dialog>
              <ServiceLicenseDialogRow />
            </Dialog>
            <Dialog>
              <ScrollableDialogRow />
            </Dialog>
          </ItemGroup>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="AlertDialog (Default, Destructive & Async Confirmation)"
        description="Interruptive confirmation dialog built on Radix AlertDialog with M3E spring physics, reduced-motion instant fallback, focus-safe Cancel default, destructive error tone propagation, and async loading lock."
        slots={[
          'alert-dialog-overlay',
          'alert-dialog-content',
          'alert-dialog-header',
          'alert-dialog-footer',
          'alert-dialog-action',
          'alert-dialog-cancel',
        ]}
        controls={
          <div className="text-on-surface-variant text-xs">
            Last confirmation:{' '}
            <strong className="text-on-surface font-medium">
              {alertResult}
            </strong>
          </div>
        }
        code={`<AlertDialog>
  <AlertDialogTrigger asChild>
    <Button variant="stroked">Delete Profile</Button>
  </AlertDialogTrigger>
  <AlertDialogContent tone="destructive">
    <AlertDialogHeader>
      <AlertDialogTitle>Delete Profile?</AlertDialogTitle>
      <AlertDialogDescription>
        This action permanently removes the profile configuration.
      </AlertDialogDescription>
    </AlertDialogHeader>
    <AlertDialogFooter>
      <AlertDialogCancel>Cancel</AlertDialogCancel>
      <AlertDialogAction>Delete</AlertDialogAction>
    </AlertDialogFooter>
  </AlertDialogContent>
</AlertDialog>`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="flat">Default Confirm</Button>
            </AlertDialogTrigger>
            <AlertDialogContent size="sm">
              <AlertDialogHeader>
                <AlertDialogTitle>Reload Core Config?</AlertDialogTitle>
                <AlertDialogDescription>
                  Active proxy connections may briefly reset while the updated
                  ruleset is loaded.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel
                  onClick={() => setAlertResult('Cancelled core reload')}
                >
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => setAlertResult('Confirmed core reload')}
                >
                  Reload
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="stroked">Destructive Confirm</Button>
            </AlertDialogTrigger>
            <AlertDialogContent tone="destructive">
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Delete Profile “Tokyo IEPL”?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  This permanently deletes the local YAML file and any custom
                  merge chains attached to it.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel
                  onClick={() => setAlertResult('Cancelled profile deletion')}
                >
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => setAlertResult('Deleted profile “Tokyo IEPL”')}
                >
                  Delete
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          <AlertDialog>
            <AsyncAlertDialogSpecimen onResult={setAlertResult} />
          </AlertDialog>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="Alert (Tonal & Outline Banners)"
        description="Inline status and error callouts using semantic M3E container pairs. Defaults to role='alert' for error tone and role='status' otherwise."
        slots={[
          'alert',
          'alert-icon',
          'alert-content',
          'alert-title',
          'alert-description',
          'alert-action',
        ]}
        code={`<Alert tone="warning" variant="tonal" icon={<WarningRounded />}>
  <AlertContent>
    <AlertTitle>DNS Fallback Active</AlertTitle>
    <AlertDescription>Primary DoH upstream timed out.</AlertDescription>
  </AlertContent>
  <AlertAction>
    <Button variant="basic">Inspect</Button>
  </AlertAction>
</Alert>`}
      >
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <div className="text-on-surface-variant text-xs font-medium">
              Tonal Variant
            </div>
            {ALERT_SPECIMENS.map((item) => (
              <Alert
                key={`tonal-${item.tone}`}
                tone={item.tone}
                variant="tonal"
                icon={item.icon}
              >
                <AlertContent>
                  <AlertTitle>{item.title}</AlertTitle>
                  <AlertDescription>{item.description}</AlertDescription>
                </AlertContent>
                {item.tone === 'error' && (
                  <AlertAction>
                    <Button
                      variant="basic"
                      className="h-8 min-w-0 px-3 text-xs text-current hover:bg-current/10"
                    >
                      Retry
                    </Button>
                  </AlertAction>
                )}
              </Alert>
            ))}
          </div>

          <div className="flex flex-col gap-3">
            <div className="text-on-surface-variant text-xs font-medium">
              Outline Variant
            </div>
            {ALERT_SPECIMENS.map((item) => (
              <Alert
                key={`outline-${item.tone}`}
                tone={item.tone}
                variant="outline"
                icon={item.icon}
              >
                <AlertContent>
                  <AlertTitle>{item.title}</AlertTitle>
                  <AlertDescription>{item.description}</AlertDescription>
                </AlertContent>
                {item.tone === 'warning' && (
                  <AlertAction>
                    <Button
                      variant="stroked"
                      className="h-8 min-w-0 px-3 text-xs"
                    >
                      Check
                    </Button>
                  </AlertAction>
                )}
              </Alert>
            ))}
          </div>
        </div>
      </SpecimenCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpecimenCard
          title="Modal (Persistent Trigger & ModalAnchor)"
          description="Keep Modal, ModalTrigger, and ModalContent mounted across open/close for shared-layout spring transitions and focus restoration."
          slots={['modal-overlay', 'modal-trigger-placeholder']}
          code={`<Modal>
  <ModalTrigger asChild>
    <Button variant="flat">Open Dialog</Button>
  </ModalTrigger>
  <ModalContent>
    <div className="bg-surface-container-high w-96 rounded-extra-large">
      <ModalTitle className="p-4 pb-2">Confirm Action</ModalTitle>
      <div className="flex justify-end p-2">
        <ModalClose variant="flat">Done</ModalClose>
      </div>
    </div>
  </ModalContent>
</Modal>`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <Modal>
              <ModalTrigger asChild>
                <Button variant="flat">Open Modal</Button>
              </ModalTrigger>
              <AnchorMenuTrigger />
              <ModalContent>
                <div className="bg-surface-container-high text-on-surface rounded-extra-large flex w-[min(92vw,26rem)] flex-col shadow-xl">
                  <div className="flex flex-col gap-1.5 p-4 pb-2">
                    <ModalTitle className="text-lg font-semibold">
                      Shared-Origin Modal
                    </ModalTitle>
                    <ModalDescription className="text-on-surface-variant text-sm leading-5">
                      Notice how the dialog springs directly from either the
                      button or the persistent ModalAnchor around the dropdown
                      menu, over a 32% scrim veil.
                    </ModalDescription>
                  </div>

                  <div className="flex justify-end gap-2 p-2">
                    <ModalClose variant="basic">Cancel</ModalClose>
                    <ModalClose variant="flat">Confirm</ModalClose>
                  </div>
                </div>
              </ModalContent>
            </Modal>

            <Button variant="stroked" onClick={() => setDrawerOpen(true)}>
              Open Bottom Drawer
            </Button>

            <Drawer open={drawerOpen} onOpenChange={setDrawerOpen}>
              <DrawerContent className="max-w-xl">
                <DrawerHandle />
                <DrawerTitle className="p-4 pb-2 text-lg font-semibold">
                  Bottom Sheet Drawer
                </DrawerTitle>
                <p className="text-on-surface-variant px-4 py-2 text-sm leading-5">
                  Rises smoothly on an M3E spatial spring with
                  surface-container-low ground and rounded-t-extra-large
                  geometry.
                </p>
                <div className="flex justify-end p-2">
                  <DrawerClose asChild>
                    <Button variant="flat">Close Drawer</Button>
                  </DrawerClose>
                </div>
              </DrawerContent>
            </Drawer>
          </div>
        </SpecimenCard>

        <SpecimenCard
          title="Popover, DropdownMenu & ContextMenu"
          description="Menus align items strictly to the start (icon + label) on surface-container-high."
          slots={['menu-surface']}
        >
          <div className="flex flex-wrap items-center gap-3">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="raised">Open Popover</Button>
              </PopoverTrigger>
              <PopoverContent className="w-72 p-4">
                <div className="text-on-surface text-sm font-semibold">
                  Elevated Popover
                </div>
                <p className="text-on-surface-variant mt-1 text-xs leading-5">
                  Uses surface-container-high with an outline-variant/40 frame.
                </p>
              </PopoverContent>
            </Popover>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="stroked">Dropdown Menu</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuLabel>Profile Actions</DropdownMenuLabel>
                <DropdownMenuItem>
                  <EditRounded />
                  <span>Edit configuration</span>
                </DropdownMenuItem>
                <DropdownMenuItem>
                  <ShareRounded />
                  <span>Export YAML</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem className="text-error">
                  <DeleteRounded />
                  <span>Delete profile</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div className="bg-surface-container-highest text-on-surface-variant rounded-large cursor-context-menu px-4 py-2.5 text-xs font-medium select-none">
                  Right-click for ContextMenu
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem>
                  <EditRounded />
                  <span>Inspect node</span>
                  <ContextMenuShortcut>⌘I</ContextMenuShortcut>
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem className="text-error">
                  <DeleteRounded />
                  <span>Close connection</span>
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          </div>
        </SpecimenCard>
      </div>

      <SpecimenCard
        title="ContextMenu (AOSP launcher standard)"
        description="The one context menu style: an opaque surface-container-high panel whose rows span its full width, icon first and then the label. Density follows the pointer that opens it. A mouse gets 36px rows in a 20px-corner panel; touch and pen get 52px rows in a 28px-corner panel."
        slots={[
          'context-menu-content',
          'context-menu-item',
          'context-menu-sub-content',
        ]}
        code={`<ContextMenu>
  <ContextMenuTrigger asChild>...</ContextMenuTrigger>
  <ContextMenuContent>
    <ContextMenuItem>
      <PaletteRounded />
      <span>Wallpaper & style</span>
    </ContextMenuItem>
  </ContextMenuContent>
</ContextMenu>`}
      >
        <div className="grid gap-4 md:grid-cols-3">
          <LauncherContextMenuDemo
            title="Automatic"
            description="Right-click for compact, long-press for comfortable."
          />

          <LauncherContextMenuDemo
            density="compact"
            title="Compact"
            description="What a mouse opens."
          />

          <LauncherContextMenuDemo
            density="comfortable"
            title="Comfortable"
            description="What touch and pen open."
          />
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="Touch ContextMenu & Native Text Selection"
        description="On non-selectable chrome, mouse right-click, touch/pen long-press, keyboard Shift+F10, and macOS Ctrl+click open the ContextMenu. On selectable text and text inputs, touch long-press yields to native selection handles and callout (-webkit-touch-callout: default) using semantic primary-container highlights."
        slots={['context-menu-trigger', 'context-menu-content']}
        code={`<ContextMenu open={open} onOpenChange={handleOpenChange}>
  <ContextMenuTrigger
    asChild
    onPointerDownCapture={handlePointerDownCapture}
    onPointerUpCapture={handlePointerReleaseCapture}
    onPointerCancelCapture={handlePointerReleaseCapture}
    onContextMenuCapture={handleContextMenuCapture}
  >
    {children}
  </ContextMenuTrigger>
  <ContextMenuContent>...</ContextMenuContent>
</ContextMenu>`}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <div className="text-on-surface text-xs font-semibold">
              UI Chrome (`select-none`)
            </div>
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <div
                  className={cn(
                    'bg-surface-container-low border-outline-variant/40',
                    'text-on-surface-variant rounded-extra-large border',
                    'flex min-h-24 cursor-context-menu flex-col justify-center gap-1 p-4 select-none',
                  )}
                >
                  <span className="text-on-surface text-sm font-medium">
                    Dashboard widget tile
                  </span>
                  <span className="text-xs">
                    Right-click or long-press to open the menu.
                  </span>
                </div>
              </ContextMenuTrigger>
              <ContextMenuContent>
                <ContextMenuItem>
                  <EditRounded />
                  <span>Edit widgets</span>
                </ContextMenuItem>
                <ContextMenuItem>
                  <ShareRounded />
                  <span>Add widget</span>
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          </div>

          <div className="flex flex-col gap-2">
            <div className="text-on-surface text-xs font-semibold">
              Selectable Text & Inputs (`select-text`)
            </div>
            <div
              className={cn(
                'bg-surface-container-low border-outline-variant/40',
                'rounded-extra-large border p-4',
                'flex flex-col gap-3',
              )}
            >
              <p
                className={cn(
                  'text-on-surface text-xs leading-5 select-text',
                  'selection:bg-primary-container selection:text-on-primary-container',
                  '[-webkit-touch-callout:default]',
                )}
              >
                Long-press this log text on touch to drag native selection
                handles without a modal menu interrupting it. Sample:{' '}
                <mark className="bg-primary-container text-on-primary-container rounded-extra-small px-1">
                  proxy=jp-01 latency=42ms
                </mark>
              </p>

              <Input
                defaultValue="https://example.com/subscription"
                aria-label="Editable URL sample"
              />

              <div className="text-on-surface-variant flex flex-wrap items-center gap-2 text-[11px]">
                <span className="bg-primary-container/55 rounded-extra-small px-1.5 py-0.5 font-mono">
                  bg-primary-container/55
                </span>
                <span>Open-menu selection overlay token (no raw blue RGB)</span>
              </div>
            </div>
          </div>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="AdaptiveDialog & HoverCard"
        description="Viewport-responsive AdaptiveDialog (Dialog on medium+, bottom Drawer on compact), and floating HoverCard previews."
        slots={['adaptive-dialog-header', 'hover-card-content']}
        code={`<AdaptiveDialog>
  <AdaptiveDialogTrigger asChild>
    <Button variant="stroked">Open AdaptiveDialog</Button>
  </AdaptiveDialogTrigger>
  <AdaptiveDialogContent size="md">
    <AdaptiveDialogHeader>
      <AdaptiveDialogTitle>Adaptive Overlay</AdaptiveDialogTitle>
      <AdaptiveDialogDescription>Dialog on desktop, Drawer on compact.</AdaptiveDialogDescription>
    </AdaptiveDialogHeader>
    <AdaptiveDialogBody>...</AdaptiveDialogBody>
    <AdaptiveDialogFooter>
      <AdaptiveDialogClose variant="flat">Apply</AdaptiveDialogClose>
    </AdaptiveDialogFooter>
  </AdaptiveDialogContent>
</AdaptiveDialog>`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <AdaptiveDialog>
            <AdaptiveDialogTrigger asChild>
              <Button variant="stroked">Open AdaptiveDialog</Button>
            </AdaptiveDialogTrigger>
            <AdaptiveDialogContent size="md">
              <AdaptiveDialogHeader>
                <AdaptiveDialogTitle>Adaptive Overlay</AdaptiveDialogTitle>
                <AdaptiveDialogDescription>
                  Renders as a centered Dialog on medium+ viewports and
                  automatically adapts to a swipeable bottom Drawer on compact
                  screens.
                </AdaptiveDialogDescription>
              </AdaptiveDialogHeader>
              <AdaptiveDialogBody>
                <p className="text-on-surface-variant text-sm leading-5">
                  Resize the window below 900px to see the same compound API
                  switch seamlessly into a touch-friendly bottom sheet with a
                  drag handle.
                </p>
              </AdaptiveDialogBody>
              <AdaptiveDialogFooter>
                <AdaptiveDialogClose variant="basic">
                  Cancel
                </AdaptiveDialogClose>
                <AdaptiveDialogClose variant="flat">Apply</AdaptiveDialogClose>
              </AdaptiveDialogFooter>
            </AdaptiveDialogContent>
          </AdaptiveDialog>

          <HoverCard>
            <HoverCardTrigger asChild>
              <Button variant="raised">Hover Card (Solid)</Button>
            </HoverCardTrigger>
            <HoverCardContent surface="solid">
              <div className="flex flex-col gap-1">
                <span className="text-on-surface text-sm font-semibold">
                  Mihomo Core v1.19
                </span>
                <span className="text-on-surface-variant text-xs leading-5">
                  Rule-based tunnel engine supporting TUN, Fake-IP, and Sniffer
                  pipelines.
                </span>
              </div>
            </HoverCardContent>
          </HoverCard>

          <HoverCard>
            <HoverCardTrigger asChild>
              <Button variant="basic">Hover Card (Glass)</Button>
            </HoverCardTrigger>
            <HoverCardContent surface="glass">
              <div className="flex flex-col gap-1">
                <span className="text-on-surface text-sm font-semibold">
                  Android 17 Frosted Preview
                </span>
                <span className="text-on-surface-variant text-xs leading-5">
                  Dynamic-tinted translucency with automatic solid fallback
                  under reduced transparency.
                </span>
              </div>
            </HoverCardContent>
          </HoverCard>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="DropdownMenu (Launcher Variant & A17 Pill Trigger)"
        description="Grouped asymmetric pill rows (28px outer, 8px inner corners) with spring-rotated chevron trigger, nested launcher submenus, checkboxes, and radio groups."
        slots={[
          'dropdown-menu-pill-trigger',
          'dropdown-menu-content',
          'dropdown-menu-group',
          'dropdown-menu-item',
        ]}
        code={`<DropdownMenu variant="launcher" align="start">
  <DropdownMenuPillTrigger>
    <SettingsRounded className="size-5" />
    <span>Settings</span>
  </DropdownMenuPillTrigger>
  <DropdownMenuContent sideOffset={6}>
    <DropdownMenuGroup>
      <DropdownMenuItem>
        <DescriptionRounded className="size-5" />
        <span>Import Profile</span>
      </DropdownMenuItem>
    </DropdownMenuGroup>
    <DropdownMenuGroup>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <TuneRounded className="size-5" />
          <span>Proxy Settings</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          <DropdownMenuGroup>
            <DropdownMenuCheckboxItem checked>System Proxy</DropdownMenuCheckboxItem>
          </DropdownMenuGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </DropdownMenuGroup>
  </DropdownMenuContent>
</DropdownMenu>`}
      >
        <div className="flex flex-wrap items-center gap-4">
          <DropdownMenu variant="launcher" align="start">
            <DropdownMenuPillTrigger>
              <SettingsRounded className="size-5 shrink-0" />
              <span>Trebuchet</span>
            </DropdownMenuPillTrigger>
            <DropdownMenuContent sideOffset={6}>
              <DropdownMenuLabel>Workspace</DropdownMenuLabel>
              <DropdownMenuGroup>
                <DropdownMenuItem>
                  <DescriptionRounded className="size-5 shrink-0" />
                  <span>Import Local Profile</span>
                </DropdownMenuItem>
                <DropdownMenuItem>
                  <CheckCircleRounded className="size-5 shrink-0" />
                  <span>Check Connectivity</span>
                </DropdownMenuItem>
              </DropdownMenuGroup>

              <DropdownMenuGroup>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <PaletteRounded className="size-5 shrink-0" />
                    <span>Theme Mode</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={themeChoice}
                      onValueChange={setThemeChoice}
                    >
                      <DropdownMenuRadioItem value="light">
                        Light
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="dark">
                        Dark
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="system">
                        System
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>

                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <TuneRounded className="size-5 shrink-0" />
                    <span>Proxy Settings</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuGroup>
                      <DropdownMenuCheckboxItem
                        checked={sysProxy}
                        onCheckedChange={setSysProxy}
                      >
                        System Proxy
                      </DropdownMenuCheckboxItem>
                      <DropdownMenuCheckboxItem
                        checked={tunMode}
                        onCheckedChange={setTunMode}
                      >
                        TUN Mode
                      </DropdownMenuCheckboxItem>
                    </DropdownMenuGroup>

                    <DropdownMenuRadioGroup
                      value={proxyMode}
                      onValueChange={setProxyMode}
                    >
                      <DropdownMenuRadioItem value="rule">
                        Rule Mode
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="global">
                        Global Mode
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="direct">
                        Direct Mode
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>

                <DropdownMenuItem>
                  <LanguageRounded className="size-5 shrink-0" />
                  <span>Language</span>
                </DropdownMenuItem>
              </DropdownMenuGroup>

              <DropdownMenuGroup>
                <DropdownMenuItem>
                  <HelpRounded className="size-5 shrink-0" />
                  <span>Documentation</span>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <DropdownMenu variant="launcher" align="start">
            <DropdownMenuTrigger asChild>
              <Button variant="stroked">Launcher from Button</Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent sideOffset={6}>
              <DropdownMenuGroup>
                <DropdownMenuItem>
                  <EditRounded className="size-5 shrink-0" />
                  <span>Edit configuration</span>
                </DropdownMenuItem>
                <DropdownMenuItem>
                  <ShareRounded className="size-5 shrink-0" />
                  <span>Export YAML</span>
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuGroup>
                <DropdownMenuItem className="text-error">
                  <DeleteRounded className="size-5 shrink-0" />
                  <span>Delete profile</span>
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </SpecimenCard>

      <SpecimenCard
        title="Progress Indicators & Tooltips"
        description="Use Loading / Indeterminate feedback for 200ms–5s waits and Determinate Progress for longer tasks. Tooltips use inverse-surface high-contrast ink."
        slots={['tooltip-content']}
        controls={
          <div className="flex w-full max-w-sm flex-col gap-1">
            <div className="flex justify-between text-xs">
              <span className="text-on-surface-variant font-medium">
                Determinate Progress
              </span>
              <span className="font-mono tabular-nums">{progress}%</span>
            </div>
            <Slider
              aria-label="Determinate progress"
              min={0}
              max={100}
              value={progress}
              onValueChange={setProgress}
            />
          </div>
        }
      >
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-5">
                <div className="flex flex-col items-center gap-2">
                  <LoadingIndicator />
                  <span className="text-on-surface-variant text-xs">
                    Loading (Default)
                  </span>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <LoadingIndicator variant="contained" />
                  <span className="text-on-surface-variant text-xs">
                    Loading (Contained)
                  </span>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <CircularProgress indeterminate />
                  <span className="text-on-surface-variant text-xs">
                    Circular Flat
                  </span>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <CircularProgress indeterminate variant="wavy" />
                  <span className="text-on-surface-variant text-xs">
                    Circular Wavy
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5">
                <div className="flex flex-col items-center gap-2">
                  <CircularProgress value={progress} />
                  <span className="text-on-surface-variant text-xs">
                    Flat ({progress}%)
                  </span>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <CircularProgress value={progress} thickness="thick" />
                  <span className="text-on-surface-variant text-xs">
                    Thick ({progress}%)
                  </span>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <CircularProgress value={progress} variant="wavy" />
                  <span className="text-on-surface-variant text-xs">
                    Wavy ({progress}%)
                  </span>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <CircularProgress
                    value={progress}
                    variant="wavy"
                    thickness="thick"
                  />
                  <span className="text-on-surface-variant text-xs">
                    Wavy Thick
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <span className="text-on-surface-variant text-[11px] font-medium">
                  Hero Storage Bar (flat · size=&quot;lg&quot;)
                </span>
                <LinearProgress size="lg" value={progress} />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-on-surface-variant text-[11px] font-medium">
                  List Progress Bar (flat · default size=&quot;sm&quot;)
                </span>
                <LinearProgress value={progress} />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-on-surface-variant text-[11px] font-medium">
                  Wavy Determinate (wavy · size=&quot;md&quot;)
                </span>
                <LinearProgress variant="wavy" size="md" value={progress} />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-on-surface-variant text-[11px] font-medium">
                  Wavy Indeterminate
                </span>
                <LinearProgress variant="wavy" size="md" indeterminate />
              </div>
              <div className="flex flex-col gap-1">
                <span className="text-on-surface-variant text-[11px] font-medium">
                  Flat Indeterminate
                </span>
                <LinearProgress indeterminate />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="stroked">Hover for Tooltip</Button>
              </TooltipTrigger>
              <TooltipContent>Inverse-surface transient tooltip</TooltipContent>
            </Tooltip>

            <SharedTooltip>
              <div className="flex items-center gap-2">
                <SharedTooltipTrigger content="Shared tooltip — item 1">
                  <Button variant="basic">Shared 1</Button>
                </SharedTooltipTrigger>
                <SharedTooltipTrigger content="Shared tooltip — item 2">
                  <Button variant="basic">Shared 2</Button>
                </SharedTooltipTrigger>
              </div>
            </SharedTooltip>

            <NoticeStack>
              <NoticeCard
                tone="warning"
                icon="!"
                title="Restarting the proxy core"
                body="Attempt 2"
                closeLabel="Dismiss"
                onClose={() => toast.show('Dismissed notice')}
              />
            </NoticeStack>
          </div>
        </div>
      </SpecimenCard>

      <ActivityEntryShowcase />

      <ToastShowcase />
    </div>
  )
}

type BellDemoMode = 'idle' | 'unread' | 'count' | 'indeterminate' | 'progress'

function ActivityEntryShowcase() {
  const [mode, setMode] = useState<BellDemoMode>('idle')
  const [progress, setProgress] = useState(62)

  const stateProps =
    mode === 'unread'
      ? { unread: true }
      : mode === 'count'
        ? { count: 3 }
        : mode === 'indeterminate'
          ? { running: true }
          : mode === 'progress'
            ? { running: true, value: progress, count: 2 }
            : {}

  const modes: { id: BellDemoMode; label: string }[] = [
    { id: 'idle', label: 'Idle Bell' },
    { id: 'unread', label: 'Unread (Ring)' },
    { id: 'count', label: 'Count (3)' },
    { id: 'indeterminate', label: 'Running (Unknown ETA)' },
    { id: 'progress', label: 'Running (%)' },
  ]

  return (
    <SpecimenCard
      title="Activity Entry SVG Choreography (ActivityEntryButton)"
      description="Replaces the outer CircularProgress ring with a pure Motion SVG state machine: calm outline bell when idle, pendulum-ringing bell with soundwave arcs when unread/counted, and an animated hourglass (continuous seamless 180° flip cycle for unknown-duration tasks, draining/filling sand for determinate tasks)."
      slots={['activity-entry-button']}
      defaultSurface="nested-well"
      controls={
        <div className="flex w-full flex-wrap items-center gap-2">
          {modes.map((item) => (
            <Button
              key={item.id}
              size="xs"
              variant={mode === item.id ? 'tonal' : 'basic'}
              onClick={() => setMode(item.id)}
            >
              {item.label}
            </Button>
          ))}
        </div>
      }
    >
      <div className="flex flex-wrap items-center gap-6">
        <div className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large flex items-center gap-4 px-5 py-4">
          <ActivityEntryButton
            label="Interactive activity entry"
            expanded={false}
            {...stateProps}
          />
          <div className="text-xs">
            <div className="text-on-surface font-semibold">
              {modes.find((item) => item.id === mode)?.label}
            </div>
            <div className="text-on-surface-variant">
              Switch states above to inspect the Motion SVG transition.
            </div>
          </div>
        </div>

        {mode === 'progress' && (
          <label className="flex min-w-48 flex-1 items-center gap-3 text-xs">
            <span className="text-on-surface-variant shrink-0 font-medium">
              Progress
            </span>
            <Slider
              min={0}
              max={100}
              value={progress}
              onValueChange={setProgress}
              className="flex-1"
            />
            <span className="text-on-surface w-9 text-right font-mono tabular-nums">
              {progress}%
            </span>
          </label>
        )}
      </div>
    </SpecimenCard>
  )
}

function ToastShowcase() {
  const toast = useToast()
  const { insetPx, obstacles } = useFloatingBottomInset('toast')
  const [lastResult, setLastResult] = useState<string>('Idle')
  const [simulateTallDock, setSimulateTallDock] = useState(false)
  const burstRef = useRef(0)

  useManualFloatingObstacle('demo-tall-dock', simulateTallDock ? 132 : 0, {
    active: simulateTallDock,
    tier: 'dock',
    gap: 12,
  })

  const handleSpamBurst = () => {
    burstRef.current += 1
    const round = burstRef.current
    const outcomes = [
      toast.show({ message: `Saved item #${round}.1`, duration: 'short' }),
      toast.show({ message: `Saved item #${round}.2`, duration: 'short' }),
      toast.show({ message: `Saved item #${round}.3`, duration: 'short' }),
      toast.show({ message: `Saved item #${round}.4`, duration: 'short' }),
      toast.show({ message: `Saved item #${round}.5`, duration: 'short' }),
    ]
    const dropped = outcomes.filter((item) => item.status === 'dropped').length
    const deduped = outcomes.filter((item) => item.status === 'deduped').length
    setLastResult(
      `Burst of 5 → queued serially (maxQueue=3), ${dropped} dropped, ${deduped} deduped`,
    )
  }

  return (
    <SpecimenCard
      title="Unified Toast (Android Pill · Action Alias · Auto-Elevation)"
      description="Single-slot, pill-shaped feedback host replacing the separate Snackbar surface. Passive confirmations, actionable Undo/Retry prompts (toast.snackbar alias), and error tones all share one morphing pill that automatically lifts above active bottom floating obstacles via FloatingInsetProvider."
      slots={['toast', 'toast-viewport', 'toast-action']}
      defaultSurface="nested-well"
      controls={
        <div className="flex w-full flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <span className="bg-surface-container-highest text-on-surface rounded-full px-2.5 py-0.5">
              active: {toast.active ? '1' : '0'}
            </span>
            <span className="bg-surface-container-highest text-on-surface rounded-full px-2.5 py-0.5">
              queued: {toast.queuedCount}/3
            </span>
            <span className="bg-surface-container-highest text-on-surface-variant rounded-full px-2.5 py-0.5">
              dropped: {toast.droppedCount}
            </span>
            <span className="bg-secondary-container text-on-secondary-container rounded-full px-2.5 py-0.5">
              bottom inset: {insetPx}px ({obstacles.length}{' '}
              {obstacles.length === 1 ? 'obstacle' : 'obstacles'})
            </span>
          </div>
          <span className="text-on-surface-variant">{lastResult}</span>
        </div>
      }
      code={`const toast = useToast()

// Passive Android pill (LENGTH_SHORT 2s / LENGTH_LONG 3.5s)
toast.show('Copied to clipboard')

// Duplicate key resets timer & nudges pill instead of stacking
toast.show({ key: 'copy', message: 'Copied to clipboard' })

// Actionable variant (replaces separate Snackbar styling & viewport)
toast.snackbar({
  message: 'Cleared 4 history items',
  actionLabel: 'Undo',
  onAction: restoreItems,
})`}
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="tonal"
            onClick={() => {
              const res = toast.show({
                key: 'copied',
                message: 'Copied to clipboard',
                duration: 'short',
              })
              setLastResult(`Short pill → ${res.status}`)
            }}
          >
            Short (2s · Dedupe)
          </Button>

          <Button
            size="sm"
            variant="tonal"
            onClick={() => {
              const res = toast.show({
                message: 'Paused live traffic stream',
                duration: 'long',
              })
              setLastResult(`Long pill → ${res.status}`)
            }}
          >
            Long (3.5s)
          </Button>

          <Button
            size="sm"
            variant="stroked"
            className="gap-1.5"
            onClick={() => {
              toast.snackbar({
                title: 'Synced',
                message: 'Updated 182 nodes',
                actionLabel: 'Undo',
                onAction: () => setLastResult('Clicked Undo inside Toast pill'),
              })
              setLastResult('Actionable toast (snackbar alias)')
            }}
          >
            <NotificationsRounded className="size-4" />
            <span>Action Toast (Undo)</span>
          </Button>

          <Button
            size="sm"
            variant="stroked"
            className="gap-1.5"
            onClick={() => {
              toast.snackbar({
                message: 'Controller unreachable on 127.0.0.1:9090',
                tone: 'error',
                actionLabel: 'Retry',
                onAction: () =>
                  setLastResult('Clicked Retry inside error Toast pill'),
              })
              setLastResult('Error tone toast')
            }}
          >
            <ErrorRounded className="size-4" />
            <span>Error Toast (Retry)</span>
          </Button>

          <Button size="sm" variant="stroked" onClick={handleSpamBurst}>
            Spam 5× (Test Cap)
          </Button>

          <Button
            size="sm"
            variant={simulateTallDock ? 'tonal' : 'basic'}
            onClick={() => setSimulateTallDock((prev) => !prev)}
          >
            {simulateTallDock
              ? 'Tall Dock Obstacle: ON (132px)'
              : 'Simulate Tall Dock (+132px)'}
          </Button>

          <Button
            size="sm"
            variant="basic"
            onClick={() => {
              toast.dismiss(true)
              setLastResult('Dismissed & cleared queue')
            }}
          >
            Dismiss All
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="text-on-surface-variant text-xs font-medium">
            Static anatomy:
          </span>
          <ToastPill message="Copied to clipboard" />
          <ToastPill
            title="Synced"
            message="182 nodes updated"
            actionLabel="Undo"
          />
          <ToastPill
            tone="error"
            message="Controller unreachable"
            actionLabel="Retry"
          />
        </div>

        <div className="border-outline-variant/40 bg-surface-container-lowest dark:bg-surface-container rounded-large overflow-hidden border text-xs">
          <div className="text-on-surface-variant border-outline-variant/30 grid grid-cols-[120px_1fr_1fr] border-b px-3 py-2 font-semibold">
            <span>Primitive</span>
            <span>When to use</span>
            <span>Avoid</span>
          </div>
          <div className="border-outline-variant/20 grid grid-cols-[120px_1fr_1fr] gap-2 border-b px-3 py-2">
            <span className="text-on-surface font-semibold">Toast (pill)</span>
            <span className="text-on-surface-variant">
              Rare passive confirmations (e.g. &ldquo;Copied&rdquo;). Single
              slot, auto-dismisses, auto-lifts above docks.
            </span>
            <span className="text-on-surface-variant">
              Frequent background poll spam or long diagnostic dumps.
            </span>
          </div>
          <div className="border-outline-variant/20 grid grid-cols-[120px_1fr_1fr] gap-2 border-b px-3 py-2">
            <span className="text-on-surface font-semibold">
              Toast (action)
            </span>
            <span className="text-on-surface-variant">
              Same pill surface via <code>toast.snackbar()</code> alias for{' '}
              <code>Undo</code> / <code>Retry</code>.
            </span>
            <span className="text-on-surface-variant">
              Separate rectangular Snackbar bars or duplicate viewports.
            </span>
          </div>
          <div className="grid grid-cols-[120px_1fr_1fr] gap-2 px-3 py-2">
            <span className="text-on-surface font-semibold">NoticeCard</span>
            <span className="text-on-surface-variant">
              Errors, updates, and persistent events routed into Activity
              Center.
            </span>
            <span className="text-on-surface-variant">
              Trivial micro-confirmations like copying text.
            </span>
          </div>
        </div>
      </div>
    </SpecimenCard>
  )
}
