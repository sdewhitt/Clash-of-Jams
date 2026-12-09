def test_community_creation_and_owner_privacy_guard(client, fake_db, me):
    fake_db.put(f"users/{me}", {"isProfilePublic": True, "friends": ["friend"]})
    fake_db.put(f"publicProfile/{me}", {"displayName": "Band leader"})
    body = {"name": "Jazz Club", "communityIcon": "icon", "description": "Practice", "isPublic": False}
    result = client.post("/api/v1/communities", json=body)
    assert result.status_code == 201
    assert result.json() == "jazz_club"
    community = "communities/jazz_club"
    assert fake_db.data(community)["memberCount"] == 1
    assert fake_db.data(f"{community}/members/{me}")["role"] == "owner"
    assert len(fake_db.paths(f"{community}/announcements")) == 1
    assert client.post("/api/v1/communities", json=body).status_code == 409
    assert client.post("/api/v1/account/private-profile").status_code == 409
    assert fake_db.data(f"users/{me}")["friends"] == ["friend"]
    assert fake_db.data(f"publicProfile/{me}")["communities"] == ["jazz_club"]


def test_private_profile_revokes_membership_even_if_directory_is_stale(client, fake_db, me):
    fake_db.put(f"users/{me}", {"isProfilePublic": True, "communities": [], "friends": ["friend"]})
    fake_db.put("users/friend", {"friends": [me]})
    fake_db.put(f"publicProfile/{me}", {"communities": ["jazz"]})
    fake_db.put("communities/jazz", {"ownerUid": "owner", "memberCount": 2})
    member = f"communities/jazz/members/{me}"
    request = f"communities/jazz/requests/jazz_{me}"
    fake_db.put(member, {"uid": me, "role": "member"})
    fake_db.put(request, {"status": "accepted"})
    assert client.post("/api/v1/account/private-profile").status_code == 204
    assert fake_db.data(member) is None and fake_db.data(request) is None
    assert fake_db.data("communities/jazz")["memberCount"] == 1
    assert fake_db.data("users/friend")["friends"] == []
    assert fake_db.data(f"publicProfile/{me}") is None
    assert fake_db.data(f"users/{me}")["isProfilePublic"] is False


def test_social_restriction_is_checked_on_membership_writes(client, fake_db, me):
    profile = {"isProfilePublic": True, "isSocialRestricted": True}
    fake_db.put(f"users/{me}", profile)
    fake_db.put(f"publicProfile/{me}", {"displayName": "Alice"})
    for cid in ("open", "closed"):
        fake_db.put(f"communities/{cid}", {"ownerUid": "bob", "memberCount": 1, "isPublic": cid == "open"})
    base = "/api/v1/communities"
    knock = f"{base}/closed/requests/{me}"
    assert client.post(base, json={"name": "New", "communityIcon": "x", "description": "Test", "isPublic": True}).status_code == 403
    assert client.post(knock).status_code == 403
    assert client.post(f"{base}/open/join").status_code == 403
    profile["isSocialRestricted"] = False
    fake_db.put(f"users/{me}", profile)
    assert client.post(knock).status_code == 204
    assert client.post(f"{base}/open/join").status_code == 204
    fake_db.put(f"users/{me}", {**profile, "isSocialRestricted": True})
    assert client.delete(f"{base}/open/leave").status_code == 204
    fake_db.put("communities/closed/members/bob", {"uid": "bob", "role": "owner"})
    fake_db.put(f"communities/closed/requests/closed_{me}", {
        "outsiderUid": me, "memberUid": "bob", "requestType": "community_invitation_request", "status": "pending",
    })
    assert client.post(knock + "/accept").status_code == 403
    assert fake_db.data(f"communities/closed/members/{me}") is None


def test_owner_ban_removes_membership_once(client, fake_db, me):
    community = "communities/jazz"
    fake_db.put(community, {"name": "Jazz Club", "ownerUid": me, "memberCount": 2})
    fake_db.put(f"{community}/members/{me}", {"uid": me, "role": "owner"})
    fake_db.put(f"{community}/members/bob", {"uid": "bob", "role": "moderator"})
    for collection in ("users", "publicProfile"):
        fake_db.put(f"{collection}/bob", {"communities": ["jazz", "rock"]})

    bans = "/api/v1/communities/jazz/bans"
    assert client.put(f"{bans}/{me}").status_code == 400
    for _ in range(2):
        assert client.put(f"{bans}/bob").status_code == 204
    assert fake_db.data(community)["memberCount"] == 1
    assert fake_db.data(f"{community}/members/bob") is None
    notice, = fake_db.paths("notifications")
    assert fake_db.data(notice)["communityName"] == "Jazz Club"
    assert fake_db.data(f"{community}/requests/jazz_bob")["status"] == "blocked"
    for collection in ("users", "publicProfile"):
        assert fake_db.data(f"{collection}/bob")["communities"] == ["rock"]


def test_moderator_cannot_ban_and_banned_user_cannot_rejoin(client, fake_db, me):
    community = "communities/jazz"
    fake_db.put(community, {"ownerUid": "bob", "isPublic": True, "memberCount": 2})
    fake_db.put(f"{community}/members/{me}", {"uid": me, "role": "moderator"})
    base = "/api/v1/communities/jazz"
    assert client.put(f"{base}/bans/bob").status_code == 403

    fake_db.put("communities/rock", {"ownerUid": "bob", "isPublic": True, "memberCount": 1})
    fake_db.put(f"communities/rock/requests/rock_{me}", {"requestType": "community_ban", "status": "blocked"})
    fake_db.put(f"users/{me}", {"isProfilePublic": True})
    fake_db.put(f"publicProfile/{me}", {"displayName": "Alice"})
    assert client.post("/api/v1/communities/rock/join").status_code == 403
    assert fake_db.data(f"communities/rock/members/{me}") is None


def test_unban_checks_owner_and_deletes_only_the_ban(client, fake_db, me):
    community = "communities/jazz"
    member = f"{community}/members/{me}"
    request = f"{community}/requests/jazz_bob"
    endpoint = "/api/v1/communities/jazz/unban/bob"
    fake_db.put(community, {"ownerUid": "alice", "memberCount": 1})
    fake_db.put(member, {"uid": me, "role": "moderator"})
    ban = {"outsiderUid": "bob", "requestType": "community_ban", "status": "blocked"}
    fake_db.put(request, ban)
    assert client.put(endpoint).status_code == 403
    assert fake_db.data(request) == ban

    fake_db.put(community, {"name": "Jazz Club", "ownerUid": me, "memberCount": 1})
    fake_db.put(member, {"uid": me, "role": "owner"})
    assert client.put(endpoint).status_code == 204
    assert fake_db.data(request) is None
    assert fake_db.data(f"{community}/members/bob") is None
    assert fake_db.data(community)["memberCount"] == 1
    assert client.put(endpoint).status_code == 404

    invitation = {"outsiderUid": "bob", "requestType": "community_invitation_request", "status": "pending"}
    fake_db.put(request, invitation)
    assert client.put(endpoint).status_code == 404
    assert fake_db.data(request) == invitation
    notices = fake_db.paths("notifications")
    assert len(notices) == 1
    assert fake_db.data(notices[0])["communityName"] == "Jazz Club"
    assert fake_db.data(notices[0])["notifiedUid"] == "bob"


def test_moderator_bans_require_permission_and_member_target(client, fake_db, me):
    base = "/api/v1/communities/jazz/bans"
    community = {"ownerUid": "owner", "memberCount": 4}
    fake_db.put("communities/jazz", community)
    for uid, role in ((me, "moderator"), ("peer", "moderator"), ("bob", "member")):
        fake_db.put(f"communities/jazz/members/{uid}", {"uid": uid, "role": role})
    assert client.put(f"{base}/bob").status_code == 403
    fake_db.put("communities/jazz", {**community, "moderatorsCanBanMembers": True})
    assert client.put(f"{base}/peer").status_code == 403
    assert client.put(f"{base}/bob").status_code == 204
