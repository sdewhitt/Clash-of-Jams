"""
User story #28: reading printed sheet music from an image.

Fixtures are drawn by tests/omr_fixtures.py, so each one's notes are known exactly. The
reader is scoped to clean, printed, single-staff music; these check that it reads that well,
handles the file formats and limits, and fails with a clear message on anything else.
"""

import io

import numpy as np
import pytest
from PIL import Image, ImageFilter

from app.services.omr import OmrError, read_sheet
from app.services.omr import loading as omr_loading
from app.services.omr.loading import MAX_PAGES, MAX_UPLOAD_BYTES, load_pages
from app.services.omr.preprocess import WORKING_WIDTH, binarize, estimate_skew, preprocess
from tests.omr_fixtures import (
    MIDI,
    Beam,
    Chord,
    Note,
    Rest,
    Score,
    named,
    render,
    to_jpeg,
    to_pdf,
    to_png,
)

SCALE = ["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5"]


def scale_score(**kwargs) -> Score:
    return Score(measures=[[named(n) for n in SCALE[:4]], [named(n) for n in SCALE[4:]]], **kwargs)


def notes_of(reading) -> list[tuple[int, float, float]]:
    return [
        (note["midiPitch"], note["startBeat"], note["durationBeats"])
        for note in reading.chart["parts"][0]["notes"]
    ]


# Each fixture with the (pitch, startBeat, durationBeats) it holds.
FIXTURES: dict[str, tuple[Score, list[tuple[int, float, float]]]] = {
    "c-major-scale": (
        scale_score(),
        [(MIDI[n], float(i), 1.0) for i, n in enumerate(SCALE)],
    ),
    "melody-in-g-3-4": (
        Score(
            fifths=1,
            time=(3, 4),
            measures=[
                [named("G4"), named("A4"), named("B4")],
                [named("C5", "half"), named("F5")],
                [
                    Beam([named("E5", "eighth"), named("D5", "eighth")]),
                    Rest("quarter"),
                    named("C5"),
                ],
                [named("A4", "half", dotted=True)],
            ],
        ),
        [
            (67, 0.0, 1.0),
            (69, 1.0, 1.0),
            (71, 2.0, 1.0),
            (72, 3.0, 2.0),
            (78, 5.0, 1.0),  # F sharp, from the key signature
            (76, 6.0, 0.5),
            (74, 6.5, 0.5),
            (72, 8.0, 1.0),
            (69, 9.0, 3.0),
        ],
    ),
    "values-rests-chord-accidental": (
        Score(
            measures=[
                [named("C5", "whole")],
                [named("G4", "half"), Rest("half")],
                [
                    named("E4", accidental="sharp"),
                    named("F4", "eighth"),
                    named("G4", "eighth"),
                    Chord([named("C5"), named("E5")]),
                    Rest("quarter"),
                ],
                [
                    Beam([named(n, "16th") for n in ("D5", "C5", "B4", "A4")]),
                    named("G4", "half"),
                ],
            ]
        ),
        [
            (72, 0.0, 4.0),
            (67, 4.0, 2.0),
            (65, 8.0, 1.0),  # E sharp sounds as F
            (65, 9.0, 0.5),
            (67, 9.5, 0.5),
            (72, 10.0, 1.0),
            (76, 10.0, 1.0),
            (74, 12.0, 0.25),
            (72, 12.25, 0.25),
            (71, 12.5, 0.25),
            (69, 12.75, 0.25),
            (67, 13.0, 2.0),
        ],
    ),
    "flats-and-naturals": (
        Score(
            fifths=-2,
            measures=[[named("B4"), named("E5"), named("C5"), named("B4", accidental="natural")]],
        ),
        [(70, 0.0, 1.0), (75, 1.0, 1.0), (72, 2.0, 1.0), (71, 3.0, 1.0)],
    ),
    "bass-clef": (
        Score(clef="bass", measures=[[Note(p) for p in range(4)], [Note(p) for p in range(4, 8)]]),
        [(p, float(i), 1.0) for i, p in enumerate([43, 45, 47, 48, 50, 52, 53, 55])],
    ),
}


@pytest.mark.parametrize("name", FIXTURES)
def test_reads_each_fixture_exactly(name):
    score, expected = FIXTURES[name]
    assert notes_of(read_sheet(to_png(render(score)))) == expected


def test_pitch_accuracy_across_fixtures_is_at_least_90_percent():
    right = total = 0
    for score, expected in FIXTURES.values():
        read = notes_of(read_sheet(to_png(render(score))))
        expected_pitches = sorted(pitch for pitch, _, _ in expected)
        read_pitches = sorted(pitch for pitch, _, _ in read)
        total += len(expected_pitches)
        right += sum(
            min(expected_pitches.count(p), read_pitches.count(p)) for p in set(expected_pitches)
        )
    assert right / total >= 0.9


def test_notes_come_out_as_expected_note_entries():
    reading = read_sheet(to_png(render(scale_score())))
    notes = reading.chart["parts"][0]["notes"]
    assert [note["index"] for note in notes] == list(range(len(notes)))
    assert set(notes[0]) == {"index", "midiPitch", "startBeat", "durationBeats", "velocity"}
    assert reading.chart["parts"][0]["partId"] == "lead"


# ------------------------------------------------------------------------------- metadata


def test_key_and_meter_are_detected():
    score, _ = FIXTURES["melody-in-g-3-4"]
    reading = read_sheet(to_png(render(score)))
    assert reading.chart["keySignature"] == 1
    assert reading.chart["tempoMap"][0]["timeSigNum"] == 3
    assert reading.chart["tempoMap"][0]["timeSigDen"] == 4


def test_flat_keys_are_negative_fifths():
    score, _ = FIXTURES["flats-and-naturals"]
    assert read_sheet(to_png(render(score))).chart["keySignature"] == -2


def test_missing_metadata_falls_back_to_120_bpm_4_4_c_major():
    no_bars = Score(measures=[[named("C5"), named("D5")]], barlines=False)
    reading = read_sheet(to_png(render(no_bars)))
    opening = reading.chart["tempoMap"][0]
    assert opening == {"atBeat": 0, "bpm": 120, "timeSigNum": 4, "timeSigDen": 4}
    assert reading.chart["keySignature"] == 0
    text = " ".join(reading.warnings)
    assert "120 BPM" in text and "4/4" in text and "C major" in text


# ------------------------------------------------------------------------------ confidence


def test_a_head_between_line_and_space_is_flagged():
    score = Score(measures=[[named("G4"), Note(3, offset=0.25), named("B4"), named("C5")]])
    reading = read_sheet(to_png(render(score)))
    assert reading.flagged_note_indices == [1]
    assert any("highlighted" in warning for warning in reading.warnings)


def test_clean_music_flags_nothing():
    assert read_sheet(to_png(render(scale_score()))).flagged_note_indices == []


# ---------------------------------------------------------------------------- preprocessing


def test_preprocessing_gives_consistent_dimensions():
    image = render(scale_score())
    small = image.resize((image.width // 2, image.height // 2))
    first, second = preprocess(image), preprocess(small)
    assert first.gray.shape[1] == second.gray.shape[1] == WORKING_WIDTH
    assert first.gray.shape == second.gray.shape
    assert first.ink.dtype == bool


def test_grayscale_and_binarize_split_ink_from_paper():
    gray = np.full((10, 10), 250, dtype=np.uint8)
    gray[4:6] = 10
    ink = binarize(gray)
    assert ink[4:6].all() and not ink[:4].any()


def test_deskew_finds_and_undoes_a_tilt():
    image = render(scale_score()).rotate(3, expand=True, fillcolor=255)
    assert estimate_skew(image.convert("L")) == pytest.approx(-3, abs=0.5)
    _, expected = FIXTURES["c-major-scale"]
    assert notes_of(read_sheet(to_png(image))) == expected


def test_reads_jpeg_and_low_resolution_scans():
    image = render(scale_score())
    _, expected = FIXTURES["c-major-scale"]
    assert notes_of(read_sheet(to_jpeg(image))) == expected
    assert notes_of(read_sheet(to_png(image.resize((1000, image.height // 2))))) == expected


def test_several_systems_read_in_order():
    measure = [named(n) for n in SCALE[:4]]
    score = Score(measures=[measure] * 6, measures_per_system=3)
    pitches = [pitch for pitch, _, _ in notes_of(read_sheet(to_png(render(score))))]
    assert pitches == [60, 62, 64, 65] * 6


# ------------------------------------------------------------------------------------ PDF


def test_a_multi_page_pdf_is_read_page_by_page_in_order():
    pages = [render(scale_score()), render(Score(measures=[[named("G5", "whole")]]))]
    data = to_pdf(pages)
    assert len(load_pages(data)) == 2
    reading = read_sheet(data)
    assert reading.page_count == 2
    assert notes_of(reading)[-1] == (79, 8.0, 4.0)


def test_a_corrupt_pdf_is_an_error_not_a_crash():
    with pytest.raises(OmrError, match="couldn't be opened"):
        read_sheet(b"%PDF-1.7\nthis is not really a pdf")


def test_an_encrypted_pdf_asks_for_the_password_to_be_removed(monkeypatch):
    import pypdfium2 as pdfium

    def locked(_data):
        raise pdfium.PdfiumError("Failed to load document (PDFium: Incorrect password error).")

    monkeypatch.setattr(pdfium, "PdfDocument", locked)
    with pytest.raises(OmrError, match="password"):
        read_sheet(b"%PDF-1.7\n...")


def test_too_many_pages_is_rejected(monkeypatch):
    monkeypatch.setattr(omr_loading, "MAX_PAGES", 1)
    page = render(scale_score())
    with pytest.raises(OmrError, match="up to 1 pages"):
        read_sheet(to_pdf([page, page]))
    assert MAX_PAGES == 10


# ------------------------------------------------------------------------------- bad input


@pytest.mark.parametrize(
    "data, message",
    [
        (b"", "empty"),
        (b"GIF89a....", "isn't supported"),
        (b"just some text", "isn't supported"),
        (b"%PDF-" + b"0" * MAX_UPLOAD_BYTES, "up to 10 MB"),
    ],
    ids=["empty", "gif", "text", "oversized"],
)
def test_unusable_files_are_rejected_with_a_message(data, message):
    with pytest.raises(OmrError, match=message):
        read_sheet(data)


def test_a_blank_page_fails_clearly():
    with pytest.raises(OmrError, match="looks blank"):
        read_sheet(to_png(Image.new("L", (1600, 1200), 255)))


def test_a_photo_with_no_notation_fails_clearly():
    noise = np.random.default_rng(1).random((1200, 1600)) * 255
    with pytest.raises(OmrError, match="No music staves"):
        read_sheet(to_png(Image.fromarray(noise.astype("uint8"))))


def test_a_very_blurry_image_fails_rather_than_saving_an_empty_chart():
    blurred = render(scale_score()).filter(ImageFilter.GaussianBlur(12))
    with pytest.raises(OmrError, match="MusicXML"):
        read_sheet(to_png(blurred))


def test_staves_without_notes_fail_rather_than_returning_nothing():
    empty = Score(measures=[[]], time=None, final_barline=False)
    buffer = io.BytesIO()
    render(empty).save(buffer, format="PNG")
    with pytest.raises(OmrError, match="no notes"):
        read_sheet(buffer.getvalue())
