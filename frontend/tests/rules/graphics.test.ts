/**
 * User stories #31 and #16: who may write a scenario's graphics, its background images, and
 * a player's own overrides.
 */
import { deleteDoc, doc, getDoc, setDoc, updateDoc, writeBatch } from 'firebase/firestore'
import { describe, it } from 'vitest'

import {
  newScenarioBackground,
  newScenarioOverride,
  scenarioBackgroundsPath,
  scenarioOverridesPath,
} from '../../src/lib/schema/collections.ts'
import type { ScenarioGraphics } from '../../src/lib/schema/types.ts'
import {
  ALICE,
  as,
  assertFails,
  assertSucceeds,
  BOB,
  path,
  scenarioDoc,
  seed,
  setupRulesEnv,
  versionDoc,
  versionPath,
} from './env.ts'

const env = setupRulesEnv()

const GRAPHICS: ScenarioGraphics = {
  backgroundId: 'bg1',
  colors: { background: '#0b1026', accent: '#5ec8ff', text: '#eef3ff' },
  displayMode: 'sheet',
}

const backgroundPath = (scenarioId: string, id: string) =>
  `${scenarioBackgroundsPath(scenarioId)}/${id}`

const overridePath = (uid: string, scenarioId: string) =>
  `${scenarioOverridesPath(uid)}/${scenarioId}`

function backgroundDoc(scenarioId: string, id: string, ownerUid = ALICE, dataUrl?: string) {
  return newScenarioBackground({
    id,
    scenarioId,
    ownerUid,
    dataUrl: dataUrl ?? 'data:image/webp;base64,UklGRg==',
    contentType: 'image/webp',
    width: 1920,
    height: 1080,
  })
}

async function seedScenario(visibility: 'private' | 'public' = 'public') {
  await seed(env(), [
    [
      path.scenario('s1'),
      scenarioDoc('s1', ALICE, { visibility, currentVersionId: 'v1', currentVersionNumber: 1 }),
    ],
    [versionPath('s1', 'v1'), versionDoc('s1', 'v1')],
  ])
}

describe('graphics on a version', () => {
  it('the author saves a version with graphics and its background in one batch', async () => {
    const db = as(env(), ALICE)
    const batch = writeBatch(db)
    batch.set(doc(db, path.scenario('s2')), {
      ...scenarioDoc('s2', ALICE, { visibility: 'public' }),
      currentVersionId: 'v1',
      currentVersionNumber: 1,
    })
    batch.set(doc(db, backgroundPath('s2', 'bg1')), backgroundDoc('s2', 'bg1'))
    batch.set(doc(db, versionPath('s2', 'v1')), { ...versionDoc('s2', 'v1'), graphics: GRAPHICS })
    await assertSucceeds(batch.commit())

    // Another player can read what they need to play it.
    const player = as(env(), BOB)
    await assertSucceeds(getDoc(doc(player, versionPath('s2', 'v1'))))
    await assertSucceeds(getDoc(doc(player, backgroundPath('s2', 'bg1'))))
  })

  it("only the author can write a scenario's graphics", async () => {
    await seedScenario()
    const mallory = as(env(), BOB)
    await assertFails(
      setDoc(doc(mallory, versionPath('s1', 'v2')), {
        ...versionDoc('s1', 'v2', BOB),
        versionNumber: 2,
        graphics: GRAPHICS,
      }),
    )
    await assertFails(
      setDoc(doc(mallory, backgroundPath('s1', 'bg1')), backgroundDoc('s1', 'bg1', BOB)),
    )
  })

  it('graphics on a saved version never change', async () => {
    await seed(env(), [
      [
        path.scenario('s1'),
        scenarioDoc('s1', ALICE, { currentVersionId: 'v1', currentVersionNumber: 1 }),
      ],
      [versionPath('s1', 'v1'), { ...versionDoc('s1', 'v1'), graphics: GRAPHICS }],
    ])
    const db = as(env(), ALICE)
    await assertFails(
      updateDoc(doc(db, versionPath('s1', 'v1')), {
        graphics: { ...GRAPHICS, displayMode: 'roll' },
      }),
    )
  })

  it.each([
    ['an invalid hex', { ...GRAPHICS, colors: { ...GRAPHICS.colors!, text: 'white' } }],
    ['an unknown display mode', { ...GRAPHICS, displayMode: 'falling' }],
    ['an extra field', { ...GRAPHICS, font: 'Comic Sans' }],
  ])('rejects graphics with %s', async (_label, graphics) => {
    await seedScenario()
    const db = as(env(), ALICE)
    await assertFails(
      setDoc(doc(db, versionPath('s1', 'v2')), {
        ...versionDoc('s1', 'v2'),
        versionNumber: 2,
        graphics,
      }),
    )
  })
})

describe('background images', () => {
  it('hides a private scenario background from other players', async () => {
    await seedScenario('private')
    await seed(env(), [
      [backgroundPath('s1', 'bg1'), { ...backgroundDoc('s1', 'bg1'), createdAt: new Date() }],
    ])
    await assertSucceeds(getDoc(doc(as(env(), ALICE), backgroundPath('s1', 'bg1'))))
    await assertFails(getDoc(doc(as(env(), BOB), backgroundPath('s1', 'bg1'))))
  })

  it('rejects an image over the document limit or of another type', async () => {
    await seedScenario()
    const db = as(env(), ALICE)
    const huge = 'data:image/webp;base64,' + 'A'.repeat(700_001)
    await assertFails(
      setDoc(doc(db, backgroundPath('s1', 'big')), backgroundDoc('s1', 'big', ALICE, huge)),
    )
    await assertFails(
      setDoc(
        doc(db, backgroundPath('s1', 'gif')),
        backgroundDoc('s1', 'gif', ALICE, 'data:image/gif;base64,R0lGOD=='),
      ),
    )
  })

  it('backgrounds are never rewritten, only removed by their author', async () => {
    await seedScenario()
    const db = as(env(), ALICE)
    await assertSucceeds(setDoc(doc(db, backgroundPath('s1', 'bg1')), backgroundDoc('s1', 'bg1')))
    await assertFails(updateDoc(doc(db, backgroundPath('s1', 'bg1')), { width: 10 }))
    await assertFails(deleteDoc(doc(as(env(), BOB), backgroundPath('s1', 'bg1'))))
    await assertSucceeds(deleteDoc(doc(db, backgroundPath('s1', 'bg1'))))
  })
})

describe('player overrides', () => {
  const override = (uid: string) => ({
    ...newScenarioOverride({ uid, scenarioId: 's1' }),
    showBackground: false,
    displayMode: 'roll' as const,
  })

  it('a player reads and writes only their own overrides', async () => {
    await seedScenario()
    const bob = as(env(), BOB)
    await assertSucceeds(setDoc(doc(bob, overridePath(BOB, 's1')), override(BOB)))
    await assertSucceeds(getDoc(doc(bob, overridePath(BOB, 's1'))))
    await assertSucceeds(deleteDoc(doc(bob, overridePath(BOB, 's1'))))
  })

  it("another user's override write or read is denied", async () => {
    await seedScenario()
    await assertSucceeds(setDoc(doc(as(env(), BOB), overridePath(BOB, 's1')), override(BOB)))
    const alice = as(env(), ALICE)
    await assertFails(setDoc(doc(alice, overridePath(BOB, 's1')), override(BOB)))
    await assertFails(getDoc(doc(alice, overridePath(BOB, 's1'))))
  })

  it('an override never changes the scenario, and must have the override shape', async () => {
    await seedScenario()
    const bob = as(env(), BOB)
    await assertFails(
      setDoc(doc(bob, overridePath(BOB, 's1')), {
        ...override(BOB),
        colors: { background: 'red' },
      }),
    )
    await assertFails(setDoc(doc(bob, overridePath(BOB, 's1')), { ...override(BOB), uid: ALICE }))
    await assertFails(updateDoc(doc(bob, versionPath('s1', 'v1')), { graphics: GRAPHICS }))
  })
})
