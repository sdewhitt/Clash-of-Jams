"""Community join, knock, invitation, leave and role-change rules (story #85 coverage).

Each test names the rule it checks; the happy paths live in test_community_permissions.py.
"""

import pytest

BASE = "/api/v1/communities"
KNOCK = "community_knock_request"
INVITATION = "community_invitation_request"
BAN = "community_ban"


def add_user(fake_db, uid, *, public=True, name=None):
    fake_db.put(f"users/{uid}", {"isProfilePublic": public})
    if public:
        fake_db.put(f"publicProfile/{uid}", {"displayName": name or uid.title()})


def add_community(fake_db, cid="jazz", *, owner="bob", public=False, members=()):
    fake_db.put(
        f"communities/{cid}",
        {"ownerUid": owner, "isPublic": public, "memberCount": 1 + len(members)},
    )
    fake_db.put(f"communities/{cid}/members/{owner}", {"uid": owner, "role": "owner"})
    for uid, role in members:
        fake_db.put(f"communities/{cid}/members/{uid}", {"uid": uid, "role": role})


def add_request(fake_db, outsider, *, kind, cid="jazz", status="pending", sender=None):
    fake_db.put(
        f"communities/{cid}/requests/{cid}_{outsider}",
        {"outsiderUid": outsider, "memberUid": sender, "requestType": kind, "status": status},
    )


def request_doc(fake_db, outsider, cid="jazz"):
    return fake_db.data(f"communities/{cid}/requests/{cid}_{outsider}")


def is_member(fake_db, uid, cid="jazz"):
    return fake_db.data(f"communities/{cid}/members/{uid}") is not None


class TestJoin:
    def test_joining_a_public_community_adds_the_member(self, client, fake_db, me):
        add_user(fake_db, me, name="Alice")
        add_community(fake_db, public=True)

        assert client.post(f"{BASE}/jazz/join").status_code == 204
        assert fake_db.data(f"communities/jazz/members/{me}")["userDisplayName"] == "Alice"
        assert fake_db.data("communities/jazz")["memberCount"] == 2
        # A retry after a successful join changes nothing.
        assert client.post(f"{BASE}/jazz/join").status_code == 204
        assert fake_db.data("communities/jazz")["memberCount"] == 2

    @pytest.mark.parametrize("community", [None, {"ownerUid": "bob", "deleting": True}])
    def test_a_missing_or_deleting_community_is_not_found(self, client, fake_db, me, community):
        add_user(fake_db, me)
        if community:
            fake_db.put("communities/jazz", community)

        assert client.post(f"{BASE}/jazz/join").status_code == 404

    def test_a_private_community_needs_an_approved_request(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db, public=False)

        assert client.post(f"{BASE}/jazz/join").status_code == 403
        assert not is_member(fake_db, me)

    def test_a_banned_user_cannot_join(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db, public=True)
        add_request(fake_db, me, kind=BAN, status="blocked", sender="bob")

        response = client.post(f"{BASE}/jazz/join")

        assert response.status_code == 403
        assert response.json()["detail"] == "This user is banned from the community"

    def test_joining_needs_a_public_profile(self, client, fake_db, me):
        add_user(fake_db, me, public=False)
        add_community(fake_db, public=True)

        response = client.post(f"{BASE}/jazz/join")

        assert response.status_code == 403
        assert response.json()["detail"] == "A public profile is required to join"


class TestKnock:
    def test_knocking_on_a_private_community_opens_a_pending_request(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db)

        assert client.post(f"{BASE}/jazz/requests/{me}").status_code == 204
        request = request_doc(fake_db, me)
        assert request["requestType"] == KNOCK
        assert request["status"] == "pending"
        assert request["memberUid"] is None
        # A knock does not notify anyone directly.
        assert fake_db.paths("notifications") == []

    def test_knocking_on_a_missing_community_is_not_found(self, client, fake_db, me):
        add_user(fake_db, me)

        assert client.post(f"{BASE}/jazz/requests/{me}").status_code == 404

    def test_a_public_community_is_joined_not_knocked(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db, public=True)

        assert client.post(f"{BASE}/jazz/requests/{me}").status_code == 409

    def test_a_member_cannot_knock(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db, members=[(me, "member")])

        response = client.post(f"{BASE}/jazz/requests/{me}")

        assert response.status_code == 409
        assert response.json()["detail"] == "This user is already a member"

    def test_knocking_needs_a_public_profile(self, client, fake_db, me):
        add_user(fake_db, me, public=False)
        add_community(fake_db)

        assert client.post(f"{BASE}/jazz/requests/{me}").status_code == 404

    @pytest.mark.parametrize("status", ["pending", "accepted"])
    def test_an_open_or_accepted_request_cannot_be_reopened(self, client, fake_db, me, status):
        add_user(fake_db, me)
        add_community(fake_db)
        add_request(fake_db, me, kind=KNOCK, status=status)

        assert client.post(f"{BASE}/jazz/requests/{me}").status_code == 409

    @pytest.mark.parametrize("status", ["declined", "canceled"])
    def test_a_closed_request_can_be_reopened(self, client, fake_db, me, status):
        add_user(fake_db, me)
        add_community(fake_db)
        add_request(fake_db, me, kind=KNOCK, status=status)

        assert client.post(f"{BASE}/jazz/requests/{me}").status_code == 204
        assert request_doc(fake_db, me)["status"] == "pending"


class TestInvite:
    def test_a_member_invites_an_outsider_and_notifies_them(self, client, fake_db, me):
        add_user(fake_db, me)
        add_user(fake_db, "carol")
        add_community(fake_db, members=[(me, "member")])

        assert client.post(f"{BASE}/jazz/requests/carol").status_code == 204
        request = request_doc(fake_db, "carol")
        assert request["requestType"] == INVITATION
        assert request["memberUid"] == me
        [notice] = [fake_db.data(path) for path in fake_db.paths("notifications")]
        assert notice["notifiedUid"] == "carol"
        assert notice["notificationType"] == "community_invitation_request_sent"

    def test_only_members_can_invite(self, client, fake_db, me):
        add_user(fake_db, me)
        add_user(fake_db, "carol")
        add_community(fake_db)

        assert client.post(f"{BASE}/jazz/requests/carol").status_code == 404
        assert request_doc(fake_db, "carol") is None

    def test_an_existing_member_cannot_be_invited(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db, members=[(me, "member"), ("carol", "member")])

        assert client.post(f"{BASE}/jazz/requests/carol").status_code == 409


class TestResolve:
    def resolve(self, client, outsider, action):
        return client.post(f"{BASE}/jazz/requests/{outsider}/{action}")

    def test_a_missing_request_is_not_found(self, client, fake_db, me):
        add_community(fake_db, owner=me)

        assert self.resolve(client, "carol", "accept").status_code == 404

    def test_a_request_for_someone_else_is_not_found(self, client, fake_db, me):
        add_community(fake_db, owner=me)
        fake_db.put("communities/jazz/requests/jazz_carol", {"outsiderUid": "dave"})

        assert self.resolve(client, "carol", "accept").status_code == 404

    def test_the_owner_accepts_a_knock_and_the_applicant_is_told(self, client, fake_db, me):
        add_user(fake_db, "carol")
        add_community(fake_db, owner=me)
        add_request(fake_db, "carol", kind=KNOCK)

        assert self.resolve(client, "carol", "accept").status_code == 204
        assert is_member(fake_db, "carol")
        assert request_doc(fake_db, "carol")["status"] == "accepted"
        assert request_doc(fake_db, "carol")["memberUid"] == me
        [notice] = [fake_db.data(path) for path in fake_db.paths("notifications")]
        assert notice["notificationType"] == "community_knock_request_accepted"

    def test_a_moderator_declines_a_knock(self, client, fake_db, me):
        add_user(fake_db, "carol")
        add_community(fake_db, members=[(me, "moderator")])
        add_request(fake_db, "carol", kind=KNOCK)

        assert self.resolve(client, "carol", "decline").status_code == 204
        assert not is_member(fake_db, "carol")
        assert request_doc(fake_db, "carol")["status"] == "declined"

    def test_a_general_member_cannot_review_a_knock(self, client, fake_db, me):
        add_community(fake_db, members=[(me, "member")])
        add_request(fake_db, "carol", kind=KNOCK)

        assert self.resolve(client, "carol", "accept").status_code == 403
        assert request_doc(fake_db, "carol")["status"] == "pending"

    def test_the_applicant_cancels_their_knock(self, client, fake_db, me):
        add_community(fake_db)
        add_request(fake_db, me, kind=KNOCK)

        assert self.resolve(client, me, "cancel").status_code == 204
        assert request_doc(fake_db, me)["status"] == "canceled"
        assert fake_db.paths("notifications") == []

    def test_only_the_applicant_can_cancel(self, client, fake_db, me):
        add_community(fake_db, owner=me)
        add_request(fake_db, "carol", kind=KNOCK)

        assert self.resolve(client, "carol", "cancel").status_code == 403

    def test_an_invitation_cannot_be_canceled(self, client, fake_db, me):
        add_community(fake_db)
        add_request(fake_db, me, kind=INVITATION, sender="bob")

        assert self.resolve(client, me, "cancel").status_code == 403

    def test_the_invited_user_accepts(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db)
        add_request(fake_db, me, kind=INVITATION, sender="bob")

        assert self.resolve(client, me, "accept").status_code == 204
        assert is_member(fake_db, me)
        assert request_doc(fake_db, me)["status"] == "accepted"

    def test_only_the_invited_user_can_respond(self, client, fake_db, me):
        add_community(fake_db, owner=me)
        add_request(fake_db, "carol", kind=INVITATION, sender=me)

        assert self.resolve(client, "carol", "accept").status_code == 403

    def test_an_unknown_request_type_is_refused(self, client, fake_db, me):
        add_community(fake_db, owner=me)
        add_request(fake_db, "carol", kind=BAN)

        assert self.resolve(client, "carol", "accept").status_code == 409

    def test_a_request_that_is_not_pending_cannot_be_resolved(self, client, fake_db, me):
        add_community(fake_db)
        add_request(fake_db, me, kind=INVITATION, status="declined", sender="bob")

        response = self.resolve(client, me, "accept")

        assert response.status_code == 409
        assert response.json()["detail"] == "This request is no longer pending"

    def test_an_invitation_without_a_sender_cannot_be_accepted(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db)
        add_request(fake_db, me, kind=INVITATION, sender=None)

        assert self.resolve(client, me, "accept").status_code == 409
        assert not is_member(fake_db, me)

    def test_an_invitation_lapses_when_its_sender_leaves(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db)
        add_request(fake_db, me, kind=INVITATION, sender="carol")

        assert self.resolve(client, me, "accept").status_code == 404
        assert not is_member(fake_db, me)

    def test_accepting_for_an_existing_member_is_refused(self, client, fake_db, me):
        add_user(fake_db, me)
        add_community(fake_db, members=[(me, "member")])
        add_request(fake_db, me, kind=INVITATION, sender="bob")

        assert self.resolve(client, me, "accept").status_code == 409


class TestLeave:
    def test_a_member_leaves(self, client, fake_db, me):
        fake_db.put(f"users/{me}", {"communities": ["jazz"]})
        fake_db.put(f"publicProfile/{me}", {"communities": ["jazz"]})
        add_community(fake_db, members=[(me, "member")])

        assert client.delete(f"{BASE}/jazz/leave").status_code == 204
        assert not is_member(fake_db, me)
        assert fake_db.data(f"users/{me}")["communities"] == []
        assert fake_db.data(f"publicProfile/{me}")["communities"] == []

    def test_leaving_a_missing_community_is_not_found(self, client, fake_db, me):
        assert client.delete(f"{BASE}/jazz/leave").status_code == 404

    def test_the_owner_cannot_leave(self, client, fake_db, me):
        add_community(fake_db, owner=me)

        assert client.delete(f"{BASE}/jazz/leave").status_code == 409
        assert is_member(fake_db, me)

    def test_leaving_twice_is_harmless(self, client, fake_db, me):
        add_community(fake_db)

        assert client.delete(f"{BASE}/jazz/leave").status_code == 204
        assert fake_db.data("communities/jazz")["memberCount"] == 1


class TestRoles:
    def change(self, client, target, role="moderator"):
        return client.patch(f"{BASE}/jazz/members/{target}", json={"role": role})

    def test_the_owner_promotes_and_demotes_a_member(self, client, fake_db, me):
        add_community(fake_db, owner=me, members=[("carol", "member")])

        assert self.change(client, "carol").status_code == 204
        assert fake_db.data("communities/jazz/members/carol")["role"] == "moderator"
        assert self.change(client, "carol", "member").status_code == 204
        assert fake_db.data("communities/jazz/members/carol")["role"] == "member"

    def test_only_the_owner_changes_roles(self, client, fake_db, me):
        add_community(fake_db, members=[(me, "moderator"), ("carol", "member")])

        assert self.change(client, "carol").status_code == 403
        assert fake_db.data("communities/jazz/members/carol")["role"] == "member"

    def test_the_owner_role_cannot_be_changed(self, client, fake_db, me):
        add_community(fake_db, owner=me)

        assert self.change(client, me, "member").status_code == 400

    def test_changing_a_non_member_is_not_found(self, client, fake_db, me):
        add_community(fake_db, owner=me)

        assert self.change(client, "carol").status_code == 404

    def test_owner_is_not_a_role_you_can_grant(self, client, fake_db, me):
        add_community(fake_db, owner=me, members=[("carol", "member")])

        assert self.change(client, "carol", "owner").status_code == 422
