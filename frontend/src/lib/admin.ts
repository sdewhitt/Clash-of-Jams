/**
 * Admin moderation (user story #3): the report queue, restrictions and bans.
 *
 * Every action goes through the backend's /admin routes, which check the admin role on the
 * sign-in token and record the action in moderationActions. These types mirror the
 * response models in backend/app/schemas.py; timestamps arrive as ISO strings.
 */
import { apiFetch } from '@/lib/api'
import type { ModerationAction, ReportState, UserProfile } from '@/lib/schema/types'
import type { ReportReason } from '@/lib/reports'

export interface AdminReport {
  id: string
  reporterUid: string
  reporterName: string
  reason: ReportReason
  description: string
  state: ReportState
  createdAt: string
}

export interface ReportedUser {
  uid: string
  name: string
  isBanned: boolean
  isSocialRestricted: boolean
  reports: AdminReport[]
}

export interface ModeratedUser {
  uid: string
  name: string
}

export interface ModerationRecord {
  id: string
  action: ModerationAction['action']
  moderatorUid: string
  moderatorName: string
  targetUid: string
  targetName: string
  reportId: string | null
  notes: string
  createdAt: string
}

export interface ModerationOverview {
  restricted: ModeratedUser[]
  banned: ModeratedUser[]
  history: ModerationRecord[]
}

export type UserModeration = 'restrict' | 'unrestrict' | 'ban' | 'unban'

/** Matches ModerationNote.notes' max_length on the backend. */
export const MODERATION_NOTES_MAX = 500

/** How each action reads in the dashboard's buttons and history. */
export const ACTION_LABELS: Record<ModerationAction['action'], string> = {
  warn: 'Warned',
  restrict_social: 'Restricted',
  unrestrict_social: 'Restriction lifted',
  ban: 'Banned',
  unban: 'Unbanned',
  unpublish: 'Unpublished',
  dismiss: 'Report dismissed',
}

export const RESTRICTED_NOTICE =
  'An admin has restricted your account from social features, so you can’t do this right now.'

/** Restricted players keep their friends and communities but can't post or create. */
export function isSocialRestricted(profile: UserProfile | null): boolean {
  return profile?.isSocialRestricted === true
}

export function fetchReportedUsers(): Promise<ReportedUser[]> {
  return apiFetch<ReportedUser[]>('/admin/reports')
}

export function fetchModeration(): Promise<ModerationOverview> {
  return apiFetch<ModerationOverview>('/admin/moderation')
}

export function dismissReport(reportId: string, notes = ''): Promise<ModerationRecord> {
  return apiFetch<ModerationRecord>(`/admin/reports/${encodeURIComponent(reportId)}/dismiss`, {
    method: 'POST',
    body: JSON.stringify({ notes }),
  })
}

export function moderateUser(
  uid: string,
  action: UserModeration,
  notes = '',
): Promise<ModerationRecord> {
  return apiFetch<ModerationRecord>(`/admin/users/${encodeURIComponent(uid)}/${action}`, {
    method: 'POST',
    body: JSON.stringify({ notes }),
  })
}
