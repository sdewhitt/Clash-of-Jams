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
