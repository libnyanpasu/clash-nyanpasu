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
import SettingsRounded from '~icons/material-symbols/settings-rounded'
import ShareRounded from '~icons/material-symbols/share-rounded'
import TuneRounded from '~icons/material-symbols/tune-rounded'
import WarningRounded from '~icons/material-symbols/warning-rounded'
import { useState, type MouseEvent, type ReactNode } from 'react'
import {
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
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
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
  NumericInput,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedButton,
  SegmentedButtonItem,
  SharedTooltip,
  SharedTooltipTrigger,
  Sheet,
  SheetBody,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Slider,
  Snackbar,
  SnackbarAction,
  SnackbarClose,
  SnackbarDescription,
  SnackbarTitle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useAlertDialog,
  useDialog,
  useModal,
  useSnackbar,
  type AlertTone,
  type SheetSide,
} from '@nyanpasu/ui'
import { PageHeader, SpecimenCard } from '../../studio/stage'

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
            onClick={() => {
              setDraft(7890)
              setError(null)
            }}
          >
            Reset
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
          <DialogClose variant="stroked">Close</DialogClose>
          <DialogClose variant="flat">Acknowledge</DialogClose>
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
  const snackbar = useSnackbar()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [sheetSide, setSheetSide] = useState<SheetSide>('right')
  const [snackbarOpen, setSnackbarOpen] = useState(false)
  const [alertResult, setAlertResult] = useState(
    'No confirmation triggered yet',
  )
  const [lastSnackbarAction, setLastSnackbarAction] = useState<string | null>(
    null,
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
        title="Modals, Sheets, Drawers, Menus, Tooltips & Feedback"
        description="Persistent modal lifecycle with shared-layout origin morphing, side-sliding Sheets, AdaptiveDialog, Android 17 surface-container-high overlays, HoverCard previews, and M3 progress/snackbar feedback."
        badges={[
          'Dialog',
          'AlertDialog',
          'Alert',
          'FormDialog',
          'Sheet',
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
          'Snackbar',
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
  <DialogContent size="2xl" divider>
    <DialogHeader>
      <DialogTitle>Clash Nyanpasu Core Service</DialogTitle>
    </DialogHeader>
    <DialogBody>...</DialogBody>
    <DialogFooter>
      <DialogClose variant="stroked">Close</DialogClose>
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
    <div className="bg-surface-container-high w-96 rounded-extra-large p-6">
      <ModalTitle>Confirm Action</ModalTitle>
      <ModalClose variant="flat">Done</ModalClose>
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
                <div className="bg-surface-container-high text-on-surface rounded-extra-large flex w-[min(92vw,26rem)] flex-col gap-4 p-6 shadow-xl">
                  <div className="flex flex-col gap-1.5">
                    <ModalTitle className="text-lg font-semibold">
                      Shared-Origin Modal
                    </ModalTitle>
                    <ModalDescription className="text-on-surface-variant text-sm leading-5">
                      Notice how the dialog springs directly from either the
                      button or the persistent ModalAnchor around the dropdown
                      menu, over a 32% scrim veil.
                    </ModalDescription>
                  </div>

                  <div className="flex justify-end gap-2">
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
              <DrawerContent className="max-w-xl p-6">
                <DrawerHandle />
                <DrawerTitle className="mt-4 text-lg font-semibold">
                  Bottom Sheet Drawer
                </DrawerTitle>
                <p className="text-on-surface-variant mt-2 text-sm leading-5">
                  Rises smoothly on an M3E spatial spring with
                  surface-container-low ground and rounded-t-extra-large
                  geometry.
                </p>
                <div className="mt-6 flex justify-end">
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
        title="Sheet, AdaptiveDialog & HoverCard"
        description="Side-sliding M3E Sheet with rounded inner edges, viewport-responsive AdaptiveDialog (Dialog on medium+, bottom Drawer on compact), and floating HoverCard previews."
        slots={[
          'sheet-content',
          'adaptive-dialog-header',
          'hover-card-content',
        ]}
        controls={
          <SegmentedButton
            value={sheetSide}
            onValueChange={(next) => setSheetSide(next as SheetSide)}
          >
            <SegmentedButtonItem value="right">Right</SegmentedButtonItem>
            <SegmentedButtonItem value="left">Left</SegmentedButtonItem>
            <SegmentedButtonItem value="top">Top</SegmentedButtonItem>
            <SegmentedButtonItem value="bottom">Bottom</SegmentedButtonItem>
          </SegmentedButton>
        }
        code={`<Sheet>
  <SheetTrigger asChild>
    <Button variant="flat">Open Inspector Sheet</Button>
  </SheetTrigger>
  <SheetContent side="right" size="md">
    <SheetHeader>
      <SheetTitle>Connection Inspector</SheetTitle>
      <SheetDescription>Inspect route chain and latency.</SheetDescription>
    </SheetHeader>
    <SheetBody>...</SheetBody>
    <SheetFooter>
      <SheetClose variant="flat">Done</SheetClose>
    </SheetFooter>
  </SheetContent>
</Sheet>`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <Sheet>
            <SheetTrigger asChild>
              <Button variant="flat">Open {sheetSide} Sheet</Button>
            </SheetTrigger>
            <SheetContent side={sheetSide} size="md">
              <SheetHeader>
                <SheetTitle>Connection Inspector</SheetTitle>
                <SheetDescription>
                  Slides from the {sheetSide} edge using M3E expressive spatial
                  springs and surface-container-low elevation.
                </SheetDescription>
              </SheetHeader>
              <SheetBody>
                <div className="bg-surface-container rounded-large space-y-2 p-4 text-sm">
                  <div className="flex justify-between">
                    <span className="text-on-surface-variant">Rule</span>
                    <span className="font-mono font-medium">
                      DOMAIN-SUFFIX,google.com
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-on-surface-variant">Chain</span>
                    <span className="font-medium">Tokyo-01 → Direct</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-on-surface-variant">RTT</span>
                    <span className="font-mono tabular-nums">38 ms</span>
                  </div>
                </div>
              </SheetBody>
              <SheetFooter>
                <SheetClose variant="basic">Dismiss</SheetClose>
                <SheetClose variant="flat">Close Connection</SheetClose>
              </SheetFooter>
            </SheetContent>
          </Sheet>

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
        title="Progress Indicators, Tooltips & Snackbar"
        description="Use Loading / Indeterminate feedback for 200ms–5s waits and Determinate Progress for longer tasks. Tooltips and Snackbars use inverse-surface high-contrast ink."
        slots={['snackbar']}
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

            <Button
              variant="flat"
              className="gap-1.5"
              onClick={() => setSnackbarOpen(true)}
            >
              <NotificationsRounded className="size-4" />
              <span>Controlled Snackbar</span>
            </Button>

            <Button
              variant="stroked"
              className="gap-1.5"
              onClick={() =>
                snackbar.enqueue({
                  title: 'Profile Synchronized',
                  message: 'Updated 182 proxy nodes from remote subscription.',
                  actionLabel: 'Undo',
                  onAction: () => setLastSnackbarAction('Undid profile sync'),
                  closeLabel: 'Dismiss snackbar',
                })
              }
            >
              <NotificationsRounded className="size-4" />
              <span>Enqueue Snackbar</span>
            </Button>

            <Button
              variant="stroked"
              className="gap-1.5"
              onClick={() =>
                snackbar.enqueue({
                  message:
                    'Failed to reach Clash controller on 127.0.0.1:9090.',
                  actionLabel: 'Retry',
                  tone: 'error',
                  onAction: () => setLastSnackbarAction('Retried connection'),
                })
              }
            >
              <ErrorRounded className="size-4" />
              <span>Enqueue Error Tone</span>
            </Button>

            {lastSnackbarAction && (
              <span className="text-on-surface-variant text-xs">
                Last action: {lastSnackbarAction}
              </span>
            )}

            <Snackbar open={snackbarOpen} onOpenChange={setSnackbarOpen}>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <SnackbarTitle>Theme Applied</SnackbarTitle>
                <SnackbarDescription>
                  Profile synchronized with 2025 M3E theme tokens.
                </SnackbarDescription>
              </div>
              <SnackbarAction
                altText="Undo theme change"
                onClick={() => setLastSnackbarAction('Undid controlled toast')}
              >
                Undo
              </SnackbarAction>
              <SnackbarClose aria-label="Close snackbar" />
            </Snackbar>
          </div>
        </div>
      </SpecimenCard>
    </div>
  )
}
