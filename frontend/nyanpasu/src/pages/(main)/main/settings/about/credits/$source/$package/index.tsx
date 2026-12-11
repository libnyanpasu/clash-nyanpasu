import OpenInNewRounded from '~icons/material-symbols/open-in-new-rounded'
import { CodeBlock, CodeBlockContent } from '@nyanpasu/ui/code-block'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import {
  Item,
  ItemAction,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemSection,
  ItemSectionHeader,
  ItemSectionTitle,
  ItemTitle,
  ItemValue,
} from '@nyanpasu/ui/item-group'
import { PageTitle } from '@/components/page-title'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import { creditKey } from '../../_modules/credit-key'
import {
  creditPlatforms,
  creditSourceLabel,
} from '../../_modules/credit-labels'
import { useCredits } from '../../_modules/credits-context'
import { openExternal } from '../../../../_modules/open-external'

export const Route = createFileRoute(
  '/(main)/main/settings/about/credits/$source/$package/',
)({
  component: RouteComponent,
  staticData: {
    crumb: { title: ({ params }) => params.package },
  },
})

function RouteComponent() {
  const { source, package: key } = Route.useParams()

  const { credits } = useCredits()

  const pkg = credits.packages.find(
    (item) => item.source === source && creditKey(item) === key,
  )

  if (!pkg) {
    return (
      <>
        <PageTitle />

        <EmptyState
          className="px-4 pb-4"
          message={m.settings_about_credits_not_found()}
          data-slot="credits-package-missing"
        />
      </>
    )
  }

  const platforms = creditPlatforms(pkg.platforms)

  return (
    <>
      <PageTitle />

      <div
        className="flex flex-col gap-4 px-4 pb-4"
        data-slot="credits-package"
      >
        <ItemSection data-slot="credits-package-details">
          <ItemSectionHeader>
            <ItemSectionTitle>
              {m.settings_about_credits_details()}
            </ItemSectionTitle>
          </ItemSectionHeader>

          <ItemGroup>
            {pkg.version && (
              <Item>
                <ItemContent>
                  <ItemTitle>{m.settings_about_credits_version()}</ItemTitle>
                </ItemContent>

                <ItemValue>{pkg.version}</ItemValue>
              </Item>
            )}

            <Item>
              <ItemContent>
                <ItemTitle>{m.settings_about_credits_source()}</ItemTitle>
              </ItemContent>

              <ItemValue>{creditSourceLabel[pkg.source]()}</ItemValue>
            </Item>

            <Item>
              <ItemContent>
                <ItemTitle>{m.settings_about_credits_license()}</ItemTitle>
              </ItemContent>

              <ItemValue>
                {pkg.license ?? m.settings_about_credits_no_license()}
              </ItemValue>
            </Item>

            {platforms && (
              <Item data-slot="credits-package-platforms">
                <ItemContent>
                  <ItemTitle>
                    {m.settings_about_credits_platforms({ platforms })}
                  </ItemTitle>
                </ItemContent>
              </Item>
            )}

            {pkg.notes && (
              <Item data-slot="credits-package-notes">
                <ItemContent>
                  <ItemTitle>{pkg.notes}</ItemTitle>
                </ItemContent>
              </Item>
            )}

            {pkg.homepage && (
              <ItemAction
                title={m.settings_about_credits_homepage()}
                description={<span className="break-all">{pkg.homepage}</span>}
                trailing={<OpenInNewRounded className="size-5" />}
                onClick={() => openExternal(pkg.homepage!)}
                data-slot="credits-package-homepage"
              />
            )}
          </ItemGroup>
        </ItemSection>

        <ItemSection data-slot="credits-package-texts">
          <ItemSectionHeader>
            <ItemSectionTitle>
              {m.settings_about_credits_license_text()}
            </ItemSectionTitle>
          </ItemSectionHeader>

          {pkg.textIds.length > 0 ? (
            <div className="flex flex-col gap-2">
              {pkg.textIds.map((id) => (
                <CodeBlock key={id}>
                  <CodeBlockContent
                    className="break-words whitespace-pre-wrap"
                    data-slot="credits-license-text"
                  >
                    {credits.texts[id] ?? ''}
                  </CodeBlockContent>
                </CodeBlock>
              ))}
            </div>
          ) : (
            <ItemDescription className="px-4">
              {m.settings_about_credits_no_license_text()}
            </ItemDescription>
          )}
        </ItemSection>
      </div>
    </>
  )
}
