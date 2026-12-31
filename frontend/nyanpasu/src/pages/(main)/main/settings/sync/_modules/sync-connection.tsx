import DatabaseRounded from '~icons/material-symbols/database-rounded'
import DnsRounded from '~icons/material-symbols/dns-rounded'
import FolderRounded from '~icons/material-symbols/folder-rounded'
import { useState, type ComponentType, type ReactNode } from 'react'
import { Alert } from '@nyanpasu/ui/alert'
import { Button } from '@nyanpasu/ui/button'
import { FieldError } from '@nyanpasu/ui/field'
import { Input, PasswordInput } from '@nyanpasu/ui/input'
import { ItemAction, ItemGroup } from '@nyanpasu/ui/item-group'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nyanpasu/ui/select'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { useLockFn } from '@nyanpasu/hooks'
import { useSync } from '@nyanpasu/query'
import type {
  ProviderKind,
  SyncConnectionReport,
  SyncNetwork,
  SyncSettings,
} from '@nyanpasu/rpc/types'
import {
  SettingsCard,
  SettingsCardContent,
} from '../../../_modules/settings-card'
import {
  SYNC_NETWORK_LABELS,
  SYNC_NETWORKS,
  SYNC_PROVIDER_LABELS,
} from './sync-labels'
import type {
  SyncFieldProblem,
  SyncProviderDraft,
  SyncProviderProblems,
} from './sync-provider-draft'

export const SYNC_PROVIDER_ICONS = {
  webdav: DnsRounded,
  s3: DatabaseRounded,
  fs: FolderRounded,
} satisfies Record<ProviderKind, ComponentType>

const PROVIDER_DESCRIPTIONS = {
  webdav: m.settings_sync_provider_webdav_description,
  s3: m.settings_sync_provider_s3_description,
  fs: m.settings_sync_provider_fs_description,
} satisfies Record<ProviderKind, () => string>

/** The storage kinds this build offers, as a single-choice list. */
export function SyncProviderChoice({
  draft,
  kinds,
}: {
  draft: SyncProviderDraft
  kinds: ProviderKind[]
}) {
  return (
    <ItemGroup role="radiogroup" data-slot="sync-provider-choice">
      {kinds.map((kind) => {
        const Icon = SYNC_PROVIDER_ICONS[kind]

        return (
          <ItemAction
            key={kind}
            role="radio"
            aria-checked={draft.kind === kind}
            leading={<Icon />}
            leadingVariant="tonal"
            title={SYNC_PROVIDER_LABELS[kind]()}
            description={PROVIDER_DESCRIPTIONS[kind]()}
            selected={draft.kind === kind}
            showChevron={false}
            onClick={() => draft.setKind(kind)}
          />
        )
      })}
    </ItemGroup>
  )
}

const IDENTIFIER_INPUT_PROPS = {
  autoCorrect: 'off',
  autoCapitalize: 'none',
  spellCheck: false,
}

const PROBLEM_MESSAGES = {
  required: m.settings_sync_field_required,
  address: m.settings_sync_field_address,
} satisfies Record<SyncFieldProblem, () => string>

/** A field with what is wrong with its value written under it. */
export function SyncField({
  problem,
  children,
}: {
  problem?: SyncFieldProblem
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1" data-slot="sync-field">
      {children}

      <FieldError
        className="px-1"
        message={problem && PROBLEM_MESSAGES[problem]()}
      />
    </div>
  )
}

/** The fields the chosen kind needs, its credentials and the network path. */
export function SyncConnectionFields({
  draft,
  problems = {},
}: {
  draft: SyncProviderDraft
  problems?: SyncProviderProblems
}) {
  return (
    <SettingsCard>
      <SettingsCardContent className="gap-4" data-slot="sync-connection-fields">
        {draft.kind !== 'fs' && (
          <SyncField problem={problems.endpoint}>
            <Input
              label={m.settings_sync_endpoint()}
              aria-label={m.settings_sync_endpoint()}
              aria-invalid={problems.endpoint !== undefined}
              {...IDENTIFIER_INPUT_PROPS}
              value={draft.endpoint}
              onChange={(event) => draft.setEndpoint(event.target.value)}
            />
          </SyncField>
        )}

        {draft.kind === 's3' && (
          <>
            <SyncField problem={problems.bucket}>
              <Input
                label={m.settings_sync_bucket()}
                aria-label={m.settings_sync_bucket()}
                aria-invalid={problems.bucket !== undefined}
                {...IDENTIFIER_INPUT_PROPS}
                value={draft.bucket}
                onChange={(event) => draft.setBucket(event.target.value)}
              />
            </SyncField>

            <SyncField problem={problems.region}>
              <Input
                label={m.settings_sync_region()}
                aria-label={m.settings_sync_region()}
                aria-invalid={problems.region !== undefined}
                {...IDENTIFIER_INPUT_PROPS}
                value={draft.region}
                onChange={(event) => draft.setRegion(event.target.value)}
              />
            </SyncField>

            <SyncField problem={problems.accessKeyId}>
              <Input
                label={m.settings_sync_access_key()}
                aria-label={m.settings_sync_access_key()}
                aria-invalid={problems.accessKeyId !== undefined}
                {...IDENTIFIER_INPUT_PROPS}
                value={draft.accessKeyId}
                onChange={(event) => draft.setAccessKeyId(event.target.value)}
              />
            </SyncField>

            <PasswordInput
              autoComplete="off"
              label={m.settings_sync_secret_key()}
              aria-label={m.settings_sync_secret_key()}
              value={draft.secretKey}
              onChange={(event) => draft.setSecretKey(event.target.value)}
            />
          </>
        )}

        <SyncField problem={problems.root}>
          <Input
            label={m.settings_sync_root()}
            aria-label={m.settings_sync_root()}
            aria-invalid={problems.root !== undefined}
            {...IDENTIFIER_INPUT_PROPS}
            value={draft.root}
            onChange={(event) => draft.setRoot(event.target.value)}
          />
        </SyncField>

        {draft.kind === 'webdav' && (
          <>
            <Input
              label={m.settings_sync_username()}
              aria-label={m.settings_sync_username()}
              {...IDENTIFIER_INPUT_PROPS}
              value={draft.username}
              onChange={(event) => draft.setUsername(event.target.value)}
            />

            <PasswordInput
              autoComplete="off"
              label={m.settings_sync_password()}
              aria-label={m.settings_sync_password()}
              value={draft.password}
              onChange={(event) => draft.setPassword(event.target.value)}
            />
          </>
        )}

        <Select
          variant="outlined"
          value={draft.network}
          onValueChange={(next) => draft.setNetwork(next as SyncNetwork)}
        >
          <SelectTrigger
            aria-label={m.settings_sync_network_title()}
            data-slot="sync-network"
          >
            <SelectValue placeholder={m.settings_sync_network_title()} />
          </SelectTrigger>

          <SelectContent>
            {SYNC_NETWORKS.map((network) => (
              <SelectItem key={network} value={network}>
                {SYNC_NETWORK_LABELS[network]()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {draft.requiresRepair && draft.kind !== 'fs' && (
          <p className="text-on-surface-variant text-sm">
            {m.settings_sync_repair_endpoint()}
          </p>
        )}
        {!draft.requiresRepair && draft.kind !== 'fs' && (
          <p className="text-on-surface-variant text-sm">
            {draft.credentialsPresent
              ? m.settings_sync_credentials_present()
              : m.settings_sync_credentials_absent()}
          </p>
        )}
      </SettingsCardContent>
    </SettingsCard>
  )
}

const describeReport = (report: SyncConnectionReport) =>
  report.head
    ? m.settings_sync_test_found({
        device: report.head.device_name,
        generation: report.head.generation,
      })
    : m.settings_sync_test_empty()

/**
 * Checks the drafted connection without saving it and says what the endpoint
 * holds; a change to the draft clears the answer.
 */
export function useSyncConnectionTest(
  settings: SyncSettings,
  draft: SyncProviderDraft,
) {
  const sync = useSync()
  const [result, setResult] = useState<
    { ok: true; text: string } | { ok: false; text: string } | null
  >(null)

  const candidate = {
    ...settings,
    provider: draft.provider,
    network: draft.network,
  }
  const candidateKey = JSON.stringify([candidate, draft.secrets])
  const [testedKey, setTestedKey] = useState<string | null>(null)

  const run = async () => {
    setTestedKey(candidateKey)
    try {
      const report = await sync.testConnection.mutateAsync({
        settings: candidate,
        secrets: draft.secrets,
      })
      setResult({ ok: true, text: describeReport(report) })
    } catch (error) {
      setResult({ ok: false, text: formatError(error) })
    }
  }

  return {
    candidate,
    run,
    testing: sync.testConnection.isPending,
    result: testedKey === candidateKey ? result : null,
  }
}

export function SyncConnectionTestResult({
  result,
}: {
  result: ReturnType<typeof useSyncConnectionTest>['result']
}) {
  if (!result) {
    return null
  }

  return (
    <Alert
      tone={result.ok ? 'success' : 'error'}
      data-slot="sync-connection-test-result"
    >
      {result.text}
    </Alert>
  )
}

export function SyncConnectionTestButton({
  test,
  disabled,
}: {
  disabled?: boolean
  test: ReturnType<typeof useSyncConnectionTest>
}) {
  const handleTest = useLockFn(test.run)

  return (
    <Button
      loading={test.testing}
      disabled={disabled || test.testing}
      onClick={handleTest}
      data-slot="sync-connection-test"
    >
      {m.settings_sync_test_connection()}
    </Button>
  )
}
