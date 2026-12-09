/**
 * Firestore document shapes for Clash of Jams.
 *
 * These mirror the "Primary Database Components" and "Social Database Diagram
 * Components" sections of the design document. Every collection in the design
 * appears here exactly once, so this file is the single source of truth that
 * other stories build against.
 *
 * Conventions used throughout:
 *  - Timestamp fields are Firestore timestamps; writers use serverTimestamp().
 *  - Derived ids (friendships, scenarioReviews, ...) have a helper in
 *    collections.ts that builds them, so the uniqueness invariants in the
 *    design document are enforced by the document key itself.
 *  - Musical content (charts, parts, notes) is embedded rather than stored as
 *    separate documents, as the design document requires.
 */
import type { Timestamp } from 'firebase/firestore'
import type { PRESET_MESSAGES } from '../multiplayer/types.ts'

/* ------------------------------------------------------------------ enums */

export const ROLES = ['user', 'moderator', 'admin'] as const
export type Role = (typeof ROLES)[number]

export const INSTRUMENTS = ['piano', 'guitar', 'woodwind', 'vocals', 'midi'] as const
export type Instrument = (typeof INSTRUMENTS)[number]

export const GENRES = [
  'blues',
  'jazz',
  'electronic',
  'hip-hop',
  'pop',
  'r&b',
  'rock',
  'indie',
  'alternative',
  'folk',
  'metal',
] as const
export type Genre = (typeof GENRES)[number]

export const VISIBILITIES = ['private', 'unlisted', 'public'] as const
export type Visibility = (typeof VISIBILITIES)[number]

export const RUN_VALIDATIONS = ['pending', 'accepted', 'rejected'] as const
export type RunValidation = (typeof RUN_VALIDATIONS)[number]

export const MATCH_STATES = ['queued', 'lobby', 'in_progress', 'complete', 'abandoned'] as const
export type MatchState = (typeof MATCH_STATES)[number]

export const MATCH_MODES = ['solo', 'versus_1v1', 'band'] as const
export type MatchMode = (typeof MATCH_MODES)[number]

export const MATCH_OUTCOMES = ['win', 'loss', 'draw', 'forfeit'] as const
export type MatchOutcome = (typeof MATCH_OUTCOMES)[number]

export const RANK_TIERS = ['bronze', 'silver', 'gold', 'platinum', 'diamond'] as const
export type RankTier = (typeof RANK_TIERS)[number]

export const MEDIA_KINDS = ['audio', 'video', 'image', 'midi', 'sheet_music'] as const
export type MediaKind = (typeof MEDIA_KINDS)[number]

export const IMPORT_SOURCES = ['midi', 'musicxml', 'sheet_image'] as const
export type ImportSource = (typeof IMPORT_SOURCES)[number]

export const JOB_STATES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const
export type JobState = (typeof JOB_STATES)[number]

export const REPORT_STATES = ['open', 'reviewing', 'resolved', 'dismissed'] as const
export type ReportState = (typeof REPORT_STATES)[number]

export const INVITATION_STATES = [
  'pending',
  'accepted',
  'declined',
  'expired',
  'cancelled',
] as const
export type InvitationState = (typeof INVITATION_STATES)[number]

export const REQUEST_STATES = ['pending', 'accepted', 'declined', 'blocked'] as const
export type FriendshipState = (typeof REQUEST_STATES)[number]
export type CommunityState = (typeof REQUEST_STATES)[number]

export const COMMUNITY_ROLES = ['owner', 'moderator', 'member'] as const
export type CommunityRole = (typeof COMMUNITY_ROLES)[number]

export const HIT_VERDICTS = ['hit', 'missed', 'early', 'late', 'wrong_pitch', 'extra'] as const
export type HitVerdict = (typeof HIT_VERDICTS)[number]

export type ModerationTargetType = 'user' | 'scenario' | 'recording'

export type RelationshipStatus = 'friend' | 'friendOfFriend' | 'none'

export type PendingFriendRow = {
  profile: SearchProfile
  initiatorUid: FriendRequest['initiatorUid']
  createdAt: FriendRequest['createdAt']
}

/* ------------------------------------------------------- primary database */

/**
 * users/{uid} — the design document's User Profile.
 *
 * The document id is the Firebase Auth uid. Credentials live in Firebase Auth
 * and must never be copied here; this document holds only public-facing and
 * authorization state.
 */
export interface UserProfile {
  uid: string
  username: string
  /** Lowercased username, mirrored into usernames/{usernameLower}. **/
  usernameLower: string
  displayName: string
  avatarUrl: string | null
  bio: string
  role: Role
  /** Moderation state — set by the admin module, never by the user. **/
  isBanned: boolean
  isSocialRestricted: boolean
  isProfilePublic: boolean
  friends: string[]
  communities: string[]
  createdAt: Timestamp
  updatedAt: Timestamp
}

export interface FeaturedProfileScore {
  runId: string
  scenarioId: string
  finalScore: number
}

export interface ProfileAppearance {
  accent: 'Default' | 'Blue' | 'Green' | 'Violet'
  featuredScores: FeaturedProfileScore[]
}

/** publicProfile/{uid} — outward facing use profiles for public queries. **/
export interface PublicProfile {
  uid: string
  username: string
  usernameLower: string
  displayName: string
  avatarUrl: string | null
  bio: string | null
  preferredInstrument: Instrument | null
  preferredGenres: Genre[]
  elos: Instrument[]
  acceptingFriends: boolean
  friends: string[]
  communities: string[]
  publicHistory: boolean
  profileAppearance?: ProfileAppearance
  updatedAt: Timestamp
}

/** Interface used to query public users for friend-of-friends **/
export interface SearchProfile extends PublicProfile {
  relationship: RelationshipStatus
  mutualFriendCount: number
}

/** usernames/{usernameLower} — reservation document enforcing invariant 1. **/
export interface UsernameReservation {
  uid: string
  username: string
  createdAt: Timestamp
}

/** userSettings/{uid} — themes, accessibility options, instrument preferences. **/
export interface UserSettings {
  profileAppearance?: ProfileAppearance
  uid: string
  scenarioTheme: string
  theme: string
  reduceFlashing: boolean
  acceptingFriends: boolean
  publicBio: boolean
  publicInstrument: boolean
  publicGenres: boolean
  publicElos: Instrument[]
  /** Milliseconds of input latency the gameplay engine compensates for. **/
  inputLatencyOffsetMs: number
  /**
   * The same for a MIDI controller, which skips the microphone and runs far lower. Calibrated
   * from the scenario editor and subtracted from notes recorded there. Older documents lack it.
   */
  midiLatencyOffsetMs?: number
  /** The audio interface or microphone to play through; null is the browser default. */
  audioInputDeviceId?: string | null
  /** The device's name when it was chosen, to find it again if its id changes. */
  audioInputDeviceLabel?: string | null
  /** Which input of the device to analyze, from 0; null mixes every input together. */
  audioInputChannel?: number | null
  masterVolume: number
  metronomeEnabled: boolean
  updatedAt: Timestamp
}

/** userPreference/{uid} — tracking user preferences of features/tools. **/
export interface UserPreferences {
  preferredInstrument: Instrument
  preferredGenres: Genre[]
  updatedAt: Timestamp
}

/** userStatus/{uid} — tracking online presence of users within firestore. **/
export interface UserStatus {
  dnd: boolean
  lastHeartbeat: Timestamp
}

/** notifications/{notificationId} — tracking online presence of users within firestore. **/
export interface AppNotification {
  communityName?: string
  id?: string
  notifiedUid: string
  notifierUid: string
  notificationType: string
  requestId: string
  read: boolean
  createdAt: Timestamp | null
}

/**
 * scenarios/{scenarioId} — ownership and metadata only.
 *
 * Immutable except for aggregates and the pointer to the current version; the
 * playable musical content lives in scenarios/{scenarioId}/versions/{versionId}.
 */
export interface Scenario {
  id: string
  authorUid: string
  title: string
  description: string
  instrument: Instrument
  genres: Genre[]
  visibility: Visibility
  tags: string[]
  /** The author's own grading, 1-10. */
  authorDifficulty: number
  /** Derived from observed runs; null until enough runs exist. */
  crowdDifficulty: number | null
  /** Server-only version marker; prevents old estimates grading a new arrangement. */
  crowdDifficultyVersionId?: string | null
  avgRating: number | null
  ratingCount: number
  playCount: number
  currentVersionId: string | null
  currentVersionNumber: number
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** A tempo or meter change at a given beat. */
export interface TempoMapEntry {
  atBeat: number
  bpm: number
  timeSigNum: number
  timeSigDen: number
}

/** One expected note. Onsets are in beats, so the speed modifier stays cosmetic. */
export interface ExpectedNote {
  index: number
  midiPitch: number
  startBeat: number
  durationBeats: number
  velocity: number
}

/** One playable part (e.g. the guitar line) inside a chart. */
export interface ChartPart {
  partId: string
  name: string
  instrument: Instrument
  notes: ExpectedNote[]
}

/** Embedded musical content — never split into separate documents. */
export interface NoteChart {
  keySignature: number
  tempoMap: TempoMapEntry[]
  parts: ChartPart[]
}

/** Scoring regime; copied onto runs so old scores stay reproducible. */
export interface ScoringRules {
  pitchWeight: number
  rhythmWeight: number
  completenessWeight: number
  /** Timing window, in ms, within which a note counts as on time. */
  hitWindowMs: number
  /** Cents of pitch deviation tolerated before a note counts as wrong. */
  pitchToleranceCents: number
}

/**
 * scenarios/{scenarioId}/versions/{versionId} — immutable musical content.
 *
 * versionNumber is unique per scenario (invariant 2). Leaderboards are scoped
 * to a version so every run on one was scored against identical note data.
 */
/** The scenario settings a version records. Visibility is deliberately not one of them. */
export interface ScenarioVersionMetadata {
  title: string
  description: string
  instrument: Instrument
  authorDifficulty: number
  genres: Genre[]
  tags: string[]
}

/** How the practice view draws the chart: the scrolling note highway, or engraved notation. */
export const DISPLAY_MODES = ['roll', 'sheet'] as const
export type DisplayMode = (typeof DISPLAY_MODES)[number]

/** A scenario's custom colors, each a #rrggbb hex. The rest of the palette is derived from them. */
export interface ScenarioColors {
  background: string
  accent: string
  text: string
}

/**
 * The creator's look for a scenario (user stories #31 and #16). Versioned with the chart, so
 * publishing a new version keeps the theme unless the creator changes it.
 */
export interface ScenarioGraphics {
  /** A scenarios/{scenarioId}/backgrounds document, or null for no background image. */
  backgroundId: string | null
  /** Null keeps the player's own app theme. */
  colors: ScenarioColors | null
  displayMode: DisplayMode
}

/**
 * scenarios/{scenarioId}/backgrounds/{backgroundId} -- one background image, held inline.
 *
 * The free tier has no Cloud Storage, so the image is a compressed data URL kept under the
 * per-document limit. The id is a hash of the image, so versions that keep the same picture
 * share one document, and the document never changes once written.
 */
export interface ScenarioBackground {
  id: string
  scenarioId: string
  ownerUid: string
  dataUrl: string
  contentType: string
  width: number
  height: number
  createdAt: Timestamp
}

export interface ScenarioVersion {
  id: string
  scenarioId: string
  versionNumber: number
  chart: NoteChart
  scoringRules: ScoringRules
  durationMs: number
  /** MediaAsset ids backing this version (backing track, sheet images, ...). */
  mediaAssetIds: string[]
  /** Settings at save time. Absent on versions saved before these were recorded. */
  metadata?: ScenarioVersionMetadata
  /** The creator's look. Absent on versions saved before graphics existed. */
  graphics?: ScenarioGraphics
  /** The author's label for this version. The only field an author can change later. */
  name?: string | null
  createdByUid: string
  createdAt: Timestamp
}

/** mediaAssets/{assetId} — a file in Cloud Storage plus its owner. */
export interface MediaAsset {
  id: string
  ownerUid: string
  kind: MediaKind
  storagePath: string
  contentType: string
  byteSize: number
  durationMs: number | null
  createdAt: Timestamp
}

/** Per-note scoring detail, rendered by the explainability view. */
export interface NoteResult {
  expectedNoteIndex: number
  verdict: HitVerdict
  timingDeltaMs: number
  centsDeviation: number
}

/** The results-screen summary of a run. */
export interface ScoreBreakdown {
  pitchAccuracy: number
  rhythmAccuracy: number
  completeness: number
  notesHit: number
  notesMissed: number
  extraNotes: number
  noteResults: NoteResult[]
}

/**
 * runs/{runId} — one user's completed attempt.
 *
 * Competitive runs reference a match participant; solo runs leave those null.
 * Leaderboards are derived from runs with validation === 'accepted' — the
 * design document is explicit that they are not a second table.
 */
export interface Run {
  id: string
  userUid: string
  scenarioId: string
  scenarioVersionId: string
  instrument: Instrument
  /** The part of the chart the player performed. */
  partId: string
  speedMultiplier: number
  scoringRules: ScoringRules
  finalScore: number
  /** Optional trusted metadata added when the server validates a musical run. */
  normalizedScore?: number
  ratingAtPlay?: number
  inputSource?: 'midi' | 'audio' | 'demo' | 'synthetic'
  completionReason?: 'completed' | 'resigned' | 'disconnected'
  breakdown: ScoreBreakdown
  validation: RunValidation
  matchId: string | null
  matchParticipantUid: string | null
  playedAt: Timestamp
}

/** matches/{matchId} — the design document's GameMatch. */
export interface GameMatch {
  id: string
  mode: MatchMode
  state: MatchState
  scenarioId: string
  scenarioVersionId: string
  speedMultiplier: number
  scoringRules: ScoringRules
  hostUid: string
  participantUids: string[]
  winnerUid: string | null
  createdAt: Timestamp
  startedAt: Timestamp | null
  endedAt: Timestamp | null
  completionReason?:
    | RatingEvent['reason']
    | 'lobby_left'
    | 'lobby_timeout'
    | 'both_disconnected'
    | 'server_restarted'
  ratingModelVersion?: string
  /** Live demo sessions are owned by one backend process; no per-beat DB writes. */
  durationMs?: number
  inputSource?: 'demo'
  sessionProtocolVersion?: string
  sessionServerId?: string
  /** Server-written queue decisions and pinned scenario-selection metadata. */
  matchmaking?: {
    policyVersion: string
    instrument: Instrument
    scenarioTitle: string
    ratingGap: number
    isRematch: boolean
    scenarioDifficulty: number
    difficultySource: 'crowd' | 'author'
    scenarioTargetElo: number
    players: {
      uid: string
      opponentUid: string
      elo: number
      isProvisional: boolean
      waitSeconds: number
      ratingWindow: number
    }[]
  }
}

/** matches/{matchId}/participants/{uid} — assigned part, team, readiness. */
export interface MatchParticipant {
  uid: string
  matchId: string
  partId: string
  team: string | null
  isReady: boolean
  outcome: MatchOutcome | null
  finalScore: number | null
  runId: string | null
  eloDelta: number | null
  /** Added by server finalization; absent on older/lobby documents. */
  eloBefore?: number
  eloAfter?: number
  displayName?: string
  eloAtQueue?: number
  isProvisionalAtQueue?: boolean
  joinedAt: Timestamp
}

/**
 * users/{uid}/skillRatings/{instrument} — one rating per user per instrument.
 *
 * Written only by server-side code after a match is finalized; the elo change
 * and the match finalization must commit together (invariant 5).
 */
export interface SkillRating {
  uid: string
  instrument: Instrument
  elo: number
  tier: RankTier
  gamesPlayed: number
  isProvisional: boolean
  updatedAt: Timestamp
}

/**
 * userSettings/{uid}/scenarioTheme/{themeName}
 *
 * Written during user creation to track custom themes for the different scenarios
 */
export interface ScenarioTheme {
  uid: string
  accompanyTheme: string
  themeName: string
  themeUrl: string
  updatedAt: Timestamp
}

/**
 * userSettings/{uid}/scenarioOverrides/{scenarioId} -- one player's own look for a scenario.
 *
 * Every field is null when it defers to the creator's choice, so resetting is writing nulls
 * (or deleting the document). Only the owner reads or writes it; the scenario never changes.
 */
export interface ScenarioOverride {
  uid: string
  scenarioId: string
  /** False hides the creator's background image. */
  showBackground: boolean | null
  /** True plays with the player's app theme instead of the scenario's colors. */
  ignoreScenarioColors: boolean | null
  /** The player's own colors, which win over the creator's. */
  colors: ScenarioColors | null
  displayMode: DisplayMode | null
  updatedAt: Timestamp
}

/** Immutable, server-written instrument rating history, keyed by matchId. */
export interface RatingEvent {
  matchId: string
  uid: string
  opponentUid: string
  instrument: Instrument
  outcome: MatchOutcome
  reason: 'completed' | 'resigned' | 'disconnected'
  score: number
  opponentScore: number
  eloBefore: number
  opponentEloBefore: number
  eloAfter: number
  eloDelta: number
  expectedScore: number
  actualScore: number
  kFactor: number
  gamesPlayedBefore: number
  gamesPlayedAfter: number
  isProvisional: boolean
  tierAfter: RankTier
  modelVersion: string
  appliedAt: Timestamp
}

/* -------------------------------------------------------- social database */

/**
 * friendships/{idA_idB} — one document per pair, with idA < idB.
 *
 * That ordering is what keeps the pair unique regardless of who initiated.
 */
export interface Friendship {
  friends: string[]
  id: string
  uidA: string
  uidAWins: number
  uidB: string
  uidBWins: number
  totalFriendlies: number
  matchHistory: string[]
  createdAt: Timestamp
}

export interface FriendRequest {
  potentialFriends: string[]
  initiatorUid: string
  status: FriendshipState
  createdAt: Timestamp
}

/** communities/{communityId} */
export interface Community {
  membersCanInviteNewMembers?: boolean
  moderatorsCanBanMembers?: boolean
  membersCanEditPlaylists?: boolean
  id: string
  name: string
  communityIcon: string
  description: string
  ownerUid: string
  memberCount: number
  isPublic: boolean
  createdAt: Timestamp
}

/** communities/{communityId}/members/{uid} */
export interface CommunityMembership {
  uid: string
  userDisplayName: string
  communityId: string
  role: CommunityRole
  joinedAt: Timestamp
}

/** communities/{communityId}/announcement/{announcementId} */
export interface CommunityAnnouncement {
  announcerUid: string
  announcementTitle: string
  announcement: string
  announcementViewers: CommunityRole[]
  postedAt: Timestamp
}

export interface CommunityRequest {
  memberUid: string | null
  outsiderUid: string
  requestType: string
  status: CommunityState
  createdAt: Timestamp
}

/** playlists/{playlistId} — written only by the backend's /playlists routes. */
export interface Playlist {
  id: string
  ownerUid: string | null
  communityId?: string | null
  name: string
  description: string
  /** Shared: anyone signed in can open it, only the owner can change it. */
  isPublic: boolean
  /** Play order. A scenario appears at most once. */
  scenarioIds: string[]
  createdAt: Timestamp
  updatedAt: Timestamp
}

/**
 * scenarioReviews/{scenarioId}/{uid} — one review per user per scenario.
 *
 * The composite id is what enforces invariant 3.
 */
export interface ScenarioReview {
  id: string
  scenarioId: string
  reviewerUid: string
  /** 1-5 stars. */
  rating: number
  comment: string
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** userReports/{reportId} */
export interface UserReport {
  id: string
  reporterUid: string
  targetType: ModerationTargetType
  targetId: string
  reason: string
  description: string
  state: ReportState
  createdAt: Timestamp
  resolvedAt: Timestamp | null
}

/** moderationActions/{actionId} */
export interface ModerationAction {
  id: string
  moderatorUid: string
  reportId: string | null
  targetType: ModerationTargetType
  targetId: string
  action:
    | 'warn'
    | 'restrict_social'
    | 'unrestrict_social'
    | 'ban'
    | 'unban'
    | 'unpublish'
    | 'dismiss'
  notes: string
  createdAt: Timestamp
}

/** matchInvitations/{invitationId} */
export interface MatchInvitation {
  id: string

  // Null until both players have selected a scenario.
  matchId: string | null

  fromUid: string
  toUid: string

  // Scenario selected by the challenger.
  fromScenarioId: string
  fromScenarioVersionId: string

  // Scenario selected by the recipient.
  toScenarioId: string | null
  toScenarioVersionId: string | null

  fromWantsRated?: boolean

  matchOrigin?: 'friend' | 'community'
  communityId?: string | null

  state: InvitationState

  createdAt: Timestamp
  expiresAt: Timestamp
  updatedAt: Timestamp
}

export interface CreateMatchInvitationRequest {
  toUid: string
  scenarioId: string
  scenarioVersionId: string
  wantsRated?: boolean
}

export interface MatchInvitationActionRequest {
  invitationId: string
}

export interface AcceptMatchInvitationRequest extends MatchInvitationActionRequest {
  scenarioId: string
  scenarioVersionId: string
  wantsRated?: boolean
}

export interface MatchInvitationResponse {
  invitationId: string
  matchId: string | null
  state: InvitationState
}

/** recordingShares/{shareId} — a run recording the owner chose to publish. */
export interface RecordingShare {
  id: string
  ownerUid: string
  runId: string
  scenarioId: string
  mediaAssetId: string
  caption: string
  visibility: Visibility
  createdAt: Timestamp
}

/**
 * scoreShares/{shareId} -- a run's result, sent to friends from the results screen.
 *
 * The title and score are copied from the scenario and run when it is sent, so a recipient
 * sees them without reading a scenario that may be private. The rules check the copied score
 * against the run itself, so it cannot be inflated.
 */
export interface ScoreShare {
  id: string
  ownerUid: string
  runId: string
  scenarioId: string
  scenarioTitle: string
  finalScore: number
  message: string
  recipientUids: string[]
  createdAt: Timestamp
}

/** importJobs/{jobId} — sheet music image, MusicXML and MIDI ingestion. */
export interface ImportJob {
  id: string
  ownerUid: string
  source: ImportSource
  /** A MediaAsset id, or '' when the file was sent straight to the parser and never stored. */
  sourceAssetId: string
  state: JobState
  /** Set once the job produces a draft scenario. */
  scenarioId: string | null
  error: string | null
  createdAt: Timestamp
  completedAt: Timestamp | null
  /** The uploaded file's name, for the progress and error messages. */
  fileName?: string
  /** 1 for a first try; a retry is a new job with the next number. */
  attempt?: number
  /** The job this one retries, or null. */
  retryOf?: string | null
  /** 0-1, written by the worker as pages are processed. */
  progress?: number
  /** What a sheet_image job read off the page, once it succeeds. */
  result?: SheetImportResult | null
}

/** A sheet_image import's output: a chart for the editor to open as an unsaved draft. */
export interface SheetImportResult {
  chart: NoteChart
  /** Indices into the chart's first part of notes the parser was unsure of. */
  flaggedNoteIndices: number[]
  /** Fallbacks taken and anything else worth telling the author. */
  warnings: string[]
  pageCount: number
}

/** _schema/meta — written by the init script so runs are traceable. */
export interface SchemaMeta {
  schemaVersion: number
  collections: string[]
  initializedAt: Timestamp
  initializedBy: string
}

export interface SessionPlayer {
  uid: string
  displayName: string
  elo: number
  isReady: boolean
  connected: boolean
  reconnectUntilMs: number | null
  score: number
  beatsHit: number
}

export interface SessionSnapshot {
  id: string
  state: 'lobby' | 'in_progress' | 'complete' | 'abandoned'
  protocolVersion: string
  instrument: Instrument
  scenarioId: string
  scenarioVersionId: string
  scenarioTitle: string
  scenarioDifficulty: number
  difficultySource: 'author' | 'crowd'
  inputSource: 'demo'
  serverSequence: number
  yourLastSequence: number
  serverTimeMs: number
  startedAtMs: number | null
  durationMs: number
  beatMs: number
  totalBeats: number
  participants: SessionPlayer[]
  messages: { id: number; uid: string; text: string; atMs: number }[]
  finalizing: boolean
  completionReason: string | null
  ratingEvents: (Omit<RatingEvent, 'appliedAt'> & { appliedAt: string })[]
  isRated?: boolean
  winnerUid?: string | null
  forfeitingUid?: string | null
}

export interface SessionEvent {
  eventId: string
  sequence: number
  kind: 'ready' | 'demo_hit' | 'emote' | 'resign'
  phrase?: (typeof PRESET_MESSAGES)[number]['id']
}

export interface SessionReply {
  type: 'snapshot'
  disposition: 'snapshot' | 'accepted' | 'duplicate' | 'rejected'
  eventId: string | null
  error: string | null
  snapshot: SessionSnapshot
}
