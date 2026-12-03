/**
 * User story #87, the database side: reports are filed only through the API,
 * and the reported player can never read who reported them.
 */
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'
import { describe, it } from 'vitest'

import { COLLECTIONS, newUserReport } from '../../src/lib/schema/collections.ts'
import {
  ALICE,
  aliceProfile,
  as,
  assertFails,
  assertSucceeds,
  BOB,
  path,
  seed,
  setupRulesEnv,
} from './env.ts'

const env = setupRulesEnv()

const ADMIN = 'admin-uid'
const REPORT = `${COLLECTIONS.userReports}/report-1`

/** Alice reported Bob. */
const aliceReportsBob = () =>
  newUserReport({
    id: 'report-1',
    reporterUid: ALICE,
    targetType: 'user',
    targetId: BOB,
    reason: 'harassment',
    description: 'Rude in match chat',
  })

async function seedReport() {
  await seed(env(), [
    [
      path.user(ADMIN),
      { ...aliceProfile({ uid: ADMIN, username: 'Admin', usernameLower: 'admin' }), role: 'admin' },
    ],
    [REPORT, aliceReportsBob()],
  ])
}

describe('user reports', () => {
  it('cannot be created by a client, even with a valid report about someone else', async () => {
    await assertFails(setDoc(doc(as(env(), ALICE), REPORT), aliceReportsBob()))
  })

  it('cannot be read by the reported player, so they never learn who reported them', async () => {
    await seedReport()
    const bob = as(env(), BOB)

    await assertFails(getDoc(doc(bob, REPORT)))
    await assertFails(
      getDocs(query(collection(bob, COLLECTIONS.userReports), where('targetId', '==', BOB))),
    )
  })

  it('can be read by the reporter, but not changed or withdrawn by them', async () => {
    await seedReport()
    const alice = as(env(), ALICE)

    await assertSucceeds(getDoc(doc(alice, REPORT)))
    await assertFails(updateDoc(doc(alice, REPORT), { state: 'dismissed' }))
    await assertFails(deleteDoc(doc(alice, REPORT)))
  })

  it('can be read and resolved by an admin', async () => {
    await seedReport()
    const admin = as(env(), ADMIN)

    await assertSucceeds(getDoc(doc(admin, REPORT)))
    await assertSucceeds(updateDoc(doc(admin, REPORT), { state: 'resolved' }))
  })

  it('cannot be read by anyone signed out', async () => {
    await seedReport()

    await assertFails(getDoc(doc(as(env(), null), REPORT)))
  })
})
