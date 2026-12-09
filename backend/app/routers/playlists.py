from datetime import UTC, datetime

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from google.cloud.firestore_v1.base_query import FieldFilter

from app.dependencies import CurrentUserDep
from app.firebase import firestore, get_firestore_client
from app.routers.history import _is_visible
from app.schemas import (
    Playlist,
    PlaylistAdd,
    PlaylistCreate,
    PlaylistDetail,
    PlaylistEntry,
    PlaylistReorder,
    PlaylistUpdate,
)
from app.services.community_membership import require_membership

router = APIRouter(prefix="/playlists", tags=["playlists"])
db = get_firestore_client()

MAX_SCENARIOS = 200

@firestore.transactional
def _create_playlist(tx, playlist_ref, uid: str, payload: PlaylistCreate) -> Playlist:
    owner_uid = uid

    if payload.community_id is not None:
        access = _community_access(payload.community_id, uid, tx)
        if not access["canEdit"]:
            raise HTTPException(403, "You cannot create playlists in this community")
        if payload.is_public:
            raise HTTPException(400, "Community playlists are members-only")

        owner_uid = None

    now = datetime.now(UTC)
    playlist = Playlist(
        id=playlist_ref.id,
        owner_uid=owner_uid,
        community_id=payload.community_id,
        name=payload.name,
        description=payload.description,
        is_public=payload.is_public,
        scenario_ids=[],
        created_at=now,
        updated_at=now,
    )
    tx.create(
        playlist_ref,
        playlist.model_dump(by_alias=True, exclude={"can_edit", "can_delete", "is_catalog", "community_name"}),
    )
    playlist.can_delete = owner_uid is not None or access["canDelete"]
    playlist.can_edit = True
    return playlist

@router.post("", response_model=Playlist, status_code=status.HTTP_201_CREATED)
def create_playlist(user: CurrentUserDep, payload: PlaylistCreate) -> Playlist:
    playlist_ref = db.collection("playlists").document()
    return _create_playlist(db.transaction(), playlist_ref, user.uid, payload)


@router.get("", response_model=list[Playlist])
def list_my_playlists(
    user: CurrentUserDep,
    community_id: Annotated[str | None, Query(alias="communityId", min_length=1, pattern=r"^[^/]+$")] = None,
    include_community: Annotated[bool, Query(alias="includeCommunity")] = False,
) -> list[Playlist]:
    collection = db.collection("playlists")
    playlists = []
    if community_id is None:
        own = collection.where(filter=FieldFilter("ownerUid", "==", user.uid)).stream()
        playlists.extend(Playlist.model_validate({**doc.to_dict(), "canEdit": True, "canDelete": True})
                         for doc in own if not doc.to_dict().get("communityId") and not doc.to_dict().get("isCatalog"))
        seen_ids = {p.id for p in playlists}
        catalog = collection.where(filter=FieldFilter("isCatalog", "==", True)).stream()
        for doc in catalog:
            data = doc.to_dict()
            if data.get("id", doc.id) not in seen_ids:
                playlists.append(Playlist.model_validate({**data, "canEdit": False, "canDelete": False, "isCatalog": True}))
    ids = [community_id] if community_id is not None else []
    if include_community and community_id is None:
        profile = db.collection("users").document(user.uid).get().to_dict() or {}
        ids = profile.get("communities", [])
    for cid in dict.fromkeys(ids):
        if not isinstance(cid, str) or not cid or "/" in cid:
            continue
        try:
            access = _community_access(cid, user.uid)
        except HTTPException as error:
            if community_id is not None or error.status_code != 404:
                raise
            continue
        docs = collection.where(filter=FieldFilter("communityId", "==", cid)).stream()
        playlists.extend(Playlist.model_validate({**doc.to_dict(), **access}) for doc in docs)
    return sorted(playlists, key=lambda item: item.name)


def _community_access(cid, uid, tx=None):
    community, member = require_membership(db, cid, uid, transaction=tx)
    manager = community["ownerUid"] == uid or member["role"] == "moderator"
    return {
        "communityName": community["name"],
        "canEdit": manager or (member["role"] == "member" and community.get("membersCanEditPlaylists") is True),
        "canDelete": manager,
    }


@router.get("/{playlist_id}")
def get_playlist(playlist_id: str, user:CurrentUserDep) -> PlaylistDetail:
    return _with_entries(_readable(playlist_id, user.uid), user.uid)


@router.patch("/{playlist_id}", response_model=Playlist)
def update_playlist(playlist_id: str, user: CurrentUserDep, payload: PlaylistUpdate) -> Playlist:
    return _update_playlist(db.transaction(), playlist_id, user.uid, payload)


@firestore.transactional
def _update_playlist(tx, playlist_id, uid, payload):
    playlist = _owned(playlist_id, uid, tx)
    if playlist.get("communityId") and payload.is_public:
        raise HTTPException(400, "Community playlists are members-only")
    changes = payload.model_dump(by_alias=True, exclude_none=True) # ignore what we're not updating
    changes["updatedAt"] = datetime.now(UTC)
    tx.update(db.collection("playlists").document(playlist_id), changes)
    return Playlist.model_validate({**playlist, **changes})


@router.delete("/{playlist_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_playlist(playlist_id: str, user: CurrentUserDep) -> None:
    return _delete_playlist(db.transaction(), playlist_id, user.uid)


@firestore.transactional
def _delete_playlist(tx, playlist_id, uid):
    playlist = _owned(playlist_id, uid, tx)
    if playlist.get("communityId") and not playlist["canDelete"]:
        raise HTTPException(403, "Only owners and moderators can delete community playlists")
    ref = db.collection("playlists").document(playlist_id)
    tx.delete(ref.collection("history").document("lastRemoval"))
    tx.delete(ref)


@router.post(
        "/{playlist_id}/scenarios",
        response_model=PlaylistDetail,
        status_code=status.HTTP_201_CREATED,
)
def add_scenario(playlist_id: str, user: CurrentUserDep, payload: PlaylistAdd) -> PlaylistDetail:
    return _with_entries(_add_scenario(db.transaction(), playlist_id, user.uid, payload), user.uid)


@firestore.transactional
def _add_scenario(tx, playlist_id, uid, payload):
    """add scenario at end of playlist"""
    playlist = _owned(playlist_id, uid, tx)
    scenario_id = payload.scenario_id
    if scenario_id in playlist["scenarioIds"]:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT, detail="Scenario is already in this playlist"
        )

    if len(playlist["scenarioIds"]) >= MAX_SCENARIOS:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A playlist can hold at most {MAX_SCENARIOS} scenarios",
        )

    # only playable scenarios can be added
    scenario = None
    if "/" not in scenario_id:
        snapshot = db.collection("scenarios").document(scenario_id).get(transaction=tx)
        scenario = snapshot.to_dict() if snapshot.exists else None
    if not _is_visible(scenario, uid):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scenario not found")

    return _save_order(tx, playlist, [*playlist["scenarioIds"], scenario_id])


@router.delete("/{playlist_id}/scenarios/{scenario_id}", response_model=PlaylistDetail)
def remove_scenario(playlist_id: str, scenario_id: str, user: CurrentUserDep) -> PlaylistDetail:
    return _with_entries(_remove_scenario(db.transaction(), playlist_id, user.uid, scenario_id), user.uid)


@firestore.transactional
def _remove_scenario(tx, playlist_id, uid, scenario_id):
    playlist = _owned(playlist_id, uid, tx)
    if scenario_id not in playlist["scenarioIds"]:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Scenario is not in this playlist"
        )

    remaining_scenarios = [scenario for scenario in playlist["scenarioIds"] if scenario != scenario_id]
    undo_ref = db.collection("playlists").document(playlist_id).collection("history").document("lastRemoval")
    tx.set(undo_ref, {"uid": uid, "scenarioId": scenario_id, "index": playlist["scenarioIds"].index(scenario_id)})
    return _save_order(tx, playlist, remaining_scenarios)


@router.post("/{playlist_id}/scenarios/{scenario_id}/restore", response_model=PlaylistDetail)
def restore_scenario(playlist_id: str, scenario_id: str, user: CurrentUserDep) -> PlaylistDetail:
    playlist = _restore_scenario(db.transaction(), playlist_id, user.uid, scenario_id)
    return _with_entries(playlist, user.uid)


@firestore.transactional
def _restore_scenario(tx, playlist_id, uid, scenario_id):
    playlist = _owned(playlist_id, uid, tx)
    undo_ref = db.collection("playlists").document(playlist_id).collection("history").document("lastRemoval")
    removal = undo_ref.get(transaction=tx).to_dict() or {}
    if removal.get("scenarioId") != scenario_id or removal.get("uid") != uid:
        raise HTTPException(409, "This removal can no longer be undone")
    order = list(playlist["scenarioIds"])
    if scenario_id in order:
        raise HTTPException(409, "This scenario is already in the playlist")
    if len(order) >= MAX_SCENARIOS:
        raise HTTPException(409, "The playlist is full")
    order.insert(removal["index"], scenario_id)
    tx.delete(undo_ref)
    return _save_order(tx, playlist, order)


@router.put("/{playlist_id}/scenarios", response_model=PlaylistDetail)
def reorder_playlist(playlist_id: str, user: CurrentUserDep, payload: PlaylistReorder) -> PlaylistDetail:
    return _with_entries(_reorder_playlist(db.transaction(), playlist_id, user.uid, payload), user.uid)


@firestore.transactional
def _reorder_playlist(tx, playlist_id, uid, payload):
    """reorder the playlist"""
    playlist = _owned(playlist_id, uid, tx)
    current = playlist["scenarioIds"]
    # a reorder should have additions or removals
    if len(payload.scenario_ids) != len(current) or set(payload.scenario_ids) != set(current):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The new order must contain exactly the playlist's scenarios",
        )
    return _save_order(tx, playlist, payload.scenario_ids)



def _readable(playlist_id: str, uid: str, tx=None) -> dict:
    snapshot = db.collection("playlists").document(playlist_id).get(transaction=tx)
    if snapshot.exists:
        playlist = snapshot.to_dict()
        if playlist.get("isCatalog"):
            return {**playlist, "canEdit": False, "canDelete": False, "isCatalog": True}
        if playlist.get("communityId"):
            return {**playlist, **_community_access(playlist["communityId"], uid, tx)}
        owner = playlist["ownerUid"] == uid
        if owner or playlist["isPublic"]:
            return {**playlist, "canEdit": owner, "canDelete": owner}
    raise HTTPException(404, "Playlist not found")


def _owned(playlist_id, uid, tx):
    playlist = _readable(playlist_id, uid, tx)
    if not playlist["canEdit"]:
        raise HTTPException(403, "You cannot edit this playlist")
    return playlist


def _save_order(tx, playlist, scenario_ids):
    changes = {"scenarioIds": scenario_ids, "updatedAt": datetime.now(UTC)}
    tx.update(db.collection("playlists").document(playlist["id"]), changes)
    return {**playlist, **changes}


def _with_entries(playlist: dict, uid: str) -> PlaylistDetail:
    """look up each scenario"""
    ids = [scenario_id for scenario_id in playlist["scenarioIds"] if "/" not in scenario_id]
    refs = [db.collection("scenarios").document(scenario_id) for scenario_id in ids]
    scenarios = {snap.id: snap.to_dict() for snap in db.get_all(refs) if snap.exists} if refs else {}

    entries = []
    for scenario_id in playlist["scenarioIds"]:
        scenario = scenarios.get(scenario_id)
        available = _is_visible(scenario, uid)
        entries.append(PlaylistEntry(
            scenario_id=scenario_id,
            title=scenario["title"] if available else None,
            available=available,
        ))
    return PlaylistDetail.model_validate({**playlist, "entries": entries})