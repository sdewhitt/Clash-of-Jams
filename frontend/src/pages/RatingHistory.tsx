import { useNavigate } from 'react-router'

import { BackButton } from '@/components/BackButton'
import { EloDisplay } from '@/components/EloDisplay'
import { ProfileButton } from '@/components/ProfileButton'
import { useAuth } from '@/lib/auth/useAuth'
import { useRatingHistory } from '@/lib/ratings/useRatingHistory'
import { useInstrumentPreference } from '@/lib/ratings/useInstrumentPreference'
import { useSkillRatings } from '@/lib/ratings/useSkillRatings'
import { INSTRUMENTS, type Instrument } from '@/lib/schema/types'
import { LiveElo } from '@/components/LiveElo'
import { NotificationButton } from '@/components/NotificationButton'
import { useCompletedMatches } from '@/lib/ratings/useCompletedMatches'
import { CompletedMatchCard } from '@/components/CompletedMatchCard'

export function RatingHistory() {
  const { user, profile } = useAuth()
  const navigate = useNavigate()
  const { ratings, preferredInstrument, loading, error } = useSkillRatings(user?.uid)
  const { instrument, saving, saveError, selectInstrument } = useInstrumentPreference(
    user?.uid,
    preferredInstrument,
  )
  const rating = ratings.find((item) => item.instrument === instrument)
  // A confirmed zero match count is already an empty history; don't fetch it.
  const completed = useCompletedMatches(user?.uid, instrument)
  const history = useRatingHistory(user?.uid, instrument, !loading && rating?.gamesPlayed !== 0)
  const eventsByMatchId = new Map(
    history.events.map((event) => [event.matchId, event]),
  )

  return (
    <main className="min-h-screen text-ink">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b-4 border-accent-start bg-linear-to-r from-accent-base-start via-accent-base-middle to-accent-base-end px-6 py-6">
        <div className="flex items-center gap-4">
          <BackButton onClick={() => navigate('/home')} />
          <h1 className="text-3xl font-bold">Recent Matches</h1>
        </div>
        <div className="ml-auto flex items-center gap-3 sm:gap-4 mr-12">
            <NotificationButton uid={profile?.uid ?? ""}/>
            <LiveElo />
            <ProfileButton
            className="w-36 shrink-0 sm:w-50"
            username={profile?.displayName ?? user?.email ?? '…'}
            userAvatar={profile?.avatarUrl ?? '../../favicon.svg'}
            />
        </div>
      </header>
      <div className="mx-auto flex max-w-3xl flex-col gap-5 px-6 py-6">
        <section
          aria-labelledby="instrument-rating-title"
          className="rounded-xl border-3 border-accent-start bg-accent-base-start p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 id="instrument-rating-title" className="text-xl font-bold">
              Instrument rating
            </h2>
            <select
              value={instrument}
              disabled={saving || loading}
              onChange={(event) => {
                void selectInstrument(event.target.value as Instrument)
              }}
              aria-label="Instrument"
              className="cursor-pointer rounded-lg border-2 border-accent-start bg-accent-base-middle px-3 py-2 capitalize disabled:cursor-not-allowed"
            >
              {INSTRUMENTS.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          {loading ? (
            <p className="mt-4">Loading rating…</p>
          ) : error ? (
            <p role="alert" className="mt-4">
              {error}
            </p>
          ) : rating ? (
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <EloDisplay instrument={instrument} tier={rating.tier} elo={rating.elo} />
              <p>
                {rating.gamesPlayed} rated matches ·{' '}
                {rating.isProvisional ? 'Provisional' : 'Established'}
              </p>
            </div>
          ) : (
            <p className="mt-4 text-muted">No rating for this instrument yet.</p>
          )}
          {saveError && (
            <p role="alert" className="mt-3">
              {saveError}
            </p>
          )}
        </section>
        <h2 className="text-xl font-bold">Recent matches</h2>
        {completed.loading ? (
          <p>Loading history…</p>
        ) : completed.error ? (
          <div className="space-y-3">
            <p role="alert">{completed.error}</p>
            <button
              type="button"
              onClick={completed.retry}
              className="rounded-lg border-2 border-accent-start px-4 py-2 font-bold"
            >
              Try again
            </button>
          </div>
        ) : completed.matches.length === 0 ? (
          <p className="rounded-xl border-2 border-accent-start p-5 text-muted">
            No previous matches. Your match results will appear here.
          </p>
        ) : (
          completed.matches.map((match) => (
            <CompletedMatchCard
              key={match.matchId}
              match={match}
              ratingEvent={eventsByMatchId.get(match.matchId)}
            />
          ))
        )}
      </div>
    </main>
  )
}