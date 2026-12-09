"""
Sheet music image import (user story #28): reads clean, printed, single-staff music from a PDF,
PNG or JPG into a NoteChart the scenario editor opens as an unsaved draft.

    read_sheet(data) -> SheetReading

Stages: loading (type, size and page checks, PDF pages to images), preprocess (grayscale,
fixed width, deskew, binarize), recognize (staves and symbols) and assemble (pitches, rhythm,
meter). Anything the reader can't use raises OmrError with a message for the uploader.
Handwriting, multiple voices or staves, and tablature are out of scope.
"""

from collections.abc import Callable
from dataclasses import dataclass

from app.services.omr.assemble import assemble
from app.services.omr.errors import SUGGESTION, OmrError
from app.services.omr.loading import load_pages
from app.services.omr.preprocess import preprocess
from app.services.omr.recognize import StaffReading, find_staves, read_staff, staff_regions

__all__ = ["OmrError", "OmrCancelled", "SheetReading", "read_sheet"]

# Less ink than this on a page means nothing is printed on it.
BLANK_INK_SHARE = 0.001


class OmrCancelled(Exception):
    """The caller asked the reader to stop."""


@dataclass
class SheetReading:
    chart: dict
    flagged_note_indices: list[int]
    warnings: list[str]
    page_count: int


def read_sheet(
    data: bytes,
    on_progress: Callable[[float], None] | None = None,
    should_stop: Callable[[], bool] | None = None,
) -> SheetReading:
    def check() -> None:
        if should_stop and should_stop():
            raise OmrCancelled()

    pages = load_pages(data)
    readings: list[StaffReading] = []
    blank_pages = 0
    for number, image in enumerate(pages):
        check()
        page = preprocess(image)
        check()
        if page.ink.mean() < BLANK_INK_SHARE:
            blank_pages += 1
        staves = find_staves(page.ink)
        for staff, (top, bottom) in zip(
            staves, staff_regions(staves, page.ink.shape[0]), strict=True
        ):
            readings.append(read_staff(page.ink, staff, top, bottom))
        if on_progress:
            on_progress((number + 1) / len(pages))

    if not readings:
        if blank_pages == len(pages):
            blank = "That page looks blank." if len(pages) == 1 else "Those pages look blank."
            raise OmrError(f"{blank} {SUGGESTION}")
        if len(pages) == 1:
            raise OmrError(f"No music staves were found on that page. {SUGGESTION}")
        raise OmrError(f"No music staves were found on any page. {SUGGESTION}")
    if not any(reading.heads for reading in readings):
        raise OmrError(f"Staff lines were found, but no notes could be read. {SUGGESTION}")

    result = assemble(readings)
    return SheetReading(
        chart=result.chart,
        flagged_note_indices=result.flagged_note_indices,
        warnings=result.warnings,
        page_count=len(pages),
    )
