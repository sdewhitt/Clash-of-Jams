"""
A tiny engraver for the sheet music reader's tests: draws known music with PIL, so every test
knows exactly which pitches and rhythms the page holds.

Pitches are written as staff positions, half spaces above the bottom line (treble: 0 is E4,
2 is G4, -2 is C4 on a ledger line). The drawings are plain but follow print conventions:
oval heads tilted slightly, stems three and a half spaces long, flags or flat beams, ledger
lines, and accidentals in front of the head.
"""

import math
from dataclasses import dataclass, field

from PIL import Image, ImageDraw

BLACK = 0
WHITE = 255

TREBLE_POSITIONS = {
    # Staff positions of naturals from C4 up, for building fixtures by name.
    "C4": -2,
    "D4": -1,
    "E4": 0,
    "F4": 1,
    "G4": 2,
    "A4": 3,
    "B4": 4,
    "C5": 5,
    "D5": 6,
    "E5": 7,
    "F5": 8,
    "G5": 9,
    "A5": 10,
}
MIDI = {
    "C4": 60,
    "D4": 62,
    "E4": 64,
    "F4": 65,
    "G4": 67,
    "A4": 69,
    "B4": 71,
    "C5": 72,
    "D5": 74,
    "E5": 76,
    "F5": 77,
    "G5": 79,
    "A5": 81,
}

BEATS = {"whole": 4.0, "half": 2.0, "quarter": 1.0, "eighth": 0.5, "16th": 0.25}
FLAGS = {"eighth": 1, "16th": 2}


@dataclass
class Note:
    position: int
    value: str = "quarter"
    dotted: bool = False
    accidental: str | None = None
    """'sharp', 'flat' or 'natural' drawn in front."""
    offset: float = 0.0
    """Extra vertical shift in spaces, to draw an off-grid (ambiguous) head."""

    @property
    def beats(self) -> float:
        return BEATS[self.value] * (1.5 if self.dotted else 1)


@dataclass
class Chord:
    notes: list[Note]

    @property
    def beats(self) -> float:
        return self.notes[0].beats


@dataclass
class Rest:
    value: str = "quarter"

    @property
    def beats(self) -> float:
        return BEATS[self.value]


@dataclass
class Beam:
    notes: list[Note]

    @property
    def beats(self) -> float:
        return sum(note.beats for note in self.notes)


@dataclass
class Score:
    measures: list[list]
    clef: str = "treble"
    fifths: int = 0
    time: tuple[int, int] | None = (4, 4)
    final_barline: bool = True
    barlines: bool = True
    measures_per_system: int = 4
    space: int = 20
    width: int = 2000
    systems_gap: float = 13.0
    ink: list = field(default_factory=list)


SHARP_POSITIONS = {"treble": [8, 5, 9, 6, 3, 7, 4], "bass": [6, 3, 7, 4, 1, 5, 2]}
FLAT_POSITIONS = {"treble": [4, 7, 3, 6, 2, 5, 1], "bass": [2, 5, 1, 4, 0, 3, -1]}


class _Pen:
    def __init__(self, draw: ImageDraw.ImageDraw, s: int):
        self.draw = draw
        self.s = s

    def line(self, x0, y0, x1, y1, width):
        self.draw.line([(x0, y0), (x1, y1)], fill=BLACK, width=max(1, int(round(width))))

    def head(self, cx, cy, filled, wide=False):
        s = self.s
        rx = (0.85 if wide else 0.65) * s
        ry = 0.47 * s
        angle = math.radians(-20 if not wide else 0)
        points = []
        for k in range(48):
            t = 2 * math.pi * k / 48
            x, y = rx * math.cos(t), ry * math.sin(t)
            points.append(
                (
                    cx + x * math.cos(angle) - y * math.sin(angle),
                    cy + x * math.sin(angle) + y * math.cos(angle),
                )
            )
        if filled:
            self.draw.polygon(points, fill=BLACK)
        else:
            stroke = max(2, round((0.25 if wide else 0.18) * s))
            self.draw.line(points + [points[0]], fill=BLACK, width=stroke, joint="curve")
        return rx

    def sharp(self, cx, cy):
        s = self.s
        for dx in (-0.22 * s, 0.22 * s):
            self.line(cx + dx, cy - 1.4 * s, cx + dx, cy + 1.4 * s, 0.12 * s)
        for dy in (-0.45 * s, 0.45 * s):
            self.draw.polygon(
                [
                    (cx - 0.5 * s, cy + dy + 0.1 * s),
                    (cx + 0.5 * s, cy + dy - 0.2 * s),
                    (cx + 0.5 * s, cy + dy + 0.1 * s),
                    (cx - 0.5 * s, cy + dy + 0.4 * s),
                ],
                fill=BLACK,
            )

    def flat(self, cx, cy):
        s = self.s
        x = cx - 0.3 * s
        self.line(x, cy - 1.8 * s, x, cy + 0.5 * s, 0.12 * s)
        self.draw.ellipse(
            [x, cy - 0.35 * s, x + 0.65 * s, cy + 0.5 * s],
            outline=BLACK,
            fill=BLACK,
        )

    def natural(self, cx, cy):
        s = self.s
        self.line(cx - 0.22 * s, cy - 1.4 * s, cx - 0.22 * s, cy + 0.6 * s, 0.12 * s)
        self.line(cx + 0.22 * s, cy - 0.6 * s, cx + 0.22 * s, cy + 1.4 * s, 0.12 * s)
        for dy in (-0.45 * s, 0.35 * s):
            self.line(cx - 0.22 * s, cy + dy + 0.1 * s, cx + 0.22 * s, cy + dy - 0.05 * s, 0.25 * s)


def render(score: Score) -> Image.Image:
    s = score.space
    systems = [
        score.measures[i : i + score.measures_per_system]
        for i in range(0, len(score.measures), score.measures_per_system)
    ] or [[]]
    top_margin = 6 * s
    height = int(top_margin + len(systems) * score.systems_gap * s + 2 * s)
    image = Image.new("L", (score.width, height), WHITE)
    pen = _Pen(ImageDraw.Draw(image), s)
    left, right = 2 * s, score.width - 2 * s

    for number, system in enumerate(systems):
        top = top_margin + number * score.systems_gap * s
        bottom = top + 4 * s

        def y_of(position: float, top=top) -> float:
            return top + 4 * s - position * s / 2

        for k in range(5):
            pen.line(left, top + k * s, right, top + k * s, 2)

        x = left + 0.8 * s
        x = _draw_clef(pen, score.clef, x, top, bottom)
        x += 0.6 * s
        sharps = SHARP_POSITIONS[score.clef] if score.fifths > 0 else FLAT_POSITIONS[score.clef]
        for position in sharps[: abs(score.fifths)]:
            if score.fifths > 0:
                pen.sharp(x + 0.5 * s, y_of(position))
            else:
                pen.flat(x + 0.5 * s, y_of(position))
            x += 1.1 * s
        if number == 0 and score.time:
            x += 0.4 * s
            for k in range(2):
                y0 = top + k * 2 * s + 0.1 * s
                pen.draw.rectangle(
                    [x, y0, x + 1.1 * s, y0 + 1.8 * s], outline=BLACK, width=round(0.3 * s)
                )
            x += 1.5 * s
        x += 1.2 * s

        total_beats = sum(sum(item.beats for item in measure) for measure in system) or 1
        slots = sum(
            len(item.notes) if isinstance(item, Beam) else 1
            for measure in system
            for item in measure
        )
        unit = (right - x - len(system) * 1.5 * s) / (total_beats + 0.6 * slots)
        for index, measure in enumerate(system):
            for item in measure:
                advance = (item.beats + 0.6) * unit if not isinstance(item, Beam) else 0
                if isinstance(item, Beam):
                    _draw_beam(pen, item, x, unit, y_of)
                    x += sum((note.beats + 0.6) * unit for note in item.notes)
                    continue
                if isinstance(item, Rest):
                    _draw_rest(pen, item.value, x + 0.5 * s, y_of)
                else:
                    notes = item.notes if isinstance(item, Chord) else [item]
                    # Room in front for an accidental, as engravers leave it.
                    room = 1.8 * s if any(note.accidental for note in notes) else 0
                    _draw_chord(pen, notes, x + 0.5 * s + room, y_of)
                    advance += room
                x += advance
            last = index == len(system) - 1 and number == len(systems) - 1
            if not score.barlines:
                pass
            elif last and score.final_barline:
                pen.line(x, top, x, bottom, 2)
                pen.draw.rectangle([x + 0.4 * s, top, x + 0.9 * s, bottom], fill=BLACK)
            else:
                pen.line(x, top, x, bottom, 2)
            x += 1.5 * s
    return image


def _draw_clef(pen: _Pen, clef: str, x: float, top: float, bottom: float) -> float:
    s = pen.s
    if clef == "treble":
        cx = x + 1.0 * s
        pen.line(cx, top - 1.5 * s, cx, bottom + 1.5 * s, 0.25 * s)
        pen.draw.ellipse(
            [cx - 1.0 * s, top + 1.5 * s, cx + 1.0 * s, bottom + 0.2 * s],
            outline=BLACK,
            width=round(0.25 * s),
        )
        return cx + 1.2 * s
    # Bass: a heavy dot on the fourth line, an arc down to the second space, two dots.
    cx = x + 0.6 * s
    pen.draw.ellipse([cx - 0.4 * s, top + 0.6 * s, cx + 0.4 * s, top + 1.4 * s], fill=BLACK)
    pen.draw.arc(
        [cx - 0.4 * s, top, cx + 1.8 * s, top + 2.8 * s], 180, 90, fill=BLACK, width=round(0.3 * s)
    )
    pen.draw.ellipse([cx + 2.1 * s, top + 0.3 * s, cx + 2.5 * s, top + 0.7 * s], fill=BLACK)
    pen.draw.ellipse([cx + 2.1 * s, top + 1.3 * s, cx + 2.5 * s, top + 1.7 * s], fill=BLACK)
    return cx + 2.8 * s


def _ledgers(pen: _Pen, cx: float, position: float, y_of) -> None:
    s = pen.s
    for p in range(-2, int(position) - 1, -2):
        pen.line(cx - 1.0 * s, y_of(p), cx + 1.0 * s, y_of(p), 2)
    for p in range(10, int(position) + 1, 2):
        pen.line(cx - 1.0 * s, y_of(p), cx + 1.0 * s, y_of(p), 2)


def _draw_accidental(pen: _Pen, kind: str, cx: float, cy: float) -> None:
    {"sharp": pen.sharp, "flat": pen.flat, "natural": pen.natural}[kind](cx, cy)


def _head_and_extras(pen: _Pen, note: Note, cx: float, y_of) -> tuple[float, float]:
    s = pen.s
    cy = y_of(note.position) - note.offset * s
    _ledgers(pen, cx, note.position, y_of)
    wide = note.value == "whole"
    rx = pen.head(cx, cy, filled=note.value not in ("half", "whole"), wide=wide)
    if note.accidental:
        _draw_accidental(pen, note.accidental, cx - rx - 0.9 * s, cy)
    if note.dotted:
        dy = -0.5 * s if note.position % 2 == 0 else 0
        r = 0.2 * s
        dx = cx + rx + 0.55 * s
        pen.draw.ellipse([dx - r, cy + dy - r, dx + r, cy + dy + r], fill=BLACK)
    return cy, rx


def _draw_chord(pen: _Pen, notes: list[Note], cx: float, y_of) -> None:
    s = pen.s
    value = notes[0].value
    up = sum(note.position for note in notes) / len(notes) < 4
    heads = [_head_and_extras(pen, note, cx, y_of) for note in notes]
    if value == "whole":
        return
    rx = heads[0][1]
    ys = [cy for cy, _ in heads]
    if up:
        sx = cx + rx - 1
        tip = min(ys) - 3.5 * s
        pen.line(sx, max(ys), sx, tip, 0.12 * s)
    else:
        sx = cx - rx + 1
        tip = max(ys) + 3.5 * s
        pen.line(sx, min(ys), sx, tip, 0.12 * s)
    for k in range(FLAGS.get(value, 0)):
        direction = 1 if up else -1
        y0 = tip + direction * k * 0.8 * s
        pen.line(sx, y0, sx + 1.0 * s, y0 + direction * 1.4 * s, 0.3 * s)


def _draw_beam(pen: _Pen, beam: Beam, x: float, unit: float, y_of) -> None:
    s = pen.s
    up = sum(note.position for note in beam.notes) / len(beam.notes) < 4
    stems = []
    for note in beam.notes:
        cx = x + 0.5 * s
        cy, rx = _head_and_extras(pen, note, cx, y_of)
        stems.append((cx + rx - 1 if up else cx - rx + 1, cy))
        x += (note.beats + 0.6) * unit
    ys = [cy for _, cy in stems]
    tip = min(ys) - 3.5 * s if up else max(ys) + 3.5 * s
    for sx, cy in stems:
        pen.line(sx, cy, sx, tip, 0.12 * s)
    count = max(FLAGS[note.value] for note in beam.notes)
    for k in range(count):
        direction = 1 if up else -1
        y0 = tip + direction * k * 0.75 * s
        y1 = y0 + direction * 0.5 * s
        pen.draw.rectangle(
            [stems[0][0], min(y0, y1), stems[-1][0], max(y0, y1)],
            fill=BLACK,
        )


def _draw_rest(pen: _Pen, value: str, cx: float, y_of) -> None:
    s = pen.s
    if value in ("whole", "half"):
        line = y_of(6) if value == "whole" else y_of(4)
        top = line if value == "whole" else line - 0.5 * s
        pen.draw.rectangle([cx - 0.6 * s, top, cx + 0.6 * s, top + 0.5 * s], fill=BLACK)
        return
    middle = y_of(4)
    if value == "quarter":
        points = [
            (cx - 0.2 * s, middle - 1.4 * s),
            (cx + 0.35 * s, middle - 0.6 * s),
            (cx - 0.3 * s, middle),
            (cx + 0.35 * s, middle + 0.7 * s),
            (cx - 0.15 * s, middle + 1.4 * s),
        ]
        pen.draw.line(points, fill=BLACK, width=round(0.3 * s), joint="curve")
        return
    pen.draw.ellipse([cx - 0.5 * s, middle - 0.9 * s, cx - 0.05 * s, middle - 0.45 * s], fill=BLACK)
    pen.line(cx - 0.3 * s, middle - 0.55 * s, cx + 0.4 * s, middle - 0.85 * s, 0.15 * s)
    pen.line(cx + 0.4 * s, middle - 0.85 * s, cx - 0.1 * s, middle + 0.8 * s, 0.15 * s)


def named(name: str, value: str = "quarter", **kwargs) -> Note:
    return Note(position=TREBLE_POSITIONS[name], value=value, **kwargs)


def to_png(image: Image.Image) -> bytes:
    import io

    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


def to_jpeg(image: Image.Image) -> bytes:
    import io

    buffer = io.BytesIO()
    image.convert("RGB").save(buffer, format="JPEG", quality=92)
    return buffer.getvalue()


def to_pdf(images: list[Image.Image]) -> bytes:
    import io

    buffer = io.BytesIO()
    first, *rest = [image.convert("RGB") for image in images]
    first.save(buffer, format="PDF", save_all=True, append_images=rest, resolution=200)
    return buffer.getvalue()
