"""
User story #86: a rejected request always says, in words, what to fix.

FastAPI's own 422 puts a list in `detail`, which the frontend can't show. app/validation.py
replaces it with one sentence and keeps the list under `errors`.
"""

import pytest
from fastapi.testclient import TestClient

from app.validation import GENERIC, UNREADABLE, describe, field_label
from tests.fake_firestore import FakeFirestore

REPORTS = "/api/v1/reports"


@pytest.fixture(autouse=True)
def target(fake_db: FakeFirestore) -> None:
    fake_db.put("users/target-uid", {"uid": "target-uid", "username": "target"})


class TestThroughTheApi:
    def test_a_too_long_field_names_the_field_and_the_limit(self, client: TestClient) -> None:
        response = client.post(
            REPORTS,
            json={"targetUid": "target-uid", "reason": "spam", "description": "x" * 501},
        )

        assert response.status_code == 422
        body = response.json()
        assert body["detail"] == "Description must be at most 500 characters."
        assert body["errors"][0]["type"] == "string_too_long"
        assert body["errors"][0]["loc"] == ["body", "description"]

    def test_a_missing_field(self, client: TestClient) -> None:
        response = client.post(REPORTS, json={"reason": "spam"})

        assert response.status_code == 422
        assert response.json()["detail"] == "Target uid is required."

    def test_a_choice_outside_the_list(self, client: TestClient) -> None:
        response = client.post(REPORTS, json={"targetUid": "target-uid", "reason": "rude"})

        assert response.json()["detail"] == "Reason isn't one of the allowed choices."

    def test_an_out_of_range_query_parameter(self, client: TestClient) -> None:
        response = client.get("/api/v1/history", params={"limit": 0})

        assert response.status_code == 422
        assert response.json()["detail"] == "Limit must be at least 1."

    def test_a_body_that_is_not_json(self, client: TestClient) -> None:
        response = client.post(
            REPORTS, content=b"{not json", headers={"Content-Type": "application/json"}
        )

        assert response.status_code == 422
        assert response.json()["detail"] == UNREADABLE

    def test_valid_requests_are_untouched(self, client: TestClient) -> None:
        response = client.post(REPORTS, json={"targetUid": "target-uid", "reason": "spam"})

        assert response.status_code == 201


class TestFieldLabel:
    @pytest.mark.parametrize(
        ("loc", "label"),
        [
            (("body", "description"), "Description"),
            (("body", "targetUid"), "Target uid"),
            (("query", "utc_offset_minutes"), "Utc offset minutes"),
            (("body", "chart", "parts", 0, "notes"), "Notes"),
            (("path", "uid"), "Uid"),
            (("body",), None),
            (("body", 0), None),
        ],
    )
    def test_labels(self, loc: tuple, label: str | None) -> None:
        assert field_label(loc) == label


class TestDescribe:
    @pytest.mark.parametrize(
        ("error", "sentence"),
        [
            ({"type": "missing"}, "Name is required."),
            ({"type": "string_too_short", "ctx": {"min_length": 1}}, "Name can't be empty."),
            (
                {"type": "string_too_short", "ctx": {"min_length": 3}},
                "Name must be at least 3 characters.",
            ),
            (
                {"type": "string_too_long", "ctx": {"max_length": 60}},
                "Name must be at most 60 characters.",
            ),
            ({"type": "too_short", "ctx": {"min_length": 1}}, "Name needs at least 1 items."),
            ({"type": "too_long", "ctx": {"max_length": 50}}, "Name can have at most 50 items."),
            ({"type": "greater_than_equal", "ctx": {"ge": 1}}, "Name must be at least 1."),
            ({"type": "greater_than", "ctx": {"gt": 0}}, "Name must be at least 0."),
            ({"type": "less_than_equal", "ctx": {"le": 5}}, "Name must be at most 5."),
            ({"type": "less_than", "ctx": {"lt": 10}}, "Name must be at most 10."),
            ({"type": "enum"}, "Name isn't one of the allowed choices."),
            ({"type": "literal_error"}, "Name isn't one of the allowed choices."),
            (
                {"type": "int_parsing", "msg": "Input should be a valid integer"},
                "Name: Input should be a valid integer.",
            ),
        ],
    )
    def test_sentences(self, error: dict, sentence: str) -> None:
        assert describe({"loc": ("body", "name"), **error}) == sentence

    def test_a_problem_with_the_whole_body_gets_the_general_message(self) -> None:
        assert describe({"type": "model_attributes_type", "loc": ("body",)}) == GENERIC

    def test_unreadable_json(self) -> None:
        assert describe({"type": "json_invalid", "loc": ("body", 1)}) == UNREADABLE
