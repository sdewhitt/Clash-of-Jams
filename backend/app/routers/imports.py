"""
Sheet music image import (user story #28): upload a PDF, PNG or JPG, then poll the job.

    POST /imports/sheet-image        multipart `file`, optional `retryOf` -> 202 ImportJob
    GET  /imports/{job_id}           the caller's job, with the parsed chart once it succeeds
    POST /imports/{job_id}/cancel    stops a queued or running job

The file goes straight to the reader and is never stored (the free tier has no Cloud Storage),
so a retry is a fresh upload that names the job it retries. Each job moves queued -> running ->
succeeded | failed, or to cancelled at the uploader's request; a failure records a message
written for the uploader. The result is a chart for the editor to open as an unsaved draft --
nothing is published by an import.
"""

import logging
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, File, Form, HTTPException, UploadFile, status

from app.dependencies import CurrentUserDep
from app.firebase import get_firestore_client
from app.schemas import ImportJob
from app.services.omr import OmrCancelled, OmrError, read_sheet
from app.services.omr.loading import MAX_UPLOAD_BYTES, SUPPORTED, sniff_type

router = APIRouter(prefix="/imports", tags=["imports"])
db = get_firestore_client()

log = logging.getLogger(__name__)

COLLECTION = "importJobs"
UNEXPECTED_FAILURE = "Something went wrong reading that file. Try again in a moment."


def _owned(job_id: str, uid: str) -> dict:
    snapshot = db.collection(COLLECTION).document(job_id).get()
    job = snapshot.to_dict() if snapshot.exists else None
    # Someone else's job reads as missing, so ids can't be probed.
    if not job or job.get("ownerUid") != uid:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That import no longer exists.")
    return job


@router.post("/sheet-image", response_model=ImportJob, status_code=status.HTTP_202_ACCEPTED)
async def start_sheet_import(
    user: CurrentUserDep,
    background: BackgroundTasks,
    file: Annotated[UploadFile, File()],
    retry_of: Annotated[str | None, Form(alias="retryOf")] = None,
) -> ImportJob:
    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE,
            f"Sheet music uploads can be up to {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.",
        )
    if sniff_type(data) is None:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, f"That file type isn't supported. {SUPPORTED}"
        )

    attempt = 1
    if retry_of:
        attempt = int(_owned(retry_of, user.uid).get("attempt", 1)) + 1

    ref = db.collection(COLLECTION).document()
    job = ImportJob(
        id=ref.id,
        owner_uid=user.uid,
        source="sheet_image",
        source_asset_id="",
        state="queued",
        created_at=datetime.now(UTC),
        file_name=(file.filename or "")[:200],
        attempt=attempt,
        retry_of=retry_of,
    )
    ref.set(job.model_dump(by_alias=True))
    background.add_task(run_sheet_import, ref.id, data)
    return job


@router.get("/{job_id}", response_model=ImportJob)
def get_import(job_id: str, user: CurrentUserDep) -> ImportJob:
    return ImportJob.model_validate(_owned(job_id, user.uid))


@router.post("/{job_id}/cancel", response_model=ImportJob)
def cancel_import(job_id: str, user: CurrentUserDep) -> ImportJob:
    job = _owned(job_id, user.uid)
    if job["state"] in ("queued", "running"):
        changes = {"state": "cancelled", "completedAt": datetime.now(UTC)}
        db.collection(COLLECTION).document(job_id).update(changes)
        job = {**job, **changes}
    return ImportJob.model_validate(job)


def run_sheet_import(job_id: str, data: bytes) -> None:
    """The worker: reads the file and records how it went. Runs after the response is sent."""
    ref = db.collection(COLLECTION).document(job_id)

    def state() -> str | None:
        snapshot = ref.get()
        return snapshot.to_dict().get("state") if snapshot.exists else None

    def finish(changes: dict) -> None:
        # A cancel that lands while the reader works wins; its result is dropped.
        if state() == "running":
            ref.update({**changes, "completedAt": datetime.now(UTC)})

    if state() != "queued":
        return
    ref.update({"state": "running", "progress": 0})
    try:
        reading = read_sheet(
            data,
            on_progress=lambda share: ref.update({"progress": round(share, 3)}),
            should_stop=lambda: state() != "running",
        )
    except OmrCancelled:
        return
    except OmrError as error:
        finish({"state": "failed", "error": str(error)})
        return
    except Exception:
        log.exception("Sheet music import %s failed", job_id)
        finish({"state": "failed", "error": UNEXPECTED_FAILURE})
        return
    finish(
        {
            "state": "succeeded",
            "progress": 1,
            "result": {
                "chart": reading.chart,
                "flaggedNoteIndices": reading.flagged_note_indices,
                "warnings": reading.warnings,
                "pageCount": reading.page_count,
            },
        }
    )
