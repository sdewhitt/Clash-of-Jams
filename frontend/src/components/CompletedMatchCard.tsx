import { RatingResult } from '@/components/RatingResult'
import type { useCompletedMatches } from '@/lib/ratings/useCompletedMatches'
import type { RatingEvent } from '@/lib/schema/types'

type RecentMatch = ReturnType<typeof useCompletedMatches>['matches'][number]

const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

const formatScore = (score: number | null) =>
  score === null ? 'Unavailable' : `${number.format(score * 100)}%`

export function CompletedMatchCard({ match, ratingEvent, }: {
  match: RecentMatch
  ratingEvent?: RatingEvent
}) {
  if (match.isRated && ratingEvent) {
    return <RatingResult event={ratingEvent} />
  }

  return (
    <article className="rounded-xl border-3 border-accent-start bg-accent-base-start p-5 text-ink">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-xl font-bold capitalize">
          {match.outcome ?? 'Result unavailable'}
        </h3>
        <time dateTime={match.endedAt} className="text-sm text-muted">
          {new Date(match.endedAt).toLocaleString()}
        </time>
      </div>

      <p className="mt-3 font-semibold">{match.scenarioTitle}</p>

      <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        <div>
          <dt className="text-sm text-muted">Your score</dt>
          <dd>{formatScore(match.score)}</dd>
        </div>
        <div>
          <dt className="text-sm text-muted">Opponent score</dt>
          <dd>{formatScore(match.opponentScore)}</dd>
        </div>
      </dl>

      <p className="mt-3 text-sm text-muted">
        {match.isRated ? 'Rated match' : 'Casual match · Elo unchanged'}
      </p>
    </article>
  )
}