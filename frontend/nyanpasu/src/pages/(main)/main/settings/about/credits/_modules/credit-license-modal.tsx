import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import { Button } from '@nyanpasu/ui/button'
import { CodeBlock, CodeBlockContent } from '@nyanpasu/ui/code-block'
import {
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nyanpasu/ui/dialog'
import { ScrollArea } from '@nyanpasu/ui/scroll-area'
import { m } from '@/paraglide/messages'
import { openExternal } from '../../../_modules/open-external'
import { creditPlatforms, creditSourceLabel } from './credit-labels'
import type { CreditPackage } from './use-open-source-credits'

/**
 * Shows a package's license texts. The page keeps the last selected package
 * while the dialog closes, so the exit animation still has its content.
 */
export default function CreditLicenseModal({
  pkg,
  texts,
}: {
  pkg: CreditPackage | null
  texts: Record<string, string>
}) {
  const platforms = creditPlatforms(pkg?.platforms)

  return (
    <DialogContent size="2xl">
      {pkg && (
        <>
          <div data-slot="credits-license-modal" className="contents">
            <DialogHeader className="items-start gap-1">
              <DialogTitle className="break-all">{pkg.name}</DialogTitle>

              <p className="text-on-surface-variant text-sm">
                {[
                  pkg.version,
                  creditSourceLabel[pkg.source](),
                  pkg.license ?? m.settings_about_credits_no_license(),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </DialogHeader>

            <DialogBody className="overflow-hidden">
              <ScrollArea className="max-h-[60dvh]">
                <div className="flex flex-col gap-3">
                  {(pkg.notes || platforms) && (
                    <div
                      className="flex flex-col gap-1 text-sm"
                      data-slot="credits-license-modal-notes"
                    >
                      {pkg.notes && <p>{pkg.notes}</p>}

                      {platforms && (
                        <p className="text-on-surface-variant">
                          {m.settings_about_credits_platforms({ platforms })}
                        </p>
                      )}
                    </div>
                  )}

                  {pkg.textIds.map((id) => (
                    <CodeBlock key={id}>
                      <CodeBlockContent
                        className="break-words whitespace-pre-wrap"
                        data-slot="credits-license-text"
                      >
                        {texts[id] ?? ''}
                      </CodeBlockContent>
                    </CodeBlock>
                  ))}

                  {pkg.textIds.length === 0 && (
                    <p className="text-on-surface-variant text-sm">
                      {m.settings_about_credits_no_license_text()}
                    </p>
                  )}
                </div>
              </ScrollArea>
            </DialogBody>

            <DialogFooter>
              <DialogClose>{m.common_close()}</DialogClose>

              {pkg.homepage && (
                <Button
                  variant="basic"
                  className="flex items-center gap-1"
                  onClick={() => openExternal(pkg.homepage!)}
                  data-slot="credits-license-modal-homepage"
                >
                  <OpenInNewRounded className="size-4" />
                  {m.settings_about_credits_homepage()}
                </Button>
              )}
            </DialogFooter>
          </div>
        </>
      )}
    </DialogContent>
  )
}
