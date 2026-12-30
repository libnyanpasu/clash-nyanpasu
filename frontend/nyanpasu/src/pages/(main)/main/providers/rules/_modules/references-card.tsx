import { useMemo } from 'react'
import { Badge } from '@nyanpasu/ui/badge'
import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@nyanpasu/ui/card'
import { m } from '@/paraglide/messages'
import { useClashRules } from '@nyanpasu/query'
import { Link } from '@tanstack/react-router'
import { ClashQueryResult } from '../../../_modules/clash-read-alert'

export const ReferencesCard = ({ provider }: { provider: string }) => {
  const query = useClashRules()
  const { data } = query

  // The core lists a rule that reads a provider as a RuleSet on its name.
  const references = useMemo(
    () =>
      (data?.rules ?? []).filter(
        (rule) =>
          rule.type.toLowerCase() === 'ruleset' && rule.payload === provider,
      ),
    [data, provider],
  )

  return (
    <Card variant="basic" data-slot="providers-references-card">
      <CardHeader className="text-on-surface-variant text-sm font-semibold">
        {m.providers_rules_references_title()}
      </CardHeader>

      <CardContent className="gap-2">
        <ClashQueryResult query={query} message={m.rules_load_failed()}>
          {references.length > 0 ? (
            <ul className="flex flex-col gap-1.5">
              {references.map((rule, index) => (
                <li
                  key={index}
                  data-slot="providers-rule-reference"
                  className="bg-surface-container dark:bg-surface-container-high rounded-medium flex items-center justify-between gap-3 px-3 py-2.5"
                >
                  <div className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-on-surface truncate text-sm font-medium">
                      {rule.payload}
                    </span>

                    <span className="text-on-surface-variant text-xs">
                      {rule.type}
                    </span>
                  </div>

                  <Badge variant="primary" size="md" className="max-w-[45%]">
                    <span className="truncate">{rule.proxy}</span>
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-on-surface-variant py-2 text-sm">
              {m.providers_rules_references_empty()}
            </p>
          )}
        </ClashQueryResult>
      </CardContent>

      <CardFooter>
        <Button variant="tonal" asChild>
          <Link to="/main/rules/list" search={{ q: provider }}>
            {m.providers_rules_view_in_list()}
          </Link>
        </Button>
      </CardFooter>
    </Card>
  )
}
