from typing import Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

from app.schemas import ApiModel

from app.dependencies import CurrentUserDep
from app.firebase import firestore, get_firestore_client
from app.services.community_membership import remove_membership, require_membership

KNOCK = "community_knock_request"
INVITATION = "community_invitation_request"
BANISHMENT = "community_ban"

class MemberRoleUpdate(BaseModel):
    role: Literal["member", "moderator"]

class CommunityCreate(ApiModel):
    name: str = Field(min_length=3, max_length=40)
    description: str = Field(min_length=1)
    community_icon: str = Field(min_length=1)
    is_public: bool

RequestAction = Literal["accept", "decline", "cancel"]
router = APIRouter(prefix="/communities", tags=["communities"])
db = get_firestore_client()

def _notify(tx, request_ref, recipient_uid, sender_uid, notification_type, *, community_name=None):
    notification_ref = db.collection("notifications").document()
    tx.create(notification_ref, {
        "notifiedUid": recipient_uid,
        "notifierUid": sender_uid,
        "notificationType": notification_type,
        **({"communityName": community_name} if community_name else {}),
        "requestId": request_ref.id,
        "read": False,
        "createdAt": firestore.SERVER_TIMESTAMP,
    })

def _require_social_access(profile):
    if not profile.exists or profile.to_dict().get("isSocialRestricted", False):
        raise HTTPException(403, "Community participation is restricted")


def _add_member(tx, community_ref, uid: str, *, owner=False) -> None:
    community_id = community_ref.id
    member_ref = community_ref.collection("members").document(uid)
    user_ref = db.collection("users").document(uid)
    public_ref = db.collection("publicProfile").document(uid)

    if not owner:
        request = community_ref.collection("requests").document(f"{community_id}_{uid}").get(transaction=tx)
        if request.exists and request.to_dict().get("requestType") == BANISHMENT:
            raise HTTPException(403, "This user is banned from the community")

    user = user_ref.get(transaction=tx)
    _require_social_access(user)
    public_profile = public_ref.get(transaction=tx)
    if (
        not user.exists
        or user.to_dict().get("isProfilePublic") is not True
        or not public_profile.exists
    ):
        raise HTTPException(403, "A public profile is required to join")

    profile = public_profile.to_dict()
    tx.create(member_ref, {
        "uid": uid,
        "communityId": community_id,
        "userDisplayName": profile.get("displayName") or profile.get("username") or "Member",
        "role": "owner" if owner else "member",
        "joinedAt": firestore.SERVER_TIMESTAMP,
    })
    addition = {"communities": firestore.ArrayUnion([community_id])}
    tx.update(user_ref, addition)
    tx.update(public_ref, addition)
    if not owner:
        tx.update(community_ref, {"memberCount": firestore.Increment(1)})

@firestore.transactional
def _join_public_community(tx, community_id: str, uid: str) -> None:
    community_ref = db.collection("communities").document(community_id)
    member_ref = community_ref.collection("members").document(uid)

    community = community_ref.get(transaction=tx)
    if not community.exists or community.to_dict().get("deleting"):
        raise HTTPException(404, "Community not found")

    member = member_ref.get(transaction=tx)
    if member.exists:
        return  # A retry after a successful join is already complete.

    if community.to_dict().get("isPublic") is not True:
        raise HTTPException(403, "This community requires an approved request")

    _add_member(tx=tx, community_ref=community_ref, uid=uid)

@router.post("/{community_id}/join", status_code=204)
def join_community(community_id: str, user: CurrentUserDep) -> Response:
    _join_public_community(db.transaction(), community_id, user.uid)
    return Response(status_code=204)



@firestore.transactional
def _send_request(tx, community_id: str, actor_uid: str, outsider_uid: str) -> None:
    community_ref = db.collection("communities").document(community_id)
    request_ref = community_ref.collection("requests").document(f"{community_id}_{outsider_uid}")
    _require_social_access(db.collection("users").document(actor_uid).get(transaction=tx))
    is_knock = actor_uid == outsider_uid

    if is_knock:
        community = community_ref.get(transaction=tx)
        if not community.exists or community.to_dict().get("deleting"):
            raise HTTPException(404, "Community not found")
        if community.to_dict().get("isPublic") is True:
            raise HTTPException(409, "Use Join for a public community")
    else:
        require_membership(db, community_id, actor_uid, transaction=tx)

    member_ref = community_ref.collection("members").document(outsider_uid)
    if member_ref.get(transaction=tx).exists:
        raise HTTPException(409, "This user is already a member")

    profile_ref = db.collection("publicProfile").document(outsider_uid)
    if not profile_ref.get(transaction=tx).exists:
        raise HTTPException(404, "Public profile not found")

    previous = request_ref.get(transaction=tx)
    if previous.exists and previous.to_dict().get("status") not in {"declined", "canceled"}:
        raise HTTPException(409, "This request cannot be reopened")

    tx.set(request_ref, {"outsiderUid": outsider_uid, "memberUid": None if is_knock else actor_uid, "requestType": KNOCK if is_knock else INVITATION, "status": "pending", "createdAt": firestore.SERVER_TIMESTAMP,})
    if not is_knock:
        _notify(tx, request_ref, outsider_uid, actor_uid, "community_invitation_request_sent")

@router.post("/{community_id}/requests/{outsider_uid}", status_code=204)
def send_request(community_id: str, outsider_uid: str, user: CurrentUserDep) -> Response:
    _send_request(db.transaction(), community_id, user.uid, outsider_uid)
    return Response(status_code=204)



@firestore.transactional
def _resolve_request(tx, community_id: str, actor_uid: str, outsider_uid: str, action: RequestAction) -> None:
    community_ref = db.collection("communities").document(community_id)
    request_ref = community_ref.collection("requests").document(f"{community_id}_{outsider_uid}")

    snapshot = request_ref.get(transaction=tx)
    if not snapshot.exists:
        raise HTTPException(404, "Request not found")

    request = snapshot.to_dict()
    if request.get("outsiderUid") != outsider_uid:
        raise HTTPException(404, "Request not found")

    kind = request.get("requestType")
    if action == "cancel":
        if kind != KNOCK or actor_uid != outsider_uid:
            raise HTTPException(403, "Only the applicant can cancel a knock")
    elif kind == KNOCK:
        community, reviewer = require_membership(db, community_id, actor_uid, transaction=tx)
        if community["ownerUid"] != actor_uid and reviewer["role"] != "moderator":
            raise HTTPException(403, "Only owners and moderators can review knocks")
    elif kind == INVITATION:
        if actor_uid != outsider_uid:
            raise HTTPException(403, "Only the invited user can respond")
    else:
        raise HTTPException(409, "Unknown request type")

    if request.get("status") != "pending":
        raise HTTPException(409, "This request is no longer pending")

    if action == "accept":
        if kind == INVITATION:
            # An invitation is valid while its sender is still a member.
            inviter_uid = request.get("memberUid")
            if not isinstance(inviter_uid, str) or not inviter_uid:
                raise HTTPException(409, "This invitation has no sender")
            require_membership(db, community_id, inviter_uid, transaction=tx)

        member_ref = community_ref.collection("members").document(outsider_uid)
        if member_ref.get(transaction=tx).exists:
            raise HTTPException(409, "This user is already a member")
        _add_member(tx, community_ref, outsider_uid)

    status = {"accept": "accepted", "decline": "declined", "cancel": "canceled"}[action]
    changes = {"status": status}
    if kind == KNOCK and action in {"accept", "decline"}:
        changes["memberUid"] = actor_uid
        _notify(tx, request_ref, outsider_uid, actor_uid, f"community_knock_request_{status}")
    tx.update(request_ref, changes)


@router.post("/{community_id}/requests/{outsider_uid}/{action}", status_code=204)
def resolve_request(community_id: str, outsider_uid: str, action: RequestAction, user: CurrentUserDep) -> Response:
    _resolve_request(db.transaction(), community_id, user.uid, outsider_uid, action)
    return Response(status_code=204)



@firestore.transactional
def _leave_community(tx, community_id: str, uid: str) -> None:
    community_ref = db.collection("communities").document(community_id)
    member_ref = community_ref.collection("members").document(uid)
    user_ref = db.collection("users").document(uid)
    public_ref = db.collection("publicProfile").document(uid)

    community = community_ref.get(transaction=tx)
    if not community.exists or community.to_dict().get("deleting"):
        raise HTTPException(404, "Community not found")
    if community.to_dict()["ownerUid"] == uid:
        raise HTTPException(409, "Transfer ownership or delete the community before leaving")

    if not member_ref.get(transaction=tx).exists:
        return

    user = user_ref.get(transaction=tx)
    public_profile = public_ref.get(transaction=tx)

    remove_membership(tx, community_ref, member_ref, True)

    removal = {"communities": firestore.ArrayRemove([community_id])}
    if user.exists:
        tx.update(user_ref, removal)
    if public_profile.exists:
        tx.update(public_ref, removal)

@router.delete("/{community_id}/leave", status_code=204)
def leave_community(community_id: str, user: CurrentUserDep) -> Response:
    _leave_community(db.transaction(), community_id, user.uid)
    return Response(status_code=204)



@firestore.transactional
def _ban_community_member(tx, community_id, actor_uid, target_uid):
    community, actor = require_membership(db, community_id, actor_uid, transaction=tx)
    is_owner = community["ownerUid"] == actor_uid
    if not is_owner and not (actor["role"] == "moderator" and community.get("moderatorsCanBanMembers") is True):
        raise HTTPException(403, "You cannot ban members in this community")
    if target_uid == community["ownerUid"]:
        raise HTTPException(400, "The owner cannot be banned from their community")

    community_ref = db.collection("communities").document(community_id)
    member_ref = community_ref.collection("members").document(target_uid)
    request_ref = community_ref.collection("requests").document(f"{community_id}_{target_uid}")
    
    target = member_ref.get(transaction=tx)
    if not is_owner and target.exists and target.to_dict().get("role") != "member":
        raise HTTPException(403, "Moderators can only ban general members")
    if not target.exists:
        previous = request_ref.get(transaction=tx)
        if previous.exists and previous.to_dict().get("requestType") == BANISHMENT:
            return
        raise HTTPException(404, "Member not found")

    removal = {"communities": firestore.ArrayRemove([community_id])}
    profiles = [
        db.collection(collection).document(target_uid)
        for collection in ("users", "publicProfile")
    ]
    existing_profiles = [ref for ref in profiles if ref.get(transaction=tx).exists]
    for ref in existing_profiles:
        tx.update(ref, removal)
    tx.delete(member_ref)
    tx.update(community_ref, {"memberCount": firestore.Increment(-1)})
    tx.set(request_ref, {
        "outsiderUid": target_uid,
        "memberUid": actor_uid,
        "requestType": BANISHMENT,
        "status": "blocked",
        "createdAt": firestore.SERVER_TIMESTAMP,
    })
    _notify(tx, request_ref, target_uid, actor_uid, "community_ban_sent", community_name=community.get("name"))

@router.put("/{community_id}/bans/{target_uid}", status_code=204)
def ban_community_member(community_id: str, target_uid: str, user: CurrentUserDep) -> Response:
    _ban_community_member(db.transaction(), community_id, actor_uid=user.uid, target_uid=target_uid)
    return Response(status_code=204)



@firestore.transactional
def _unban_community_member(tx, community_id, actor_uid, target_uid):
    community, actor = require_membership(db, community_id, actor_uid, transaction=tx)

    is_owner = community["ownerUid"] == actor_uid
    if not is_owner and not (actor["role"] == "moderator" and community.get("moderatorsCanBanMembers") is True):
        raise HTTPException(403, "You cannot unban members in this community")
    
    community_ref = db.collection("communities").document(community_id)
    request_ref = community_ref.collection("requests").document(f"{community_id}_{target_uid}")
    request = request_ref.get(transaction=tx)
    if not request.exists or request.to_dict().get("requestType") != BANISHMENT:
        raise HTTPException(404, "Community ban not found")

    tx.delete(request_ref)
    _notify(tx, request_ref, target_uid, actor_uid, "community_unban_sent", community_name=community.get("name"))


@router.put("/{community_id}/unban/{target_uid}", status_code=204)
def unban_community_member(community_id: str, target_uid: str, user: CurrentUserDep) -> Response:
    _unban_community_member(db.transaction(), community_id, actor_uid=user.uid, target_uid=target_uid)
    return Response(status_code=204)



@firestore.transactional
def _change_member_role(tx, community_id, actor_uid, target_uid, new_role):
    community, _ = require_membership(db, community_id, actor_uid, transaction=tx)

    if community["ownerUid"] != actor_uid:
        raise HTTPException(403, "Only the community owner can change roles")
    if target_uid == community["ownerUid"]:
        raise HTTPException(400, "The owner's role cannot be changed here")

    target_ref = (
        db.collection("communities").document(community_id)
        .collection("members").document(target_uid)
    )
    target = target_ref.get(transaction=tx)
    if not target.exists:
        raise HTTPException(404, "Member not found")

    tx.update(target_ref, {"role": new_role})

@router.patch("/{community_id}/members/{target_uid}", status_code=204)
def change_member_role(community_id: str, target_uid: str, payload: MemberRoleUpdate, user: CurrentUserDep) -> Response:
    _change_member_role(db.transaction(), community_id, user.uid, target_uid, payload.role)
    return Response(status_code=204)



@firestore.transactional
def _transfer_community_ownership(tx, community_id, actor_uid, target_uid):
    community, _ = require_membership(db, community_id, actor_uid, transaction=tx)

    if community["ownerUid"] != actor_uid:
        raise HTTPException(403, "Only the community owner can transfer ownership")
    if target_uid == community["ownerUid"]:
        raise HTTPException(400, "That user is already the owner of the community")

    target_community_ref = db.collection("communities").document(community_id)

    current_member_ref = (
        db.collection("communities").document(community_id)
        .collection("members").document(actor_uid)
    )
    
    target_member_ref = (
        db.collection("communities").document(community_id)
        .collection("members").document(target_uid)
    )

    current = current_member_ref.get(transaction=tx)
    if not current.exists:
        raise HTTPException(404, "Active member not found")
    target = target_member_ref.get(transaction=tx)
    if not target.exists:
        raise HTTPException(404, "Target member not found")

    tx.update(current_member_ref, {"role": 'moderator'})
    tx.update(target_member_ref, {"role": 'owner'})
    tx.update(target_community_ref, {"ownerUid": target_uid})

@router.patch("/{community_id}/transfer_ownership", status_code=204)
def transfer_community_ownership(community_id: str, target_uid: str, user: CurrentUserDep) -> Response:
    _transfer_community_ownership(db.transaction(), community_id, user.uid, target_uid)
    return Response(status_code=204)



@firestore.transactional
def _create_community(tx, uid: str, payload: CommunityCreate):
    name = payload.name.strip()
    community_id = name.lower().replace(" ", "_")
    if (len(name) < 3 or "/" in name or not payload.description.strip()
            or not payload.community_icon.strip() or
            (community_id.startswith("__") and community_id.endswith("__"))):
        raise HTTPException(422, "Invalid community name, icon, or description")
    ref = db.collection("communities").document(community_id)
    if ref.get(transaction=tx).exists:
        raise HTTPException(409, "A community with that name already exists")
    _add_member(tx, ref, uid, owner=True)
    tx.create(ref, {
        "id": community_id, "name": name, "communityIcon": payload.community_icon.strip(),
        "description": payload.description.strip(), "ownerUid": uid, "memberCount": 1,
        "moderatorsCanBanMembers": False, "membersCanEditPlaylists": False, "membersCanInviteNewMembers": False,
        "isPublic": payload.is_public, "createdAt": firestore.SERVER_TIMESTAMP,
    })
    visibility = "public" if payload.is_public else "private"
    tx.create(ref.collection("announcements").document(), {
        "announcerUid": uid, "announcementTitle": "Community Creation Information",
        "announcement": f"{name} is a {visibility} community. Customize it in Settings and manage roles in Members.",
        "announcementViewers": ["owner", "moderator"], "postedAt": firestore.SERVER_TIMESTAMP,
    })
    return community_id


@router.post("", status_code=201)
def create_community(payload: CommunityCreate, user: CurrentUserDep) -> str:
    return _create_community(db.transaction(), user.uid, payload)
