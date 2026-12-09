"""
Finds the music on a preprocessed page: staves, then the symbols on each one.

The approach is classical optical music recognition, sized for clean printed single-staff
music. Staff lines are the longest horizontal runs on the page and come in fives at even
spacing; that spacing (the staff space, `s` below) sets the scale for every other test.
With the lines erased, noteheads are the blobs that survive an opening a half space wide in
both directions (hollow heads are filled in first), stems are long vertical runs beside a head,
and beams or flags are counted where they cross a column next to the stem tip. Every symbol
also carries a confidence, so the editor can point the author at the guesses.
"""

from dataclasses import dataclass, field

import numpy as np

from app.services.omr.components import (
    Component,
    closing,
    fill_holes,
    label_components,
    longest_runs,
    opening,
)


@dataclass
class Staff:
    lines: list[float]
    """Line centres, top to bottom."""
    bands: list[tuple[int, int]]
    """Each line's first and last row."""
    thickness: int
    left: int
    right: int

    @property
    def space(self) -> float:
        return (self.lines[4] - self.lines[0]) / 4

    @property
    def top(self) -> float:
        return self.lines[0]

    @property
    def bottom(self) -> float:
        return self.lines[4]


@dataclass
class NoteHead:
    x: float
    y: float
    position: int
    """Half spaces above the bottom line."""
    filled: bool
    stem: int
    """+1 stem up, -1 stem down, 0 none."""
    beams: int
    """Beams or flags on the stem."""
    dotted: bool
    alter: int | None
    """An accidental written beside the head, or None."""
    confidence: float
    width: float


@dataclass
class Rest:
    x: float
    beats: float
    confidence: float


@dataclass
class StaffReading:
    staff: Staff
    clef: str
    """'treble' or 'bass'."""
    clef_confident: bool
    fifths: int | None
    """Sharps (positive) or flats (negative) in the key signature; None if none was seen."""
    heads: list[NoteHead] = field(default_factory=list)
    rests: list[Rest] = field(default_factory=list)
    barlines: list[float] = field(default_factory=list)


# ----------------------------------------------------------------------------- staves


def find_staves(ink: np.ndarray) -> list[Staff]:
    """Groups of five evenly spaced, long, thin horizontal lines."""
    height, width = ink.shape
    # Ink per row, not the longest unbroken run: a line left a little jagged by scanning or
    # straightening breaks into pieces but still darkens its rows end to end.
    rows = ink.sum(axis=1)
    if rows.max(initial=0) < 0.2 * width or longest_runs(ink).max(initial=0) < 0.05 * width:
        return []
    candidate = rows >= max(0.2 * width, 0.5 * rows.max())

    bands: list[tuple[int, int]] = []
    row = 0
    while row < height:
        if candidate[row]:
            start = row
            while row + 1 < height and candidate[row + 1]:
                row += 1
            bands.append((start, row))
        row += 1

    staves: list[Staff] = []
    i = 0
    while i + 5 <= len(bands):
        group = bands[i : i + 5]
        centres = [(a + b) / 2 for a, b in group]
        gaps = np.diff(centres)
        median = float(np.median(gaps))
        thickness = max(b - a + 1 for a, b in group)
        even = median >= 6 and all(abs(g - median) <= 0.25 * median for g in gaps)
        if even and thickness <= median / 2.5:
            hits = sum(ink[int(round(c))].astype(np.int32) for c in centres)
            columns = np.nonzero(hits >= 4)[0]
            staves.append(
                Staff(
                    lines=centres,
                    bands=group,
                    thickness=thickness,
                    left=int(columns.min()) if len(columns) else 0,
                    right=int(columns.max()) + 1 if len(columns) else width,
                )
            )
            i += 5
        else:
            i += 1
    return staves


def _erase_band(ink: np.ndarray, r0: int, r1: int, limit: int, left: int, right: int) -> None:
    """Erases a horizontal line where nothing crosses it: the vertical run through it is short."""
    height = ink.shape[0]
    r0, r1 = max(0, r0), min(height - 1, r1)
    if r0 > r1:
        return
    band = ink[r0 : r1 + 1, left:right]
    present = band.any(axis=0)
    up = np.zeros(right - left, dtype=np.int32)
    down = np.zeros(right - left, dtype=np.int32)
    going_up = present.copy()
    going_down = present.copy()
    for k in range(1, limit + 2):
        if r0 - k >= 0:
            going_up &= ink[r0 - k, left:right]
            up += going_up
        if r1 + k < height:
            going_down &= ink[r1 + k, left:right]
            down += going_down
    total = (r1 - r0 + 1) + up + down
    erase = present & (total <= limit)
    ink[r0 : r1 + 1, left:right][:, erase] = False


def remove_staff_lines(ink: np.ndarray, staff: Staff) -> np.ndarray:
    """A copy of `ink` with the staff's lines and its likely ledger lines erased."""
    cleaned = ink.copy()
    t = staff.thickness
    limit = t + max(1, t // 2)
    s = staff.space
    left = max(0, staff.left - int(s))
    right = min(ink.shape[1], staff.right + int(s))
    for r0, r1 in staff.bands:
        _erase_band(cleaned, r0, r1, limit, left, right)
    half = t / 2
    for k in range(1, 5):
        for y in (staff.top - k * s, staff.bottom + k * s):
            _erase_band(
                cleaned, int(round(y - half)) - 1, int(round(y + half)), limit + 2, left, right
            )
    return cleaned


# ---------------------------------------------------------------------------- symbols


def _run_from(column: np.ndarray) -> int:
    """How many leading entries are True."""
    if len(column) == 0 or not column[0]:
        return 0
    falses = np.nonzero(~column)[0]
    return int(falses[0]) if len(falses) else len(column)


def _count_runs(column: np.ndarray, min_length: int) -> int:
    padded = np.concatenate(([False], column, [False])).astype(np.int8)
    edges = np.diff(padded)
    starts = np.nonzero(edges == 1)[0]
    ends = np.nonzero(edges == -1)[0]
    return int(np.sum((ends - starts) >= min_length))


def read_staff(ink: np.ndarray, staff: Staff, region_top: int, region_bottom: int) -> StaffReading:
    """Reads one staff's clef, key signature, notes, rests and barlines."""
    s = staff.space
    cleaned_page = remove_staff_lines(ink, staff)
    region = cleaned_page[region_top:region_bottom, :]
    t = staff.thickness
    mended = closing(region, t + 2, axis=0)
    _labels, parts = label_components(mended)
    lines = [y - region_top for y in staff.lines]
    top, bottom = lines[0], lines[4]

    # Header: the clef is the first tall shape at the staff's start.
    parts.sort(key=lambda c: c.left)
    clef_part = next(
        (
            c
            for c in parts
            if c.left < staff.left + 6 * s
            and c.height >= 2.5 * s
            and c.width >= 0.8 * s
            and c.bottom > top
            and c.top < bottom
        ),
        None,
    )
    if clef_part is None:
        clef, clef_confident = "treble", False
    elif clef_part.height >= 5 * s:
        clef, clef_confident = "treble", True
    elif clef_part.top <= top + 0.5 * s and clef_part.bottom <= bottom:
        clef, clef_confident = "bass", True
    else:
        clef, clef_confident = "treble", False
    header_end = clef_part.right if clef_part else staff.left

    # Key signature: accidental-sized shapes straight after the clef.
    accidentals_in_key: list[str] = []
    cursor = header_end
    for c in parts:
        if c.left < cursor or c.left > cursor + 2 * s:
            continue
        kind = _accidental_kind(region, c, s)
        if kind in ("sharp", "flat"):
            accidentals_in_key.append(kind)
            cursor = c.right
    if accidentals_in_key:
        kinds = set(accidentals_in_key)
        fifths = len(accidentals_in_key) * (1 if kinds == {"sharp"} else -1)
        if len(kinds) > 1:
            fifths = None
        header_end = cursor
    else:
        fifths = None

    # Time signature: two digit-sized shapes stacked in the staff, after the key. The digits
    # often touch the middle line, which joins them into one shape the height of the staff.
    for c in parts:
        if c.left < header_end or c.left > header_end + 3 * s:
            continue
        if (
            3 * s <= c.height <= 4.8 * s
            and 0.8 * s <= c.width <= 2.8 * s
            and abs(c.center_y - (top + bottom) / 2) <= 0.6 * s
        ):
            header_end = c.right
            break
        stacked = [
            d
            for d in parts
            if abs(d.center_x - c.center_x) < 0.8 * s
            and 1.2 * s <= d.height <= 2.6 * s
            and top - 0.5 * s <= d.top
            and d.bottom <= bottom + 0.5 * s
        ]
        if len(stacked) >= 2:
            header_end = max(d.right for d in stacked)
            break

    # Noteheads: fill hollow heads, then keep what survives a half-space opening both ways.
    filled_in = fill_holes(mended)
    size = max(3, int(round(0.5 * s)))
    solid = opening(opening(filled_in, size, axis=1), size, axis=0)
    _solid_labels, blobs = label_components(solid)

    heads: list[NoteHead] = []
    used_parts: set[int] = set()
    for blob in blobs:
        if blob.left < header_end + 0.3 * s:
            continue
        if not (0.9 * s <= blob.width <= 2.4 * s) or blob.height < 0.6 * s:
            continue
        stack = max(1, int(round(blob.height / (0.95 * s))))
        # Heads only touch when a chord has a second in it; anything taller that is head-wide
        # is a thick barline or a clef fragment.
        if stack > 2:
            continue
        # After the opening an oval fills up to ~0.9 of its box; a solid rectangle (a rest) all.
        if blob.height > 1.45 * s * stack or not 0.55 <= blob.fill <= 0.94:
            continue
        for k in range(stack):
            piece_top = blob.top + k * blob.height / stack
            piece_bottom = blob.top + (k + 1) * blob.height / stack
            head = _read_head(region, blob, piece_top, piece_bottom, s, lines, stack)
            if head is not None:
                heads.append(head)
        used_parts.add(int(_labels[int(blob.center_y), int(blob.center_x)]))

    # Dots and accidentals beside heads.
    for c in parts:
        if c.label in used_parts:
            continue
        if 0.2 * s <= c.width <= 0.7 * s and 0.2 * s <= c.height <= 0.7 * s and c.fill > 0.45:
            for head in heads:
                if (
                    0.1 * s <= c.left - (head.x + head.width / 2) <= 1.4 * s
                    and abs(c.center_y - head.y) <= 0.8 * s
                ):
                    head.dotted = True
                    used_parts.add(c.label)
                    break
            continue
        kind = _accidental_kind(region, c, s)
        if kind is None or c.left < header_end:
            continue
        for head in heads:
            gap = (head.x - head.width / 2) - c.right
            if -0.2 * s <= gap <= 1.5 * s and abs(c.center_y - head.y) <= 1.6 * s:
                head.alter = {"sharp": 1, "flat": -1, "natural": 0}[kind]
                if kind == "natural":
                    head.confidence *= 0.8
                used_parts.add(c.label)
                break

    # Barlines and rests among what is left.
    barlines: list[float] = []
    rests: list[Rest] = []
    for c in parts:
        if c.label in used_parts or c.left < header_end:
            continue
        if (
            c.width <= 0.7 * s
            and abs(c.top - top) <= 0.6 * s
            and abs(c.bottom - 1 - bottom) <= 0.6 * s
        ):
            if not barlines or c.center_x - barlines[-1] > 1.5 * s:
                barlines.append(c.center_x)
            continue
        rest = _read_rest(c, s, lines)
        if rest is not None:
            rests.append(rest)

    return StaffReading(
        staff=staff,
        clef=clef,
        clef_confident=clef_confident,
        fifths=fifths,
        heads=sorted(heads, key=lambda h: (h.x, -h.position)),
        rests=sorted(rests, key=lambda r: r.x),
        barlines=sorted(barlines),
    )


def _read_head(
    region: np.ndarray,
    blob: Component,
    piece_top: float,
    piece_bottom: float,
    s: float,
    lines: list[float],
    stack: int,
) -> NoteHead | None:
    confidence = 1.0
    y = (piece_top + piece_bottom - 1) / 2
    x = blob.center_x
    raw = (lines[4] - y) / (s / 2)
    position = int(round(raw))
    residual = abs(raw - position)
    if residual > 0.3:
        confidence *= 0.55
    if stack > 1:
        confidence *= 0.85

    # Filled or hollow: how much of the head's own box is ink before holes were filled.
    t, b = int(piece_top), max(int(piece_top) + 1, int(piece_bottom))
    box = region[t:b, blob.left : blob.right]
    ink_share = float(box.mean()) if box.size else 0.0
    filled = ink_share >= 0.62
    if 0.5 <= ink_share <= 0.72:
        confidence *= 0.6

    aspect = blob.width / max(1.0, (piece_bottom - piece_top))
    if not 1.0 <= aspect <= 2.3:
        confidence *= 0.7

    # Stems: a long vertical run beside the head, up on the right or down on the left.
    height = region.shape[0]
    cy = int(round(y))
    # A stem leaves the head near its middle, but a tilted oval is thin at its ends, so the
    # run is measured from several starting rows and the furthest reach kept.
    starts = range(max(0, cy - int(0.3 * s)), min(height, cy + int(0.3 * s) + 1))
    best_up, up_x = 0, None
    for col in range(int(blob.right - 0.35 * s), int(blob.right + 0.2 * s) + 1):
        if 0 <= col < region.shape[1]:
            for start in starts:
                run = cy - (start - _run_from(region[: start + 1, col][::-1]))
                if region[start, col] and run > best_up:
                    best_up, up_x = run, col
    best_down, down_x = 0, None
    for col in range(int(blob.left - 0.2 * s), int(blob.left + 0.35 * s) + 1):
        if 0 <= col < region.shape[1]:
            for start in starts:
                run = start + _run_from(region[start:, col]) - cy
                if region[start, col] and run > best_down:
                    best_down, down_x = run, col
    min_stem = 2.2 * s
    stem = 0
    beams = 0
    if max(best_up, best_down) >= min_stem:
        if best_up >= best_down:
            stem, stem_x, length = 1, up_x, best_up
            tip = cy - length
            rows = slice(max(0, tip), max(0, int(tip + 2.5 * s)))
        else:
            stem, stem_x, length = -1, down_x, best_down
            tip = min(height - 1, cy + length)
            rows = slice(max(0, int(tip - 2.5 * s)), tip + 1)
        if length < 2.8 * s:
            confidence *= 0.75
        for offset in (-0.6 * s, 0.6 * s):
            col = int(round(stem_x + offset))
            if 0 <= col < region.shape[1]:
                beams = max(beams, _count_runs(region[rows, col], max(2, int(0.25 * s))))
        beams = min(beams, 3)
    elif max(best_up, best_down) >= 1.4 * s:
        confidence *= 0.6

    if not filled:
        beams = 0
    return NoteHead(
        x=x,
        y=y,
        position=position,
        filled=filled,
        stem=stem,
        beams=beams,
        dotted=False,
        alter=None,
        confidence=confidence,
        width=float(blob.width),
    )


def _accidental_kind(region: np.ndarray, c: Component, s: float) -> str | None:
    """'sharp', 'flat' or 'natural' for an accidental-shaped component, else None."""
    if not (1.8 * s <= c.height <= 3.8 * s and 0.4 * s <= c.width <= 1.5 * s):
        return None
    box = region[c.top : c.bottom, c.left : c.right]
    upper = box[: box.shape[0] // 2].sum()
    lower = box[box.shape[0] // 2 :].sum()
    # A flat's bulb puts most of its ink in the lower half; its stem runs up alone.
    if lower > 1.6 * max(1, upper):
        return "flat"
    if c.width >= 0.8 * s:
        return "sharp"
    return "natural"


def _read_rest(c: Component, s: float, lines: list[float]) -> Rest | None:
    middle = lines[2]
    if 0.8 * s <= c.width <= 1.7 * s and 0.3 * s <= c.height <= 0.8 * s and c.fill > 0.7:
        # A whole rest hangs from the second line; a half rest sits on the middle line.
        if abs(c.top - lines[1]) <= 0.35 * s:
            return Rest(x=c.center_x, beats=4.0, confidence=0.75)
        if abs(c.bottom - 1 - lines[2]) <= 0.35 * s:
            return Rest(x=c.center_x, beats=2.0, confidence=0.75)
        return None
    centred = abs(c.center_y - middle) <= 1.2 * s
    if centred and 0.5 * s <= c.width <= 1.4 * s:
        if 2.2 * s <= c.height <= 3.4 * s:
            return Rest(x=c.center_x, beats=1.0, confidence=0.7)
        if 1.2 * s <= c.height < 2.2 * s:
            return Rest(x=c.center_x, beats=0.5, confidence=0.6)
    return None


def staff_regions(staves: list[Staff], height: int) -> list[tuple[int, int]]:
    """The rows each staff owns: out to five spaces, never past halfway to its neighbour."""
    regions = []
    for i, staff in enumerate(staves):
        reach = 5 * staff.space
        top = staff.top - reach
        bottom = staff.bottom + reach
        if i > 0:
            top = max(top, (staves[i - 1].bottom + staff.top) / 2)
        if i + 1 < len(staves):
            bottom = min(bottom, (staff.bottom + staves[i + 1].top) / 2)
        regions.append((max(0, int(top)), min(height, int(bottom) + 1)))
    return regions
