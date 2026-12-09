"""
User story #28: the sheet music import job's lifecycle through the API.

TestClient runs background tasks before returning, so each upload's job has finished by the
time the response is checked; the worker's states are inspected in the fake Firestore.
"""

import pytest

from app.routers import imports
from tests.omr_fixtures import Score, named, render, to_png

SCALE = ["C4", "D4", "E4", "F4"]


@pytest.fixture
def sheet_png() -> bytes:
    return to_png(render(Score(measures=[[named(n) for n in SCALE]])))


def upload(client, data: bytes, name="scale.png", **form):
    return client.post(
        "/api/v1/imports/sheet-image",
        files={"file": (name, data, "image/png")},
        data=form,
    )


def test_a_job_moves_from_queued_to_succeeded(client, fake_db, me, sheet_png, monkeypatch):
    seen = []
    real = imports.read_sheet

    def watching(data, on_progress=None, should_stop=None):
        # The state while the reader works.
        seen.append(fake_db.data(fake_db.paths("importJobs")[0])["state"])
        return real(data, on_progress=on_progress, should_stop=should_stop)

    monkeypatch.setattr(imports, "read_sheet", watching)

    response = upload(client, sheet_png)

    assert response.status_code == 202
    body = response.json()
    assert body["state"] == "queued"
    assert body["source"] == "sheet_image"
    assert body["ownerUid"] == me
    assert body["attempt"] == 1
    assert seen == ["running"]

    job = client.get(f"/api/v1/imports/{body['id']}").json()
    assert job["state"] == "succeeded"
    assert job["progress"] == 1
    assert job["completedAt"] is not None
    pitches = [note["midiPitch"] for note in job["result"]["chart"]["parts"][0]["notes"]]
    assert pitches == [60, 62, 64, 65]
    assert job["result"]["flaggedNoteIndices"] == []
    assert job["result"]["pageCount"] == 1


def test_a_failure_records_a_message(client, sheet_png):
    from PIL import Image

    blank = to_png(Image.new("L", (800, 600), 255))
    body = upload(client, blank, name="blank.png").json()

    job = client.get(f"/api/v1/imports/{body['id']}").json()
    assert job["state"] == "failed"
    assert "blank" in job["error"]
    assert job["result"] is None


def test_an_unexpected_error_fails_the_job_without_details(client, sheet_png, monkeypatch):
    def broken(*_args, **_kwargs):
        raise RuntimeError("secret internals")

    monkeypatch.setattr(imports, "read_sheet", broken)
    body = upload(client, sheet_png).json()

    job = client.get(f"/api/v1/imports/{body['id']}").json()
    assert job["state"] == "failed"
    assert "secret" not in job["error"]


def test_a_retry_is_a_new_attempt(client, sheet_png):
    first = upload(client, sheet_png).json()
    second = upload(client, sheet_png, retryOf=first["id"]).json()

    assert second["id"] != first["id"]
    assert second["attempt"] == 2
    assert second["retryOf"] == first["id"]
    assert client.get(f"/api/v1/imports/{second['id']}").json()["state"] == "succeeded"


def test_unsupported_and_oversized_uploads_are_refused_up_front(client, fake_db):
    response = upload(client, b"GIF89a....", name="anim.gif")
    assert response.status_code == 415
    assert "PDF, PNG or JPG" in response.json()["detail"]

    big = b"\x89PNG\r\n\x1a\n" + b"0" * (10 * 1024 * 1024)
    response = upload(client, big)
    assert response.status_code == 413
    assert fake_db.paths("importJobs") == []


def test_cancelling_stops_the_job_and_drops_its_result(client, fake_db, sheet_png, monkeypatch):
    def cancelled_midway(data, on_progress=None, should_stop=None):
        job_path = fake_db.paths("importJobs")[0]
        fake_db.docs[job_path]["state"] = "cancelled"
        assert should_stop()
        from app.services.omr import OmrCancelled

        raise OmrCancelled()

    monkeypatch.setattr(imports, "read_sheet", cancelled_midway)
    body = upload(client, sheet_png).json()

    job = client.get(f"/api/v1/imports/{body['id']}").json()
    assert job["state"] == "cancelled"
    assert job["result"] is None


def test_cancel_endpoint_marks_a_queued_job_cancelled(client, fake_db, me):
    fake_db.put(
        "importJobs/j1",
        {
            "id": "j1",
            "ownerUid": me,
            "source": "sheet_image",
            "sourceAssetId": "",
            "state": "queued",
            "createdAt": "2026-12-01T00:00:00Z",
        },
    )
    response = client.post("/api/v1/imports/j1/cancel")
    assert response.status_code == 200
    assert response.json()["state"] == "cancelled"
    # The worker sees the cancel and never starts.
    imports.run_sheet_import("j1", b"")
    assert fake_db.data("importJobs/j1")["state"] == "cancelled"


def test_other_users_jobs_read_as_missing(client, fake_db):
    fake_db.put(
        "importJobs/theirs",
        {
            "id": "theirs",
            "ownerUid": "someone-else",
            "source": "sheet_image",
            "sourceAssetId": "",
            "state": "succeeded",
            "createdAt": "2026-12-01T00:00:00Z",
        },
    )
    assert client.get("/api/v1/imports/theirs").status_code == 404
    assert client.post("/api/v1/imports/theirs/cancel").status_code == 404
