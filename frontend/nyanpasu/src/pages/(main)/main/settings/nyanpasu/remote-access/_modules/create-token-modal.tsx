import ExpandMoreRounded from '~icons/material-symbols/expand-more-rounded'
import ShieldOutlineRounded from '~icons/material-symbols/shield-outline-rounded'
import { useState } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Checkbox } from '@nyanpasu/ui/checkbox'
import { CodeBlock, CodeBlockContent } from '@nyanpasu/ui/code-block'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@nyanpasu/ui/collapsible'
import { CopyButton } from '@nyanpasu/ui/copy-button'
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
import { Field, FieldControl, FieldLabel } from '@nyanpasu/ui/field'
import { Input } from '@nyanpasu/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import type { HeldPermissions } from '@/components/auth/capabilities'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { writeClipboardText } from '@/utils/clipboard'
import { formatDate } from '@/utils/date'
import { useMatchesPlatform } from '@nyanpasu/platform/react'
import { useRemoteAccessTokens } from '@nyanpasu/query'
import {
  ASSIGNABLE_ROLES,
  GRANTABLE_RESOURCES,
  ROLE_PERMISSIONS,
} from '@nyanpasu/rpc'
import type { CreatedRemoteAccessToken, Grant } from '@nyanpasu/rpc/types'
import GrantReach from './grant-reach'
import PermissionGrid from './permission-grid'
import { ROLE_LABELS } from './permission-labels'

const DAY_MS = 24 * 60 * 60 * 1000

const EXPIRIES = [
  { id: 'never', days: null },
  { id: '7_days', days: 7 },
  { id: '30_days', days: 30 },
  { id: '90_days', days: 90 },
] as const

type ExpiryId = (typeof EXPIRIES)[number]['id']

const DEFAULT_EXPIRY: ExpiryId = '30_days'

function expiresAt(id: ExpiryId, from: number) {
  const days = EXPIRIES.find((option) => option.id === id)?.days
  return days == null ? null : from + days * DAY_MS
}

function expiryLabel(id: ExpiryId) {
  switch (id) {
    case 'never':
      return m.settings_remote_access_token_expiry_never()
    case '7_days':
      return m.settings_remote_access_token_expiry_7_days()
    case '30_days':
      return m.settings_remote_access_token_expiry_30_days()
    case '90_days':
      return m.settings_remote_access_token_expiry_90_days()
  }
}

/** A role, or `custom` for a hand-picked permission map. */
type GrantChoice = (typeof ASSIGNABLE_ROLES)[number] | 'custom'

const GRANT_CHOICES: readonly GrantChoice[] = [...ASSIGNABLE_ROLES, 'custom']

/** The router's policy grants a token no more than these. */
const OPENWRT_GRANT_CHOICES: readonly GrantChoice[] = ['viewer', 'operator']

const DEFAULT_CHOICE: GrantChoice = 'viewer'

const grantChoiceLabel = (choice: GrantChoice) =>
  choice === 'custom'
    ? m.settings_remote_access_role_custom()
    : ROLE_LABELS[choice]()

/** What each choice is for; the grid below it shows exactly what it grants. */
const GRANT_DESCRIPTIONS = {
  viewer: m.settings_remote_access_role_viewer_description,
  operator: m.settings_remote_access_role_operator_description,
  admin: m.settings_remote_access_role_admin_description,
  custom: m.settings_remote_access_role_custom_description,
} satisfies Record<GrantChoice, () => string>

/** How much a role reaches, in one line, for the collapsed permission row. */
function permissionSummary(held: HeldPermissions) {
  const levels = GRANTABLE_RESOURCES.map((resource) => held[resource])
  const count = levels.filter(Boolean).length
  const writes = levels.filter((level) => level === 'write').length

  return writes === 0
    ? m.settings_remote_access_token_permissions_read({ count })
    : m.settings_remote_access_token_permissions_write({ count, writes })
}

/** The form, then the one-time token; closing is blocked until the token is confirmed saved. */
function CreateTokenDialog() {
  const { setOpen } = useDialog()
  const { create } = useRemoteAccessTokens()
  const choices = useMatchesPlatform('openwrt')
    ? OPENWRT_GRANT_CHOICES
    : GRANT_CHOICES

  const [name, setName] = useState('')
  const [choice, setChoice] = useState<GrantChoice>(DEFAULT_CHOICE)
  const [custom, setCustom] = useState<HeldPermissions>({})
  const [expiry, setExpiry] = useState<ExpiryId>(DEFAULT_EXPIRY)
  // The date the expiry choice is shown against, taken when the dialog opens.
  const [openedAt, setOpenedAt] = useState(() => Date.now())
  const [created, setCreated] = useState<CreatedRemoteAccessToken | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const trimmedName = name.trim()
  const saving = create.isPending
  const grant: Grant =
    choice === 'custom' ? { permissions: custom } : { role: choice }
  const held: HeldPermissions =
    choice === 'custom' ? custom : ROLE_PERMISSIONS[choice]
  const shownExpiry = expiresAt(expiry, openedAt)
  const canCreate =
    trimmedName !== '' && Object.keys(held).length > 0 && !saving
  const mustConfirm = created != null && !confirmed

  const reset = () => {
    setName('')
    setChoice(DEFAULT_CHOICE)
    setCustom({})
    setExpiry(DEFAULT_EXPIRY)
    setOpenedAt(Date.now())
    setCreated(null)
    setConfirmed(false)
    setError(null)
    create.reset()
  }

  const handleCreate = async () => {
    if (!canCreate) {
      return
    }

    setError(null)
    try {
      setCreated(
        await create.mutateAsync({
          name: trimmedName,
          grant,
          expires_at_ms: expiresAt(expiry, Date.now()),
        }),
      )
    } catch (failure) {
      setError(formatError(failure))
    }
  }

  return (
    <DialogContent
      dismissible={!saving && !mustConfirm}
      onOpenAutoFocus={reset}
      onExitComplete={reset}
      surfaceClassName="max-h-[calc(100dvh-4rem)] w-[min(28rem,calc(100vw-2rem))]"
      data-slot="remote-access-create-token-dialog"
    >
      {created ? (
        <>
          <DialogHeader>
            <DialogTitle>
              {m.settings_remote_access_token_created_title()}
            </DialogTitle>
          </DialogHeader>

          <DialogBody>
            <p className="text-sm">
              {m.settings_remote_access_token_created_warning()}
            </p>

            <CodeBlock className="select-text">
              <CodeBlockContent
                data-slot="remote-access-created-token"
                className="text-sm break-all"
              >
                {created.token}
              </CodeBlockContent>
            </CodeBlock>

            <div>
              <CopyButton
                variant="tonal"
                copyLabel={m.settings_remote_access_token_copy()}
                onCopy={async () => {
                  await writeClipboardText(created.token)
                }}
              >
                {m.settings_remote_access_token_copy()}
              </CopyButton>
            </div>

            <Field controlId="remote-access-token-confirm">
              <FieldControl>
                <Checkbox
                  id="remote-access-token-confirm"
                  checked={confirmed}
                  onCheckedChange={(checked) => setConfirmed(checked === true)}
                />

                <FieldLabel className="cursor-pointer leading-5 font-normal">
                  {m.settings_remote_access_token_confirm()}
                </FieldLabel>
              </FieldControl>
            </Field>
          </DialogBody>

          <DialogFooter>
            <Button
              variant="flat"
              disabled={!confirmed}
              onClick={() => setOpen(false)}
            >
              {m.settings_remote_access_token_done()}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          <DialogHeader>
            <DialogTitle>
              {m.settings_remote_access_token_create_title()}
            </DialogTitle>
          </DialogHeader>

          <DialogBody>
            <form
              className="flex flex-col gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                handleCreate()
              }}
            >
              <Input
                className="w-full"
                label={m.settings_remote_access_token_name()}
                aria-label={m.settings_remote_access_token_name()}
                value={name}
                autoFocus
                spellCheck={false}
                onChange={(event) => setName(event.target.value)}
              />

              <fieldset className="flex flex-col gap-3">
                <legend className="mb-2 text-sm font-medium">
                  {m.settings_remote_access_token_grant()}
                </legend>

                <Select
                  variant="outlined"
                  value={choice}
                  onValueChange={(next) => setChoice(next as GrantChoice)}
                >
                  <SelectTrigger
                    aria-label={m.settings_remote_access_token_grant()}
                  >
                    <SelectValue />
                  </SelectTrigger>

                  <SelectContent>
                    {choices.map((option) => (
                      <SelectItem key={option} value={option}>
                        {grantChoiceLabel(option)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <p
                  className="text-on-surface-variant text-sm"
                  data-slot="remote-access-token-grant-description"
                >
                  {GRANT_DESCRIPTIONS[choice]()}
                </p>
              </fieldset>

              <div
                className="flex flex-col gap-2"
                data-slot="remote-access-token-expiry"
              >
                <Select
                  variant="outlined"
                  value={expiry}
                  onValueChange={(next) => setExpiry(next as ExpiryId)}
                >
                  <SelectTrigger
                    aria-label={m.settings_remote_access_token_expiry()}
                  >
                    <SelectValue
                      placeholder={m.settings_remote_access_token_expiry()}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {EXPIRIES.map((option) => (
                      <SelectItem key={option.id} value={option.id}>
                        {expiryLabel(option.id)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {shownExpiry != null && (
                  <p className="text-on-surface-variant text-sm">
                    {m.settings_remote_access_token_expires_at({
                      date: formatDate(shownExpiry, 'yyyy-MM-dd'),
                    })}
                  </p>
                )}
              </div>

              {choice === 'custom' ? (
                <div
                  className="flex flex-col gap-3"
                  data-slot="remote-access-token-permissions"
                >
                  <PermissionGrid value={custom} onChange={setCustom} />

                  <GrantReach held={held} />
                </div>
              ) : (
                <Collapsible data-slot="remote-access-token-permissions">
                  <CollapsibleTrigger className="group bg-surface-container-highest min-h-14 justify-start gap-3 px-4 text-start">
                    <ShieldOutlineRounded
                      aria-hidden
                      className="text-on-surface-variant size-5 shrink-0"
                    />

                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-sm font-medium">
                        {m.settings_remote_access_token_permissions()}
                      </span>

                      <span className="text-on-surface-variant text-xs">
                        {permissionSummary(held)}
                      </span>
                    </span>

                    <ExpandMoreRounded
                      aria-hidden
                      className="size-5 shrink-0 transition-transform group-data-[state=open]:rotate-180 motion-reduce:transition-none"
                    />
                  </CollapsibleTrigger>

                  <CollapsibleContent className="flex flex-col gap-3 pt-3">
                    <PermissionGrid value={held} />

                    <GrantReach held={held} />
                  </CollapsibleContent>
                </Collapsible>
              )}

              {error && (
                <p role="alert" className="text-error text-sm">
                  {error}
                </p>
              )}
            </form>
          </DialogBody>

          <DialogFooter>
            <DialogClose disabled={saving}>{m.common_cancel()}</DialogClose>

            <Button
              variant="flat"
              loading={saving}
              disabled={!canCreate}
              onClick={handleCreate}
            >
              {m.settings_remote_access_token_create()}
            </Button>
          </DialogFooter>
        </>
      )}
    </DialogContent>
  )
}

export default function CreateTokenModal() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="flat" data-slot="remote-access-create-token">
          {m.settings_remote_access_token_create()}
        </Button>
      </DialogTrigger>

      <CreateTokenDialog />
    </Dialog>
  )
}
