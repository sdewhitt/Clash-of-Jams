"""
Turns what was read off each staff into a NoteChart: pitches from clef, position, key and
accidentals; onsets from note values, resynchronized at every barline; and the meter from the
most common bar length when no time signature could be read.

The output matches frontend/src/lib/schema/types.ts (camelCase, beats rather than
milliseconds), so the editor can open it as a draft with no further conversion.
"""

from collections import Counter
from dataclasses import dataclass, field

from app.services.omr.recognize import NoteHead, StaffReading

DEFAULT_BPM = 120
DEFAULT_BEATS_PER_BAR = 4
DEFAULT_VELOCITY = 80  # Matches DEFAULT_VELOCITY in frontend/src/lib/chart/edits.ts.
CONFIDENCE_THRESHOLD = 0.6

# Diatonic step numbers (C=0 ... B=6, plus 7 per octave) of each clef's bottom line.
CLEF_BOTTOM_LINE = {"treble": 4 * 7 + 2, "bass": 2 * 7 + 4}  # E4, G2
STEP_SEMITONES = [0, 2, 4, 5, 7, 9, 11]
SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]  # F C G D A E B
FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]  # B E A D G C F

NOTE_BEATS = {0: 1.0, 1: 0.5, 2: 0.25, 3: 0.125}


@dataclass
class SheetChart:
    chart: dict
    flagged_note_indices: list[int]
    warnings: list[str] = field(default_factory=list)


def key_alters(fifths: int) -> dict[int, int]:
    """Step (0-6) to alteration for a key signature."""
    if fifths >= 0:
        return {step: 1 for step in SHARP_ORDER[:fifths]}
    return {step: -1 for step in FLAT_ORDER[:-fifths]}


def midi_pitch(diatonic: int, alter: int) -> int:
    octave, step = divmod(diatonic, 7)
    return 12 * (octave + 1) + STEP_SEMITONES[step] + alter


def head_beats(head: NoteHead) -> float:
    if not head.filled:
        beats = 2.0 if head.stem else 4.0
    else:
        beats = NOTE_BEATS.get(head.beams, 0.125)
    return beats * 1.5 if head.dotted else beats


@dataclass
class _Item:
    x: float
    beats: float
    heads: list[NoteHead]
    """Empty for a rest."""
    confidence: float = 1.0


def _items(reading: StaffReading, s: float) -> list[_Item]:
    """Chords (heads within half a space of each other) and rests, left to right."""
    items: list[_Item] = []
    for head in reading.heads:
        if items and items[-1].heads and abs(items[-1].x - head.x) < 0.6 * s:
            items[-1].heads.append(head)
            continue
        items.append(_Item(x=head.x, beats=head_beats(head), heads=[head]))
    for rest in reading.rests:
        items.append(_Item(x=rest.x, beats=rest.beats, heads=[], confidence=rest.confidence))
    items.sort(key=lambda item: item.x)
    for item in items:
        if item.heads:
            # A chord's members share one value; disagreement means one was misread.
            values = {head_beats(head) for head in item.heads}
            item.beats = min(values)
            if len(values) > 1:
                for head in item.heads:
                    head.confidence *= 0.6
    return items


def _measures(reading: StaffReading, items: list[_Item]) -> list[list[_Item]]:
    measures: list[list[_Item]] = [[]]
    bars = list(reading.barlines)
    for item in items:
        while bars and item.x > bars[0]:
            bars.pop(0)
            if measures[-1]:
                measures.append([])
        measures[-1].append(item)
    return [measure for measure in measures if measure]


def assemble(readings: list[StaffReading]) -> SheetChart:
    warnings: list[str] = []

    # The key signature is repeated on every system; the first one read stands for all.
    fifths = next((r.fifths for r in readings if r.fifths is not None), None)
    if fifths is None:
        warnings.append("No key signature was found, so C major is assumed.")
        fifths = 0
    if any(not r.clef_confident for r in readings):
        warnings.append("A clef couldn't be read clearly, so treble clef was assumed.")

    all_measures: list[list[_Item]] = []
    clefs: list[str] = []
    for reading in readings:
        measures = _measures(reading, _items(reading, reading.staff.space))
        all_measures.extend(measures)
        clefs.extend(reading.clef for _ in measures)

    sums = [round(sum(item.beats for item in measure), 3) for measure in all_measures]
    # The first and last bars are often a pickup or a short ending, so they don't vote.
    voters = sums[1:-1] if len(sums) > 2 else sums
    bar_lengths = Counter(value for value in voters if 1 <= value <= 12 and value == int(value))
    if any(reading.barlines for reading in readings) and bar_lengths:
        beats_per_bar = int(bar_lengths.most_common(1)[0][0])
        warnings.append(
            f"The time signature was worked out from the bar lengths as {beats_per_bar}/4."
        )
    else:
        beats_per_bar = DEFAULT_BEATS_PER_BAR
        warnings.append("No bar lines were found, so 4/4 time is assumed.")
    warnings.append(
        f"Tempo markings aren't read from images yet, so the tempo is set to {DEFAULT_BPM} BPM."
    )

    alters = key_alters(fifths)
    notes: list[dict] = []
    confidences: list[float] = []
    bar_start = 0.0
    for number, measure in enumerate(all_measures):
        length = sums[number]
        mismatched = length != beats_per_bar
        pickup = number == 0 and length < beats_per_bar
        accidentals: dict[int, int] = {}
        onset = bar_start
        for item in measure:
            for head in item.heads:
                diatonic = CLEF_BOTTOM_LINE[clefs[number]] + head.position
                if head.alter is not None:
                    accidentals[diatonic] = head.alter
                alter = accidentals.get(diatonic, alters.get(diatonic % 7, 0))
                confidence = head.confidence
                if mismatched and not pickup and number != len(all_measures) - 1:
                    confidence *= 0.5
                notes.append(
                    {
                        "midiPitch": max(0, min(127, midi_pitch(diatonic, alter))),
                        "startBeat": round(onset, 6),
                        "durationBeats": item.beats,
                        "velocity": DEFAULT_VELOCITY,
                    }
                )
                confidences.append(confidence)
            onset += item.beats
        # Resynchronize at the barline, so one misread value can't shift every bar after it.
        bar_start += length if pickup or number == len(all_measures) - 1 else beats_per_bar

    order = sorted(range(len(notes)), key=lambda i: (notes[i]["startBeat"], notes[i]["midiPitch"]))
    ordered = []
    flagged = []
    for index, original in enumerate(order):
        ordered.append({"index": index, **notes[original]})
        if confidences[original] < CONFIDENCE_THRESHOLD:
            flagged.append(index)

    chart = {
        "keySignature": fifths,
        "tempoMap": [
            {"atBeat": 0, "bpm": DEFAULT_BPM, "timeSigNum": beats_per_bar, "timeSigDen": 4}
        ],
        "parts": [{"partId": "lead", "name": "Lead", "instrument": "piano", "notes": ordered}],
    }
    if flagged:
        warnings.append(
            f"{len(flagged)} {'note was' if len(flagged) == 1 else 'notes were'} hard to read "
            "and are highlighted for checking."
        )
    return SheetChart(chart=chart, flagged_note_indices=flagged, warnings=warnings)
