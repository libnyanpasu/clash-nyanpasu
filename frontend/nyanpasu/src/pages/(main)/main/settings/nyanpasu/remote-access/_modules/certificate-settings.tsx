import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import { useState, type ReactNode } from 'react'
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
} from '@nyanpasu/ui/dialog'
import { m } from '@/paraglide/messages'
import { formatError } from '@/utils'
import { formatDate } from '@/utils/date'
import { ask } from '@/utils/notification'
import { PlatformDesktop, useMatchesPlatform } from '@nyanpasu/platform/react'
import { useRemoteAccess, useRemoteAccessCertificate } from '@nyanpasu/query'
import type { TlsCertificateDetails } from '@nyanpasu/rpc/types'
import {
  ItemLabel,
  ItemLabelDescription,
  ItemLabelText,
} from '../../../../_modules/settings-card'

/** The file name the desktop app's save dialog suggests too. */
const AUTHORITY_FILE = 'clash-nyanpasu-local-ca.crt'

const saveAuthority = (pem: string) => {
  const url = URL.createObjectURL(
    new Blob([pem], { type: 'application/x-x509-ca-cert' }),
  )
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = AUTHORITY_FILE
  anchor.click()
  // The browser reads the blob after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** One labelled field of a certificate. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col" data-slot="remote-access-certificate-field">
      <dt className="text-on-surface-variant text-xs">{label}</dt>

      <dd className="text-sm break-all select-text">{children}</dd>
    </div>
  )
}

/** The issuer, marked when the certificate signs itself. */
function issuerOf(certificate: TlsCertificateDetails) {
  return certificate.issuer === certificate.subject
    ? `${certificate.issuer} (${m.settings_remote_access_certificate_self_signed()})`
    : certificate.issuer
}

const listOf = (values: string[]) =>
  values.length > 0 ? values.join(', ') : '—'

/** Every field a certificate viewer shows of one certificate. */
function CertificateFields({
  certificate,
}: {
  certificate: TlsCertificateDetails
}) {
  return (
    <dl className="flex flex-col gap-3">
      <Field label={m.settings_remote_access_certificate_subject()}>
        {certificate.subject}
      </Field>

      <Field label={m.settings_remote_access_certificate_issuer()}>
        {issuerOf(certificate)}
      </Field>

      <Field label={m.settings_remote_access_certificate_serial()}>
        <code>{certificate.serial}</code>
      </Field>

      <Field label={m.settings_remote_access_certificate_not_before()}>
        {formatDate(certificate.not_before_ms)}
      </Field>

      <Field label={m.settings_remote_access_certificate_not_after()}>
        {formatDate(certificate.not_after_ms)}
      </Field>

      {certificate.dns_names.length + certificate.ip_addresses.length > 0 && (
        <>
          <Field label={m.settings_remote_access_certificate_dns_names()}>
            {listOf(certificate.dns_names)}
          </Field>

          <Field label={m.settings_remote_access_certificate_ip_addresses()}>
            {listOf(certificate.ip_addresses)}
          </Field>
        </>
      )}

      <Field label={m.settings_remote_access_certificate_signature_algorithm()}>
        {certificate.signature_algorithm}
      </Field>

      <Field
        label={m.settings_remote_access_certificate_public_key_algorithm()}
      >
        {certificate.public_key_algorithm}
      </Field>

      <Field label={m.settings_remote_access_certificate_sha256()}>
        <code>{certificate.sha256}</code>
      </Field>

      <Field label={m.settings_remote_access_certificate_sha1()}>
        <code>{certificate.sha1}</code>
      </Field>
    </dl>
  )
}

/** The root and the current certificate in full, and the platform's own viewer for the root. */
function CertificateDetailsModal({
  authority,
  leaf,
}: {
  authority: TlsCertificateDetails
  leaf: TlsCertificateDetails | null
}) {
  const { openInViewer } = useRemoteAccessCertificate()
  const [error, setError] = useState<string | null>(null)

  return (
    <DialogContent
      size="lg"
      onOpenAutoFocus={() => setError(null)}
      surfaceClassName="max-h-[85vh]"
      data-slot="remote-access-certificate-dialog"
    >
      <DialogHeader>
        <DialogTitle>
          {m.settings_remote_access_certificate_details()}
        </DialogTitle>
      </DialogHeader>

      <DialogBody>
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            {m.settings_remote_access_certificate_authority_section()}
          </h3>

          <CertificateFields certificate={authority} />
        </section>

        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">
            {m.settings_remote_access_certificate_leaf_section()}
          </h3>

          {leaf ? (
            <CertificateFields certificate={leaf} />
          ) : (
            <p className="text-on-surface-variant text-sm">
              {m.settings_remote_access_certificate_leaf_none()}
            </p>
          )}
        </section>

        {error && (
          <p role="alert" className="text-error text-sm">
            {error}
          </p>
        )}
      </DialogBody>

      <DialogFooter>
        {/* The system's viewer opens on the computer running the app. */}
        <PlatformDesktop>
          <Button
            icon
            aria-label={m.settings_remote_access_certificate_open_viewer()}
            title={m.settings_remote_access_certificate_open_viewer()}
            disabled={openInViewer.isPending}
            onClick={() => {
              setError(null)
              openInViewer.mutate(undefined, {
                onError: (failure) => setError(formatError(failure)),
              })
            }}
          >
            <OpenInNewRounded className="size-5" aria-hidden />
          </Button>
        </PlatformDesktop>

        <div className="flex-1" />

        <DialogClose>{m.common_close()}</DialogClose>
      </DialogFooter>
    </DialogContent>
  )
}

/**
 * The local root clients trust, which outlives every renewal: its fingerprint, name and validity,
 * its export and replacement. Below it, the short-lived certificate it issued to the listener,
 * which is renewed when the addresses change or before it expires. Both are read from the saved
 * settings, so they show while nothing listens.
 */
export default function CertificateSettings() {
  const { resetCertificate } = useRemoteAccess()
  const { query, exportAuthority, readAuthorityPem } =
    useRemoteAccessCertificate()
  const isDesktop = useMatchesPlatform('desktop')
  const [error, setError] = useState<string | null>(null)

  const authority = query.data?.authority ?? null
  const leaf = query.data?.leaf ?? null

  // The desktop app writes the file itself; a browser downloads it.
  const handleExport = async () => {
    setError(null)
    try {
      if (isDesktop) {
        await exportAuthority.mutateAsync()
        return
      }

      const pem = await readAuthorityPem.mutateAsync()
      if (pem != null) {
        saveAuthority(pem)
      }
    } catch (failure) {
      setError(formatError(failure))
    }
  }

  const handleReset = async () => {
    setError(null)

    const confirmed = await ask(
      m.settings_remote_access_certificate_reset_confirm(),
      { kind: 'warning' },
    )
    if (!confirmed) {
      return
    }

    try {
      await resetCertificate.mutateAsync()
    } catch (failure) {
      setError(formatError(failure))
    }
  }

  return (
    <div className="flex flex-col gap-2" data-slot="remote-access-certificate">
      <ItemLabel>
        <ItemLabelText>
          {m.settings_remote_access_certificate_title()}
        </ItemLabelText>

        <ItemLabelDescription>
          {m.settings_remote_access_certificate_description()}
        </ItemLabelDescription>
      </ItemLabel>

      {authority ? (
        <dl className="flex flex-col gap-2">
          <Field label={m.settings_remote_access_certificate_sha256()}>
            <code data-slot="remote-access-fingerprint">
              {authority.sha256}
            </code>
          </Field>

          <Field label={m.settings_remote_access_certificate_subject()}>
            {authority.subject}
          </Field>

          <Field label={m.settings_remote_access_certificate_validity()}>
            {m.settings_remote_access_certificate_validity_range({
              from: formatDate(authority.not_before_ms),
              to: formatDate(authority.not_after_ms),
            })}
          </Field>

          <Field label={m.settings_remote_access_certificate_leaf_section()}>
            {leaf
              ? m.settings_remote_access_certificate_leaf_summary({
                  date: formatDate(leaf.not_after_ms),
                })
              : m.settings_remote_access_certificate_leaf_none()}
          </Field>
        </dl>
      ) : (
        query.isSuccess && (
          <ItemLabelDescription data-slot="remote-access-certificate-none">
            {m.settings_remote_access_certificate_none()}
          </ItemLabelDescription>
        )
      )}

      <div className="flex flex-wrap gap-2">
        {authority && (
          <>
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="stroked">
                  {m.settings_remote_access_certificate_details()}
                </Button>
              </DialogTrigger>

              <CertificateDetailsModal authority={authority} leaf={leaf} />
            </Dialog>

            <Button
              variant="stroked"
              disabled={exportAuthority.isPending || readAuthorityPem.isPending}
              onClick={handleExport}
            >
              {m.settings_remote_access_certificate_export()}
            </Button>
          </>
        )}

        <Button
          variant="stroked"
          disabled={resetCertificate.isPending}
          onClick={handleReset}
        >
          {m.settings_remote_access_certificate_reset()}
        </Button>
      </div>

      {(error || query.isError) && (
        <p role="alert" className="text-error text-sm">
          {error ?? m.settings_remote_access_certificate_error()}
        </p>
      )}
    </div>
  )
}
