/**
 * User story #3, the database side: a restricted player keeps what they have but can't
 * create or join communities, post, publish or review; and nobody but an admin can change
 * a role or moderation flag, not even alongside a friends or communities update.
 */
import { deleteDoc, doc, setDoc, updateDoc } from 'firebase/firestore'
import { describe, it } from 'vitest'

import {
  COLLECTIONS,
  communityAnnouncementsPath,
  communityMembersPath,
  communityRequestsPath,
  newCommunity,
  newCommunityAnnouncement,
  newCommunityMembership,
  newCommunityRequest,
  newScenarioReview,
  scenarioReviewId,
} from '../../src/lib/schema/collections.ts'
import {
  ALICE,
  aliceProfile,
  as,
  assertFails,
  assertSucceeds,
  BOB,
  path,
  scenarioDoc,
  seed,
  setupRulesEnv,
} from './env.ts'

const env = setupRulesEnv()

const OPEN = 'open-club'
const CLOSED = 'closed-club'
const MINE = 'alices-club'
const community = (id: string) => `${COLLECTIONS.communities}/${id}`
const member = (communityId: string, uid: string) => `${communityMembersPath(communityId)}/${uid}`
const review = (scenarioId: string) =>
  `${COLLECTIONS.scenarioReviews}/${scenarioReviewId(scenarioId, ALICE)}`

/** Alice, restricted or not, owning one community; Bob owns two others. */
async function seedWorld(restricted: boolean) {
  await seed(env(), [
    [path.user(ALICE), aliceProfile({ isSocialRestricted: restricted })],
    [path.user(BOB), aliceProfile({ uid: BOB, username: 'Bob', usernameLower: 'bob' })],
    [community(OPEN), newCommunity({ id: OPEN, name: 'Open', communityIcon: 'x', ownerUid: BOB })],
    [
      community(CLOSED),
      newCommunity({
        id: CLOSED,
        name: 'Closed',
        communityIcon: 'x',
        ownerUid: BOB,
        isPublic: false,
      }),
    ],
    [
      community(MINE),
      newCommunity({ id: MINE, name: 'Mine', communityIcon: 'x', ownerUid: ALICE }),
    ],
    [
      member(MINE, ALICE),
      newCommunityMembership({
        uid: ALICE,
        userDisplayName: 'Alice',
        communityId: MINE,
        role: 'owner',
      }),
    ],
    [path.scenario('draft'), scenarioDoc('draft', ALICE, { visibility: 'private' })],
    [path.scenario('shown'), scenarioDoc('shown', ALICE, { visibility: 'public' })],
    [review('shown'), newScenarioReview({ scenarioId: 'shown', reviewerUid: ALICE, rating: 3 })],
  ])
}

/** Every social write the restriction covers, as Alice. */
function socialWrites() {
  const alice = as(env(), ALICE)
  return {
    createCommunity: () =>
      setDoc(
        doc(alice, community('new-club')),
        newCommunity({ id: 'new-club', name: 'New', communityIcon: 'x', ownerUid: ALICE }),
      ),
    joinCommunity: () =>
      setDoc(
        doc(alice, member(OPEN, ALICE)),
        newCommunityMembership({ uid: ALICE, userDisplayName: 'Alice', communityId: OPEN }),
      ),
    knock: () =>
      setDoc(
        doc(alice, `${communityRequestsPath(CLOSED)}/${CLOSED}_${ALICE}`),
        newCommunityRequest({
          memberUid: null,
          outsiderUid: ALICE,
          requestType: 'community_knock_request',
        }),
      ),
    announce: () =>
      setDoc(
        doc(alice, `${communityAnnouncementsPath(MINE)}/hello`),
        newCommunityAnnouncement({
          announcerUid: ALICE,
          announcementTitle: 'Hi',
          announcement: 'Welcome',
          announcementViewers: ['owner', 'moderator', 'member'],
        }),
      ),
    publishNew: () =>
      setDoc(
        doc(alice, path.scenario('fresh')),
        scenarioDoc('fresh', ALICE, { visibility: 'public' }),
      ),
    publishDraft: () => updateDoc(doc(alice, path.scenario('draft')), { visibility: 'public' }),
    review: () =>
      setDoc(
        doc(alice, review('scale')),
        newScenarioReview({ scenarioId: 'scale', reviewerUid: ALICE, rating: 5 }),
      ),
    editReview: () => updateDoc(doc(alice, review('shown')), { rating: 1 }),
  }
}

const SOCIAL_WRITES = [
  'createCommunity',
  'joinCommunity',
  'knock',
  'announce',
  'publishNew',
  'publishDraft',
  'review',
  'editReview',
] as const satisfies ReadonlyArray<keyof ReturnType<typeof socialWrites>>

describe('a restricted player', () => {
  it.each(SOCIAL_WRITES)('is refused: %s', async (write) => {
    await seedWorld(true)

    await assertFails(socialWrites()[write]())
  })

  it('can still save private and unlisted scenarios', async () => {
    await seedWorld(true)
    const alice = as(env(), ALICE)

    await assertSucceeds(
      setDoc(
        doc(alice, path.scenario('solo')),
        scenarioDoc('solo', ALICE, { visibility: 'private' }),
      ),
    )
    await assertSucceeds(updateDoc(doc(alice, path.scenario('draft')), { visibility: 'unlisted' }))
  })

  it('can take a public scenario down', async () => {
    await seedWorld(true)

    await assertSucceeds(
      updateDoc(doc(as(env(), ALICE), path.scenario('shown')), { visibility: 'private' }),
    )
  })

  it('must use the API to leave a community', async () => {
    await seedWorld(true)
    await seed(env(), [
      [
        member(OPEN, ALICE),
        newCommunityMembership({ uid: ALICE, userDisplayName: 'Alice', communityId: OPEN }),
      ],
    ])

    await assertFails(deleteDoc(doc(as(env(), ALICE), member(OPEN, ALICE))))
  })

  it('cannot lift their own restriction, even inside a communities update', async () => {
    await seedWorld(true)
    const alice = as(env(), ALICE)

    await assertFails(updateDoc(doc(alice, path.user(ALICE)), { isSocialRestricted: false }))
    await assertFails(
      updateDoc(doc(alice, path.user(ALICE)), { isSocialRestricted: false, communities: [OPEN] }),
    )
  })
})

describe('an unrestricted player', () => {
  it.each(['createCommunity', 'joinCommunity', 'knock'] as const)('must use the API for %s', async write => {
    await seedWorld(false)
    await assertFails(socialWrites()[write]())
  })

  it.each(['announce', 'publishNew', 'publishDraft', 'review', 'editReview'] as const)('is allowed: %s', async (write) => {
    await seedWorld(false)

    await assertSucceeds(socialWrites()[write]())
  })
})

describe('roles and moderation flags', () => {
  it.each([
    ['make themselves an admin', { role: 'admin' }],
    ['unban themselves', { isBanned: false }],
  ])('a player cannot %s, even alongside a friends change', async (_, change) => {
    await seedWorld(false)
    // Still signed in on a token from before the ban.
    await seed(env(), [[path.user(ALICE), aliceProfile({ isBanned: true })]])
    const alice = as(env(), ALICE)

    await assertFails(updateDoc(doc(alice, path.user(ALICE)), change))
    await assertFails(updateDoc(doc(alice, path.user(ALICE)), { ...change, friends: [BOB] }))
  })

  it('a player cannot restrict someone else through a friends change', async () => {
    await seedWorld(false)

    await assertFails(
      updateDoc(doc(as(env(), ALICE), path.user(BOB)), {
        isSocialRestricted: true,
        friends: [ALICE],
      }),
    )
  })

  it('a friends change on its own still works', async () => {
    await seedWorld(false)

    await assertSucceeds(updateDoc(doc(as(env(), ALICE), path.user(BOB)), { friends: [ALICE] }))
  })

  it('an admin can change them', async () => {
    await seedWorld(false)
    await seed(env(), [
      [
        path.user('admin-uid'),
        aliceProfile({
          uid: 'admin-uid',
          username: 'Admin',
          usernameLower: 'admin',
          role: 'admin',
        }),
      ],
    ])

    await assertSucceeds(
      updateDoc(doc(as(env(), 'admin-uid'), path.user(BOB)), { isSocialRestricted: true }),
    )
  })
})
