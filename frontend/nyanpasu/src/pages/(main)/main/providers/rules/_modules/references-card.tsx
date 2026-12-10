import { useMemo } from 'react'
import { Button } from '@nyanpasu/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@nyanpasu/ui/card'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  ItemValue,
} from '@nyanpasu/ui/item-group'
import { m } from '@/paraglide/messages'
import { useClashRules } from '@nyanpasu/query'
import { Link } from '@tanstack/react-router'

export const ReferencesCard = ({ provider }: { provider: string }) => {
  const { data } = useClashRules()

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
    <Card variant="raised" data-slot="providers-references-card">
      <CardHeader>{m.providers_rules_references_title()}</CardHeader>

      <CardContent>
        <ItemGroup>
          {references.map((rule, index) => (
            <Item key={index} data-slot="providers-rule-reference">
              <ItemContent>
                <ItemTitle>{rule.payload}</ItemTitle>

                <ItemDescription>{rule.type}</ItemDescription>
              </ItemContent>

              <ItemValue className="text-primary font-semibold">
                {rule.proxy}
              </ItemValue>
            </Item>
          ))}

          {references.length === 0 && (
            <Item className="text-on-surface-variant py-4 text-sm">
              {m.providers_rules_references_empty()}
            </Item>
          )}
        </ItemGroup>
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
