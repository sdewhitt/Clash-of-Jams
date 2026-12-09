/**
 * A player's own look for a scenario, kept in userSettings/{uid}/scenarioOverrides/{scenarioId}
 * so it follows them across sessions and devices. It never touches the scenario itself.
 */
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore'

import { db } from '@/lib/firebase'
import { NO_OVERRIDES, isDisplayMode, isValidColors } from '@/lib/scenarios/graphics'
import type { OverrideChoices } from '@/lib/scenarios/graphics'
import { scenarioOverridesPath } from '@/lib/schema/collections'
import type { ScenarioOverride } from '@/lib/schema/types'

function overrideRef(uid: string, scenarioId: string) {
  return doc(db, scenarioOverridesPath(uid), scenarioId)
}

/** The stored choices, read defensively: anything malformed defers to the creator. */
export function overrideChoicesFrom(
  data: Partial<ScenarioOverride> | null | undefined,
): OverrideChoices {
  if (!data) return { ...NO_OVERRIDES }
  return {
    showBackground: typeof data.showBackground === 'boolean' ? data.showBackground : null,
    ignoreScenarioColors:
      typeof data.ignoreScenarioColors === 'boolean' ? data.ignoreScenarioColors : null,
    colors: isValidColors(data.colors) ? { ...data.colors } : null,
    displayMode: isDisplayMode(data.displayMode) ? data.displayMode : null,
  }
}

export async function loadScenarioOverride(
  uid: string,
  scenarioId: string,
): Promise<OverrideChoices> {
  const snapshot = await getDoc(overrideRef(uid, scenarioId))
  return overrideChoicesFrom(snapshot.exists() ? (snapshot.data() as ScenarioOverride) : null)
}

export async function saveScenarioOverride(
  uid: string,
  scenarioId: string,
  choices: OverrideChoices,
): Promise<void> {
  await setDoc(overrideRef(uid, scenarioId), {
    uid,
    scenarioId,
    ...overrideChoicesFrom(choices),
    updatedAt: serverTimestamp(),
  })
}

/** Back to the creator's defaults: the document goes, so nothing is left to drift. */
export async function resetScenarioOverride(uid: string, scenarioId: string): Promise<void> {
  await deleteDoc(overrideRef(uid, scenarioId))
}
