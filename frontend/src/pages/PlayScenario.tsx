import { useEffect, useState } from "react"
import { useNavigate, useParams, useSearchParams } from "react-router"

import { BackButton } from "@/components/BackButton"
import { ProfileButton } from "@/components/ProfileButton"
import { RunAudioExport } from "@/components/RunAudioExport"
import { ShareScore } from "@/components/ShareScore"
import { ScenarioLeaderboard } from "@/components/ScenarioLeaderboard"
import { ScenarioPlayer, type FinishedRun, type PlayerSetup } from "@/components/ScenarioPlayer"
import { ScenarioLookPanel } from "@/components/ScenarioLookPanel"
import { ScenarioStage } from "@/components/ScenarioStage"
import { ScoreReport } from "@/components/ScoreReport"
import { StarPicker } from "@/components/StarRating"
import type { AudioInputChoice } from "@/audio/devices"
import { ApiError, apiFetch } from "@/lib/api"
import { useAuth } from "@/lib/auth/useAuth"
import { audioInputChoiceFrom, saveAudioInputChoice } from "@/lib/play/settings"
import { DEFAULT_SPEED } from "@/lib/play/speed"
import { buildTimeline, resolveScoringRules } from "@/lib/play/timeline"
import { getUserSettings } from "@/lib/profile/userSettings"
import { submitRun, type SubmittedRun } from "@/lib/runs/store"
import { graphicsFrom } from "@/lib/scenarios/graphics"
import { loadScenario } from "@/lib/scenarios/store"
import { useScenarioLook } from "@/lib/scenarios/useScenarioLook"
import { DEFAULT_GRAPHICS } from "@/lib/schema/collections"
import type {
    ExpectedNote,
    Instrument,
    ScenarioGraphics,
    ScenarioReview,
    ScoringRules,
    TempoMapEntry,
} from "@/lib/schema/types"
import { NoteHighway } from "@/pages/play/NoteHighway"
import { NotificationButton } from "@/components/NotificationButton"
import { LiveElo } from "@/components/LiveElo"
import { friendlyError } from "@/lib/errors"

// Matches ReviewUpsert.comment's max_length in backend/app/schemas.py.
const MAX_COMMENT_LENGTH = 200

// Only the fields the form uses; the API sends timestamps as ISO strings, not Firestore Timestamps.
type ExistingReview = Pick<ScenarioReview, "rating" | "comment">

/** What the player needs from the scenario, its current version, and the user's settings. */
type PlayableScenario = {
    title: string
    versionId: string
    partId: string
    expected: ExpectedNote[]
    /** The chart's other parts, mixed under the player's audio when they export it. */
    backing: ExpectedNote[]
    tempoMap: TempoMapEntry[]
    rules: ScoringRules
    instrument: Instrument
    latencyMs: number
    audioInput: AudioInputChoice
    keySignature: number
    /** The creator's look for this version. */
    graphics: ScenarioGraphics
    /** The background image's data URL, when the version has one that could be read. */
    backgroundUrl: string | null
}

const buttonClass = `
    rounded-xl
    border-3
    border-accent-start
    px-6
    py-3
    text-lg
    font-bold
    active:scale-[0.98]
    disabled:cursor-not-allowed
    disabled:opacity-50
`

/** What the results screen says about the run's trip to the leaderboard. */
function saveMessage(saved: SubmittedRun | null, saveError: string | null): string {
    if (saveError) return saveError
    if (!saved) return "Saving your run…"
    if (saved.validation === "rejected") {
        return `This run was not accepted${saved.reason ? `: ${saved.reason}` : ""}.`
    }
    if (saved.validation === "pending") {
        return "Run saved, but it could not be checked for the leaderboard yet."
    }
    return "Run saved to the leaderboard."
}

/**
 * Plays a scenario, saves the scored run, then shows the score, where you
 * landed on the leaderboard, and lets you rate the scenario.
 */
export function PlayScenario() {
    const { scenarioId } = useParams()
    // The version being played; the search page passes the scenario's current one.
    const [searchParams] = useSearchParams()
    const versionId = searchParams.get("version")
    const { user, profile } = useAuth()
    const navigate = useNavigate()

    const [phase, setPhase] = useState<"playing" | "results">("playing")
    const [ratingOpen, setRatingOpen] = useState(false)
    const [rating, setRating] = useState(0)
    const [comment, setComment] = useState("")
    const [submitting, setSubmitting] = useState(false)
    const [submitted, setSubmitted] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [playable, setPlayable] = useState<PlayableScenario | null>(null)
    const [loadError, setLoadError] = useState<string | null>(null)
    const [run, setRun] = useState<FinishedRun | null>(null)
    const [playedAt, setPlayedAt] = useState(() => new Date())
    const [saved, setSaved] = useState<SubmittedRun | null>(null)
    const [saveError, setSaveError] = useState<string | null>(null)
    // Play again keeps the speed the last run was played at.
    const [speed, setSpeed] = useState(DEFAULT_SPEED)
    const [setup, setSetup] = useState<PlayerSetup | null>(null)
    const [attempt, setAttempt] = useState(0)
    const [checkingReplay, setCheckingReplay] = useState(false)
    const [replayError, setReplayError] = useState<string | null>(null)
    const [performing, setPerforming] = useState(false)
    // Only setup shows site navigation. A run exits through "Stop and see results",
    // and the results screen through Next, whose rating dialog leads home.
    const hideHeader = phase === "results" || performing

    useEffect(() => {
        if (!scenarioId || !user) return
        async function load(id: string, uid: string) {
            try {
                // Settings are optional: play with defaults if they can't be read. They are
                // read alongside the scenario rather than after it, saving a round trip.
                const [{ scenario, version, background }, settings] = await Promise.all([
                    loadScenario(id, versionId),
                    getUserSettings(uid).catch(() => null),
                ])
                const part = version?.chart.parts.find((candidate) => candidate.notes.length > 0)
                const notes = part?.notes ?? []
                if (versionId && !version) {
                    setLoadError("This version of the scenario is no longer available.")
                    return
                }
                if (!version || !part || notes.length === 0) {
                    setLoadError("This scenario has no notes to play yet.")
                    return
                }
                setPlayable({
                    title: scenario.title,
                    versionId: version.id,
                    partId: part.partId,
                    expected: notes,
                    backing: version.chart.parts
                        .filter((candidate) => candidate.partId !== part.partId)
                        .flatMap((candidate) => candidate.notes),
                    tempoMap: version.chart.tempoMap,
                    rules: resolveScoringRules(version.scoringRules),
                    instrument: scenario.instrument,
                    latencyMs: settings?.inputLatencyOffsetMs ?? 0,
                    audioInput: audioInputChoiceFrom(settings),
                    keySignature: version.chart.keySignature ?? 0,
                    graphics: graphicsFrom(version.graphics),
                    backgroundUrl: background?.dataUrl ?? null,
                })
            } catch (err) {
                setLoadError(friendlyError(err, "Could not load this scenario."))
            }
        }
        void load(scenarioId, user.uid)
    }, [scenarioId, versionId, user])

    function finishRun(finished: FinishedRun) {
        setRun(finished)
        // The player unmounts before it can report the run ended.
        setPerforming(false)
        setSpeed(finished.speedMultiplier)
        setSetup({
            instrument: finished.instrument,
            inputKind: finished.inputKind,
            midiDeviceId: finished.midiDeviceId,
        })
        setPlayedAt(new Date())
        setSaved(null)
        setSaveError(null)
        setPhase("results")
        if (!scenarioId || !playable) return
        submitRun({
            uid: user?.uid ?? null,
            scenarioId,
            scenarioVersionId: playable.versionId,
            instrument: finished.instrument,
            partId: playable.partId,
            speedMultiplier: finished.speedMultiplier,
            scoringRules: playable.rules,
            finalScore: finished.result.finalScore,
            breakdown: finished.result.breakdown,
        })
            .then(setSaved)
            .catch((err) => {
                console.error(err)
                setSaveError("Your run could not be saved.")
            })
    }

    function rememberAudioInput(choice: AudioInputChoice) {
        setPlayable((current) => current && { ...current, audioInput: choice })
        if (!user) return
        saveAudioInputChoice(user.uid, choice).catch(console.error)
    }

    /** Checks the scenario can still be played, then starts a fresh run of the same version. */
    async function playAgain() {
        if (!scenarioId || !playable) return
        setCheckingReplay(true)
        setReplayError(null)
        try {
            // Rules hide a scenario made private by someone else, so that and a deletion both throw here.
            const { version } = await loadScenario(scenarioId, playable.versionId)
            if (!version) {
                setReplayError("This version of the scenario is no longer available.")
                return
            }
        } catch (err) {
            console.error(err)
            setReplayError("This scenario can no longer be played. It may have been deleted or made private.")
            return
        } finally {
            setCheckingReplay(false)
        }

        setRun(null)
        setSaved(null)
        setSaveError(null)
        setAttempt((previous) => previous + 1)
        setPhase("playing")
    }

    const look = useScenarioLook(
        user?.uid ?? null,
        scenarioId ?? null,
        playable?.graphics ?? DEFAULT_GRAPHICS,
    )

    // A replay waits for the last run to be saved (or to fail), so no attempt goes missing.
    const saving = run !== null && !saved && !saveError

    // Pre-fill the form if the user has rated this scenario before.
    useEffect(() => {
        if (!scenarioId) return
        apiFetch<ExistingReview | null>(`/ratings/${scenarioId}/my-rating`)
            .then((review) => {
                if (review) {
                    setRating(review.rating)
                    setComment(review.comment)
                }
            })
            .catch(console.error)
    }, [scenarioId])

    async function submitRating() {
        setSubmitting(true)
        setError(null)
        try {
            await apiFetch(`/ratings/${scenarioId}`, {
                method: "PUT",
                body: JSON.stringify({ rating, comment }),
            })
            setSubmitted(true)
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Could not submit your rating.")
        } finally {
            setSubmitting(false)
        }
    }

    return (
        <main className="h-screen flex flex-col">
            {!hideHeader && <header
                className={`
                    flex
                    items-center
                    justify-between
                    bg-linear-to-r
                    from-accent-base-start from-10
                    via-accent-base-middle via-80
                    to-accent-base-end to-90
                    border-b-4 border-accent-start
                    py-6
                `}
            >
                <div className="flex ml-12">
                    <BackButton onClick={() => navigate("/scenario_search")}></BackButton>
                    <h1 className="ml-4 text-4xl font-bold text-ink">Play Scenario</h1>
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
            </header>}

            {phase === "playing" ? (
                <ScenarioStage
                    colors={look.resolved.colors}
                    backgroundUrl={look.resolved.backgroundId ? (playable?.backgroundUrl ?? null) : null}
                    className="flex flex-1 flex-col items-center justify-center gap-6 overflow-y-auto px-6 py-6"
                >
                    <p className="text-3xl font-bold text-ink">{playable?.title ?? "Play scenario"}</p>
                    {playable && !performing && (
                        <ScenarioLookPanel
                            creator={playable.graphics}
                            choices={look.choices}
                            resolved={look.resolved}
                            onChange={look.change}
                            onReset={look.reset}
                            error={look.error}
                        />
                    )}
                    {playable && (
                        <ScenarioPlayer
                            key={attempt}
                            expected={playable.expected}
                            tempoMap={playable.tempoMap}
                            rules={playable.rules}
                            defaultInstrument={playable.instrument}
                            latencyMs={playable.latencyMs}
                            initialSpeed={speed}
                            audioInput={playable.audioInput}
                            onAudioInputChange={rememberAudioInput}
                            initialSetup={setup}
                            onFinish={finishRun}
                            onPlayingChange={setPerforming}
                            displayMode={look.resolved.displayMode}
                            keySignature={playable.keySignature}
                        />
                    )}
                    {!playable && !loadError && <p className="text-muted">Loading scenario…</p>}
                    {loadError && (
                        <>
                            <p className="text-muted">{loadError}</p>
                            <button
                                type="button"
                                onClick={() => setPhase("results")}
                                className={`${buttonClass} bg-accent-start text-ink hover:brightness-110`}
                            >
                                Skip to results
                            </button>
                        </>
                    )}
                </ScenarioStage>
            ) : (
                <div className="flex flex-1 min-h-0 flex-col items-center gap-4 overflow-y-auto px-6 py-6">
                    <h2 className="text-3xl font-bold text-ink">Results</h2>

                    {run && (
                        <ScoreReport
                            finalScore={run.result.finalScore}
                            explanation={run.explanation}
                            speedMultiplier={run.speedMultiplier}
                            tempoMap={playable?.tempoMap}
                        />
                    )}
                    {run && playable && (
                        <div className="flex w-full max-w-xl shrink-0 flex-col gap-2">
                            <NoteHighway
                                timeline={buildTimeline({
                                    notes: playable.expected,
                                    tempoMap: playable.tempoMap,
                                    speedMultiplier: run.speedMultiplier,
                                })}
                                verdicts={
                                    new Map(
                                        run.result.breakdown.noteResults.map((result) => [
                                            result.expectedNoteIndex,
                                            result.verdict,
                                        ]),
                                    )
                                }
                            />
                            <p role="status" className="text-center text-sm font-semibold text-ink">
                                {saveMessage(saved, saveError)}
                            </p>
                        </div>
                    )}
                    {run && playable && (
                        <RunAudioExport
                            title={playable.title}
                            take={run.take}
                            durationMs={run.durationMs ?? 0}
                            backing={playable.backing}
                            tempoMap={playable.tempoMap}
                            playedAt={playedAt}
                        />
                    )}
                    {run && playable && scenarioId && user && (
                        <ShareScore
                            scenarioId={scenarioId}
                            scenarioTitle={playable.title}
                            finalScore={run.result.finalScore}
                            runId={saved?.runId ?? null}
                            uid={user.uid}
                        />
                    )}

                    {/* TODO: highlight the run just played; the highlighted row is the player's best run. */}
                    <section className={`
                        min-h-64
                        w-full
                        max-w-xl
                        shrink-0
                        rounded-xl
                        border-3
                        border-accent-start
                        bg-linear-to-br
                        from-accent-base-start from-50
                        via-accent-base-middle
                        to-accent-base-end to-70
                        px-5
                        py-4
                    `}>
                        <h3 className="mb-3 text-lg font-bold text-ink">Leaderboard</h3>
                        {/* Remounts once the run is decided, so the board includes it. */}
                        {scenarioId && (
                            <ScenarioLeaderboard
                                key={saved?.runId ?? "unsaved"}
                                scenarioId={scenarioId}
                                versionId={playable?.versionId ?? versionId}
                            />
                        )}
                    </section>

                    {replayError && (
                        <p className="text-sm font-semibold text-red-400">{replayError}</p>
                    )}
                    <div className="flex w-full max-w-xl gap-4">
                        <button
                            type="button"
                            onClick={() => void playAgain()}
                            disabled={!playable || saving || checkingReplay}
                            className={`${buttonClass} flex-1 bg-white text-black hover:brightness-95`}
                        >
                            {checkingReplay ? "Checking…" : "Play again"}
                        </button>
                        <button
                            type="button"
                            onClick={() => setRatingOpen(true)}
                            className={`${buttonClass} flex-1 bg-accent-start text-ink hover:brightness-110`}
                        >
                            Next
                        </button>
                    </div>
                </div>
            )}

            {ratingOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="rating-title"
                        className={`
                            flex
                            w-full
                            max-w-md
                            flex-col
                            items-center
                            gap-5
                            rounded-xl
                            border-4
                            border-accent-start
                            bg-linear-to-br
                            from-accent-base-start from-50
                            via-accent-base-middle
                            to-accent-base-end to-70
                            p-6
                        `}
                    >
                        {submitted ? (
                            <h2 id="rating-title" className="text-2xl font-bold text-ink">
                                Rating submitted!
                            </h2>
                        ) : (
                            <>
                                <h2 id="rating-title" className="text-2xl font-bold text-ink">
                                    Rate this scenario
                                </h2>

                                <StarPicker value={rating} onChange={setRating} />

                                <div className="w-full">
                                    <textarea
                                        value={comment}
                                        onChange={(e) => setComment(e.target.value)}
                                        maxLength={MAX_COMMENT_LENGTH}
                                        rows={4}
                                        placeholder="Write a review (optional)"
                                        aria-label="Review"
                                        className="w-full resize-none rounded-lg border-2 border-accent-start bg-white px-3 py-2 text-black"
                                    />
                                    <p className="text-right text-xs text-muted">
                                        {comment.length}/{MAX_COMMENT_LENGTH}
                                    </p>
                                </div>

                                {error && <p className="text-sm text-red-400">{error}</p>}

                                <button
                                    type="button"
                                    onClick={submitRating}
                                    disabled={rating === 0 || submitting}
                                    className={`${buttonClass} w-full bg-accent-start text-ink hover:brightness-110`}
                                >
                                    {submitting ? "Submitting…" : "Submit"}
                                </button>
                            </>
                        )}

                        <button
                            type="button"
                            onClick={() => navigate("/home")}
                            className={`${buttonClass} w-full bg-white text-black hover:brightness-95`}
                        >
                            Go back to home
                        </button>
                    </div>
                </div>
            )}
        </main>
    )
}
