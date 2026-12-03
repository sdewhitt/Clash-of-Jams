/**
 * Reporting another player (user story #87).
 *
 * Reports go through the backend: firestore.rules don't let the client write userReports,
 * so the API is what blocks self-reports and duplicate open reports.
 */
import { apiFetch } from '@/lib/api'
import type { ReportState } from '@/lib/schema/types'

/** Mirrors backend/app/schemas.py's ReportReason, in the order the form lists them. */
export const REPORT_REASONS = [
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate_speech', label: 'Hate speech' },
  { value: 'inappropriate_profile', label: 'Inappropriate name, picture or bio' },
  { value: 'cheating', label: 'Cheating' },
  { value: 'spam', label: 'Spam' },
  { value: 'other', label: 'Other' },
] as const

export type ReportReason = (typeof REPORT_REASONS)[number]['value']

/** Matches ReportCreate.description's max_length on the backend. */
export const REPORT_DESCRIPTION_MAX = 500

/** Mirrors backend/app/schemas.py's ReportReceipt; the timestamp arrives as an ISO string. */
export interface ReportReceipt {
  id: string
  targetUid: string
  reason: ReportReason
  state: ReportState
  createdAt: string
}

/** Only a signed-in player looking at someone else's profile may report it. */
export function canReport(viewerUid: string | null | undefined, targetUid: string | undefined) {
  return Boolean(viewerUid && targetUid && viewerUid !== targetUid)
}

export function submitReport(
  targetUid: string,
  reason: ReportReason,
  description: string,
): Promise<ReportReceipt> {
  return apiFetch<ReportReceipt>('/reports', {
    method: 'POST',
    body: JSON.stringify({ targetUid, reason, description }),
  })
}
