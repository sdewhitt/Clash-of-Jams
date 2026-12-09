# Firestore Schema

Implements the _Design Details → Primary Database and Class Design_ and _Social
Database Diagram_ sections of the design document (user story #74).

The authoritative definitions live in code, not here:

| File                                     | Holds                                                            |
| ---------------------------------------- | ---------------------------------------------------------------- |
| `frontend/src/lib/schema/types.ts`       | One TypeScript interface per document shape                      |
| `frontend/src/lib/schema/collections.ts` | Collection paths, derived-id helpers, default-document factories |
| `frontend/scripts/init-firestore.ts`     | Writes one template document per collection and reads it back    |
| `firebase/firestore.rules`               | Ownership and moderation rules                                   |
| `firebase/firestore.indexes.json`        | Composite indexes for the queries listed below                   |

## Running the init script

From `frontend/`:

```bash
npm run db:init -- --dry-run   # list what would be written, touch nothing
npm run db:init                # write the template documents, then verify
npm run db:init -- --verify    # re-check an existing database without writing
npm run db:init -- --purge     # delete the template documents again
npm run db:init -- --emulator  # target 127.0.0.1:8080 instead of the cloud
```

Config comes from `VITE_FIREBASE_*` (or bare `FIREBASE_*`) in the environment or
in `frontend/.env.local` — the same values the browser app uses. See
`frontend/.env.example`.

Every template document uses a `seed_` id prefix, so re-running overwrites the
same documents instead of accumulating new ones, and `--purge` removes exactly
what the script wrote.

**Writes need permission.** The rules in `firebase/firestore.rules` deny the seed writes
on purpose (they are not owned by any signed-in user). Pick one:

- run against the emulator (`--emulator`), which is the normal path for testing;
- leave the database in test mode while seeding;
- set `FIREBASE_SEED_EMAIL` / `FIREBASE_SEED_PASSWORD` to an account whose
  `users/{uid}.role` is `admin`, and relax the seed-owned paths accordingly.

## Deploying rules and indexes

The CLI looks for `firebase.json` in the directory it runs from, so these run
from `firebase/`, not the repo root. The package is `firebase-tools` — plain
`npx firebase` picks up the Firebase SDK in `frontend/`, which has no binary.

```bash
cd firebase
npx -y firebase-tools login
npx -y firebase-tools deploy --only firestore:indexes
npx -y firebase-tools deploy --only firestore:rules
npx -y firebase-tools firestore:indexes        # check build progress
npx -y firebase-tools emulators:start --only firestore
```

Index builds are asynchronous: the deploy returns before they finish, and until
they do, the leaderboard and browse queries fail with a "needs an index" error.

## Collections

### Primary

| Path                                                      | Document              | Notes                                                                         |
| --------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------- |
| `users/{uid}`                                             | `UserProfile`         | Id is the Firebase Auth uid. No credentials, ever — Firebase Auth owns those. |
| `users/{uid}/skillRatings/{instrument}`                   | `SkillRating`         | One per instrument. Created at sign-up, then server-written.                  |
| `users/{uid}/skillRatings/{instrument}/history/{matchId}` | `RatingEvent`         | Owner-readable, server-created immutable Elo update and replay inputs.        |
| `usernames/{usernameLower}`                               | `UsernameReservation` | Reservation doc; the key is what makes usernames unique.                      |
| `userSettings/{uid}`                                      | `UserSettings`        | Theme, accessibility, instrument, input latency, audio interface and input. |
| `userSettings/{uid}/scenarioOverrides/{scenarioId}`       | `ScenarioOverride`    | One player's own look for a scenario. Owner-only; null fields defer to the creator. |
| `scenarios/{scenarioId}`                                  | `Scenario`            | Ownership, metadata and aggregates.                                           |
| `scenarios/{scenarioId}/versions/{versionId}`             | `ScenarioVersion`     | Immutable musical content, plus an editable `name`. Removed when its scenario is deleted, or when the author reverts to an earlier version. |
| `scenarios/{scenarioId}/backgrounds/{backgroundId}`       | `ScenarioBackground`  | A background image as an inline data URL (at most 700,000 characters). Id is a hash of the image; immutable; author-only writes. |
| `scenarios/{scenarioId}/difficultyEstimates/{versionId}` | Server aggregate | Version-scoped band scores, difficulty, coverage/confidence, part/speed and computation metadata; no raw players. |
| `mediaAssets/{assetId}`                                   | `MediaAsset`          | Pointer into Cloud Storage plus its owner.                                    |
| `runs/{runId}`                                            | `Run`                 | One completed attempt, with its embedded `ScoreBreakdown`.                    |
| `matches/{matchId}`                                       | `GameMatch`           | Mode, rules, timings, speed multiplier.                                       |
| `matches/{matchId}/participants/{uid}`                    | `MatchParticipant`    | Part, team, readiness, outcome.                                               |
| `matchmakingReservations/{uid}`                          | Server reservation    | Active assignment and queue ticket; API-only access under default-deny rules. |

### Social

| Path                                      | Document              | Notes                                     |
| ----------------------------------------- | --------------------- | ----------------------------------------- |
| `friendships/{idA_idB}`                   | `Friendship`          | One doc per pair, `idA < idB`.            |
| `communities/{communityId}`               | `Community`           |                                           |
| `communities/{communityId}/members/{uid}` | `CommunityMembership` |                                           |
| `playlists/{playlistId}`                  | `Playlist`            | `scenarioIds` is the play order. API-only writes. |
| `scenarioReviews/{scenarioId}_{uid}`      | `ScenarioReview`      |                                           |
| `userReports/{reportId}`                  | `UserReport`          |                                           |
| `moderationActions/{actionId}`            | `ModerationAction`    |                                           |
| `matchInvitations/{invitationId}`         | `MatchInvitation`     |                                           |
| `recordingShares/{shareId}`               | `RecordingShare`      |                                           |
| `scoreShares/{shareId}`                   | `ScoreShare`          | A run's result, sent to friends.          |
| `importJobs/{jobId}`                      | `ImportJob`           | MIDI, MusicXML and sheet-image ingestion. Sheet-image jobs are server-written; the result chart is embedded. |

`_schema/meta` holds the schema version and the collection list the script last
wrote. It is bookkeeping, not application data.

## Design decisions worth knowing

**Leaderboards are not a collection.** The design document is explicit that
leaderboard entries are derived from accepted runs rather than stored a second
time. The top of a leaderboard is:

```ts
query(
  collection(db, COLLECTIONS.runs),
  where("scenarioVersionId", "==", versionId),
  where("validation", "==", "accepted"),
  orderBy("finalScore", "desc"),
  limit(50),
);
```

Scoping to `scenarioVersionId` rather than `scenarioId` is what makes the
ranking meaningful — every run on one board was scored against identical notes.
The composite indexes in `firebase/firestore.indexes.json` back this and the other
listed queries.

**Musical content is embedded.** `NoteChart` → `ChartPart` → `ExpectedNote` all
live inside the scenario version document, as the design document requires.
They are always read and written whole, so splitting them into documents would
only add reads. Firestore's 1 MiB document limit caps a chart at roughly 10k
notes, which is far beyond anything playable; a scenario approaching it should
be split into parts.

**Onsets are in beats, not milliseconds.** `ExpectedNote.startBeat` plus the
version's `tempoMap` is what keeps the speed multiplier a presentation setting
rather than a change to the chart.

**Scoring rules are copied, not referenced.** `Run.scoringRules` is a snapshot
of the rules in force when the run happened, so changing a scenario's rules
later cannot silently rewrite old scores.

**Shared scores are snapshots.** Sending a result to friends writes a
`scoreShares` document holding the scenario title and final score as they were,
plus the `recipientUids` it went to. Recipients read the snapshot rather than the
scenario, which may be private; the rules compare the copied score with the run it
names, so a client cannot send a better score than it played. "Shared with me" is
an `array-contains` query on `recipientUids`, ordered by `createdAt`. Exported run
audio is downloaded on the player's device and never stored.

**Two latencies, not one.** `UserSettings.inputLatencyOffsetMs` is the whole
microphone loop; `midiLatencyOffsetMs` is a MIDI controller's, which is a fraction
of it and is calibrated from the scenario editor. Documents written before the
field existed lack it, and readers treat a missing value as 0.

**Graphics are versioned; overrides are not.** A scenario's look (`ScenarioGraphics`:
background image id, custom colors, default display mode) is saved on each
`ScenarioVersion`, so publishing a new version keeps the theme unless the author changes
it, and reverting brings the old look back. The image itself lives once in
`scenarios/{id}/backgrounds/{hash}` rather than on the version: the free tier has no Cloud
Storage, so it is a compressed data URL, and keying it by a hash of its content lets every
version that keeps the picture share one immutable document. A player's own choices go in
`userSettings/{uid}/scenarioOverrides/{scenarioId}` and never touch the scenario; an
accessibility app theme sets scenario colors aside unless the player opts back in.

**Imports never publish.** A sheet-image `ImportJob` is created and advanced by the API
(`/api/v1/imports`), which reads the upload without storing it and writes the parsed chart
into the job's `result`. The editor opens that as an unsaved draft; only the author's own
save writes a scenario. A retry is a new job with the next `attempt` and a `retryOf` link.

## How the invariants are enforced

| Design document invariant                     | Mechanism                                                                                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Usernames unique                           | `usernames/{usernameLower}` reservation; claim it in the same transaction as the profile write. Profanity filtering is a separate check at sign-up.                                  |
| 2. Scenario version numbers unique            | `versionNumber` is assigned from `scenarios/{id}.currentVersionNumber + 1` inside a transaction that also advances the parent.                                                       |
| 3. One review per user per scenario           | The review's document id is `{scenarioId}_{uid}`, and `firebase/firestore.rules` requires the id to match the body.                                                                  |
| 4. Foreign keys required                      | Every reference field is non-optional in `types.ts`; the factories in `collections.ts` cannot produce a document that omits one.                                                     |
| 5. Match finalization and elo commit together | Both are server-side writes in a single Firestore transaction — the client is denied writes to `matches/{id}`, and may only create a `skillRatings` document at its starting values. |

Invariant 5 is implemented by `backend/app/services/skill_ratings.py`: an active
versus match, both participants, both ratings and both history events commit
atomically. A duplicate result returns its original history; conflicting retries
are rejected. Match documents gain optional `completionReason` and
`ratingModelVersion`; participant results gain optional `eloBefore` and `eloAfter`.
See [Elo implementation and demo](elo.md) for the integration contract and tests.

Matchmaking atomically creates the lobby, two participants and both reservations.
`GameMatch.matchmaking` records policy version, rating windows/waits/gap, repeat
status, instrument and scenario difficulty/source/target. Participants gain optional
`displayName`, `eloAtQueue` and `isProvisionalAtQueue`. Existing documents need no
migration; see [matchmaking implementation and demo](matchmaking.md). The queue
itself is transient server memory, separate from durable lobby assignments.

Invariant 1 still needs a transactional write in the data access layer. Saving a
new scenario version is transactional, so invariant 2 holds; numbers are reused
after a revert, but version ids never are, so runs cannot attach to the wrong one.

Scenario difficulty publication atomically saves the version aggregate and the
parent's `crowdDifficulty`/optional `crowdDifficultyVersionId`. A stale version
marker makes matchmaking fall back to `authorDifficulty`; provisional evidence
does not replace the author grade. Accepted musical runs may gain server-owned
`normalizedScore`, `ratingAtPlay`, `inputSource`, and `completionReason`. These
are not permitted in browser-created pending runs. See
[scenario difficulty and demo](scenario-difficulty.md) for the handoff contract,
eligibility filters, confidence thresholds, and tests.
