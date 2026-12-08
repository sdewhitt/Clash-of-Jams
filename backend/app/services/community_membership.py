from fastapi import HTTPException
from google.cloud.firestore_v1.base_query import FieldFilter

from app.firebase import firestore


def require_membership(db, community_id: str, uid: str, *, transaction=None):
    community_ref = db.collection("communities").document(community_id)
    community_snapshot = community_ref.get(transaction=transaction)
    member_snapshot = community_ref.collection("members").document(uid).get(transaction=transaction)

    if not community_snapshot.exists or not member_snapshot.exists:
        raise HTTPException(status_code=404, detail="Community not found")

    community = community_snapshot.to_dict()
    if community.get("deleting"):
        raise HTTPException(404, "Community not found")
    membership = member_snapshot.to_dict()
    if membership.get("uid") != uid:
        raise HTTPException(status_code=404, detail="Community not found")
    if membership.get("role") not in {"owner", "moderator", "member"}:
        raise HTTPException(status_code=404, detail="Community not found")

    return community, membership

def memberships_for_user(db, uid, transaction=None):
    query = db.collection_group("members").where(filter=FieldFilter("uid", "==", uid))
    for snapshot in query.stream(transaction=transaction):
        ref = snapshot.reference
        path = ref.path.split("/")
        if len(path) == 4 and path[0] == "communities" and ref.id == uid:
            yield ref


def remove_membership(tx, community_ref, member_ref, community_exists):
    tx.delete(member_ref)
    request_id = f"{community_ref.id}_{member_ref.id}"
    tx.delete(community_ref.collection("requests").document(request_id))
    if community_exists:
        tx.update(community_ref, {"memberCount": firestore.Increment(-1)})


@firestore.transactional
def make_profile_private(tx, db, uid):
    user_ref = db.collection("users").document(uid)
    user = user_ref.get(transaction=tx)
    if not user.exists:
        raise HTTPException(404, "User not found")
    owned = db.collection("communities").where(filter=FieldFilter("ownerUid", "==", uid))
    if next(owned.limit(1).stream(transaction=tx), None):
        raise HTTPException(409, "Transfer ownership or delete your communities first")

    memberships = []
    for member_ref in memberships_for_user(db, uid, tx):
        community_ref = member_ref.parent.parent
        memberships.append((community_ref, member_ref, community_ref.get(transaction=tx).exists))

    friend_refs = []
    for friend in user.to_dict().get("friends", []):
        if isinstance(friend, str) and friend and "/" not in friend:
            friend_refs.append(db.collection("users").document(friend))
            friend_refs.append(db.collection("publicProfile").document(friend))
    friends = []
    if friend_refs:
        friends = [snap.reference for snap in db.get_all(friend_refs, transaction=tx) if snap.exists]
    for community_ref, member_ref, exists in memberships:
        remove_membership(tx, community_ref, member_ref, exists)
    for ref in friends:
        tx.update(ref, {"friends": firestore.ArrayRemove([uid])})
    tx.update(user_ref, {"isProfilePublic": False, "friends": [], "communities": []})
    tx.delete(db.collection("publicProfile").document(uid))
