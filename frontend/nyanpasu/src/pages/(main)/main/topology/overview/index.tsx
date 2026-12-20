import { Button } from '@nyanpasu/ui/button'
import { EmptyState } from '@nyanpasu/ui/empty-state'
import { m } from '@/paraglide/messages'
import { createFileRoute } from '@tanstack/react-router'
import RankingCard from '../_modules/ranking-card'
import SingleValueCard from '../_modules/single-value-card'
import StatCards from '../_modules/stat-cards'
import { RANKINGS, useTrafficPage } from '../_modules/traffic-context'

export const Route = createFileRoute('/(main)/main/topology/overview/')({
  component: TrafficOverviewPage,
  staticData: { crumb: { title: () => m.traffic_overview() } },
})

function TrafficOverviewPage() {
  const { report, empty, search, onSearchChange } = useTrafficPage()
  const hasFilters = search.filters.length > 0

  const rankings = RANKINGS.flatMap(({ dimension, icon, title }) => {
    const ranking = report?.rankings.find(
      (item) => item.dimension === dimension,
    )

    return ranking ? [{ dimension, icon, title, ranking }] : []
  })
  const single = rankings.filter(({ ranking }) => ranking.distinct === 1)

  return (
    <>
      <StatCards report={report} />

      {report &&
        (empty ? (
          <div className="bg-surface-container-lowest dark:bg-surface-container rounded-extra-large">
            <EmptyState className="min-h-56" message={m.traffic_empty()}>
              {hasFilters && (
                <Button
                  size="xs"
                  variant="tonal"
                  onClick={() => onSearchChange({ filters: [] })}
                >
                  {m.traffic_filter_clear_all()}
                </Button>
              )}
            </EmptyState>
          </div>
        ) : (
          <div
            className="grid grid-cols-1 gap-3 @2xl:grid-cols-2 @5xl:grid-cols-12"
            data-slot="traffic-overview-masonry"
          >
            {rankings.map(
              ({ dimension, icon, title, ranking }) =>
                ranking.distinct !== 1 && (
                  <div
                    key={dimension}
                    className="@5xl:col-span-4"
                    data-slot="traffic-overview-masonry-item"
                  >
                    <RankingCard
                      dimension={dimension}
                      icon={icon}
                      title={title()}
                      ranking={ranking}
                    />
                  </div>
                ),
            )}

            {single.length > 0 && (
              <div
                className="@5xl:col-span-4"
                data-slot="traffic-overview-masonry-item"
              >
                <SingleValueCard items={single} />
              </div>
            )}
          </div>
        ))}
    </>
  )
}
