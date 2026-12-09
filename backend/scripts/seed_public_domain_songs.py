"""
Seed script for User Story #12: 40 complete public-domain song scenarios with
authorship notes, work titles, source names, and source URLs.

Usage (from backend/):
    uv run python scripts/seed_public_domain_songs.py            # write to Firestore
    uv run python scripts/seed_public_domain_songs.py --dry-run  # validate & preview
    uv run python scripts/seed_public_domain_songs.py --clean    # delete seeded docs
"""

from __future__ import annotations

import re
import sys
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts.seed_training_catalog import (  # noqa: E402
    ADMIN_UID,
    DEFAULT_SCORING_RULES,
    _duration_ms,
    ensure_admin_user,
)

SCENARIO_PREFIX = "pd_"

_NOTE_OFFSETS = {
    "C": 0,
    "D": 2,
    "E": 4,
    "F": 5,
    "G": 7,
    "A": 9,
    "B": 11,
}
_TOKEN_RE = re.compile(r"^([A-GR])([#b]?)(-?\d)?:(\d+(?:\.\d+)?)$")


def parse_melody(tokens: str) -> list[tuple[int, float, float]]:
    """Parse space-separated tokens like 'C4:1 D4:0.5 R:0.5 E4:2' into (midi, startBeat, durBeats)."""
    notes: list[tuple[int, float, float]] = []
    beat = 0.0
    for raw in tokens.split():
        match = _TOKEN_RE.match(raw)
        if not match:
            raise ValueError(f"Invalid melody token: {raw!r}")
        letter, accidental, octave_str, dur_str = match.groups()
        dur = float(dur_str)
        if letter == "R":
            beat += dur
            continue
        if octave_str is None:
            raise ValueError(f"Missing octave in token: {raw!r}")
        midi = (int(octave_str) + 1) * 12 + _NOTE_OFFSETS[letter]
        if accidental == "#":
            midi += 1
        elif accidental == "b":
            midi -= 1
        notes.append((midi, beat, dur))
        beat += dur
    return notes


@dataclass(frozen=True)
class SongSpec:
    slug: str
    title: str
    composer: str
    source_name: str
    source_url: str
    instrument: str
    difficulty: int
    bpm: int
    melody: str
    time_sig: tuple[int, int] = (4, 4)
    key_signature: int = 0
    genres: list[str] = field(default_factory=list)
    tags: list[str] = field(default_factory=list)

    @property
    def description(self) -> str:
        return (
            f"Work: {self.title}. "
            f"Authorship: {self.composer} (Public Domain). "
            f"Source: {self.source_name} ({self.source_url})."
        )


PUBLIC_DOMAIN_SONGS: list[SongSpec] = [
    SongSpec(
        slug="ode_to_joy",
        title="Ode to Joy (Symphony No. 9)",
        composer="Ludwig van Beethoven (1824)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Symphony_No.9,_Op.125_(Beethoven,_Ludwig_van)",
        instrument="piano",
        difficulty=2,
        bpm=112,
        melody=(
            "E4:1 E4:1 F4:1 G4:1 G4:1 F4:1 E4:1 D4:1 "
            "C4:1 C4:1 D4:1 E4:1 E4:1.5 D4:0.5 D4:2 "
            "E4:1 E4:1 F4:1 G4:1 G4:1 F4:1 E4:1 D4:1 "
            "C4:1 C4:1 D4:1 E4:1 D4:1.5 C4:0.5 C4:2"
        ),
        tags=["classical", "beethoven", "beginner"],
    ),
    SongSpec(
        slug="twinkle_twinkle",
        title="Twinkle, Twinkle, Little Star",
        composer="Traditional French Melody (Ah! vous dirai-je, maman, 1761)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Ah!_vous_dirai-je,_maman_(Anonymous)",
        instrument="piano",
        difficulty=1,
        bpm=104,
        melody=(
            "C4:1 C4:1 G4:1 G4:1 A4:1 A4:1 G4:2 "
            "F4:1 F4:1 E4:1 E4:1 D4:1 D4:1 C4:2 "
            "G4:1 G4:1 F4:1 F4:1 E4:1 E4:1 D4:2 "
            "G4:1 G4:1 F4:1 F4:1 E4:1 E4:1 D4:2 "
            "C4:1 C4:1 G4:1 G4:1 A4:1 A4:1 G4:2 "
            "F4:1 F4:1 E4:1 E4:1 D4:1 D4:1 C4:2"
        ),
        genres=["folk"],
        tags=["traditional", "beginner", "lullaby"],
    ),
    SongSpec(
        slug="fur_elise",
        title="Für Elise (Bagatelle No. 25, WoO 59)",
        composer="Ludwig van Beethoven (1810)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/F%C3%BCr_Elise,_WoO_59_(Beethoven,_Ludwig_van)",
        instrument="piano",
        difficulty=5,
        bpm=126,
        time_sig=(3, 8),
        melody=(
            "E5:0.5 D#5:0.5 E5:0.5 D#5:0.5 E5:0.5 B4:0.5 D5:0.5 C5:0.5 A4:1 R:0.5 "
            "C4:0.5 E4:0.5 A4:0.5 B4:1 R:0.5 E4:0.5 G#4:0.5 B4:0.5 C5:1 R:0.5 "
            "E4:0.5 E5:0.5 D#5:0.5 E5:0.5 D#5:0.5 E5:0.5 B4:0.5 D5:0.5 C5:0.5 A4:1 R:0.5 "
            "C4:0.5 E4:0.5 A4:0.5 B4:1 R:0.5 E4:0.5 C5:0.5 B4:0.5 A4:1.5"
        ),
        tags=["classical", "beethoven", "piano"],
    ),
    SongSpec(
        slug="minuet_in_g",
        title="Minuet in G Major, BWV Anh. 114",
        composer="Christian Petzold (Notebook for Anna Magdalena Bach, 1725)",
        source_name="Mutopia Project",
        source_url="https://www.mutopiaproject.org/cgibin/piece-info.cgi?id=117",
        instrument="piano",
        difficulty=4,
        bpm=116,
        time_sig=(3, 4),
        key_signature=1,
        melody=(
            "D5:1 G4:0.5 A4:0.5 B4:0.5 C5:0.5 D5:1 G4:1 G4:1 "
            "E5:1 C5:0.5 D5:0.5 E5:0.5 F#5:0.5 G5:1 G4:1 G4:1 "
            "C5:1 D5:0.5 C5:0.5 B4:0.5 A4:0.5 B4:1 C5:0.5 B4:0.5 A4:0.5 G4:0.5 "
            "F#4:1 G4:0.5 A4:0.5 B4:0.5 G4:0.5 A4:3"
        ),
        tags=["classical", "baroque", "bach"],
    ),
    SongSpec(
        slug="canon_in_d",
        title="Canon in D Major (Melody)",
        composer="Johann Pachelbel (c. 1680)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Canon_and_Gigue_in_D_major_(Pachelbel,_Johann)",
        instrument="piano",
        difficulty=4,
        bpm=76,
        key_signature=2,
        melody=(
            "F#5:2 E5:2 D5:2 C#5:2 B4:2 A4:2 B4:2 C#5:2 "
            "D5:1 C#5:1 B4:1 A4:1 G4:1 F#4:1 G4:1 E4:1 "
            "D4:0.5 F#4:0.5 A4:0.5 G4:0.5 F#4:0.5 D4:0.5 F#4:0.5 E4:0.5 "
            "D4:0.5 B3:0.5 D4:0.5 A4:0.5 G4:0.5 B4:0.5 A4:0.5 G4:0.5 F#4:2"
        ),
        tags=["classical", "baroque", "pachelbel"],
    ),
    SongSpec(
        slug="eine_kleine_nachtmusik",
        title="Eine kleine Nachtmusik, K. 525 (Allegro)",
        composer="Wolfgang Amadeus Mozart (1787)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Eine_kleine_Nachtmusik,_K.525_(Mozart,_Wolfgang_Amadeus)",
        instrument="piano",
        difficulty=5,
        bpm=132,
        key_signature=1,
        melody=(
            "G4:1.5 D4:0.5 G4:1.5 D4:0.5 G4:0.5 D4:0.5 G4:0.5 B4:0.5 D5:1 R:1 "
            "C5:1.5 A4:0.5 C5:1.5 A4:0.5 C5:0.5 A4:0.5 F#4:0.5 A4:0.5 D4:1 R:1 "
            "G4:1 G4:1.5 B4:0.5 A4:0.5 G4:0.5 G4:0.5 F#4:0.5 F#4:1.5 A4:0.5 "
            "C5:0.5 F#4:0.5 A4:0.5 G4:0.5 G4:2"
        ),
        tags=["classical", "mozart"],
    ),
    SongSpec(
        slug="turkish_march",
        title="Rondo Alla Turca (Piano Sonata No. 11, K. 331)",
        composer="Wolfgang Amadeus Mozart (1783)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Piano_Sonata_No.11_in_A_major,_K.331/300i_(Mozart,_Wolfgang_Amadeus)",
        instrument="piano",
        difficulty=7,
        bpm=124,
        time_sig=(2, 4),
        melody=(
            "B4:0.25 A4:0.25 G#4:0.25 A4:0.25 C5:0.5 R:0.5 "
            "D5:0.25 C5:0.25 B4:0.25 C5:0.25 E5:0.5 R:0.5 "
            "F5:0.25 E5:0.25 D#5:0.25 E5:0.25 B5:0.25 A5:0.25 G#5:0.25 A5:0.25 "
            "B5:0.25 A5:0.25 G#5:0.25 A5:0.25 C6:1 "
            "A5:0.5 C6:0.5 B5:0.5 A5:0.5 G5:0.5 A5:0.5 B5:0.5 A5:0.5 G5:0.5 F#5:0.5 E5:1"
        ),
        tags=["classical", "mozart", "advanced"],
    ),
    SongSpec(
        slug="morning_mood",
        title="Morning Mood (Peer Gynt Suite No. 1)",
        composer="Edvard Grieg (1875)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Peer_Gynt_Suite_No.1,_Op.46_(Grieg,_Edvard)",
        instrument="woodwind",
        difficulty=3,
        bpm=84,
        time_sig=(6, 8),
        key_signature=4,
        melody=(
            "B4:0.5 G#4:0.5 F#4:0.5 E4:0.5 F#4:0.5 G#4:0.5 "
            "B4:0.5 G#4:0.5 F#4:0.5 E4:0.5 F#4:0.5 G#4:0.5 "
            "B4:0.5 G#4:0.5 B4:0.5 C#5:0.5 G#4:0.5 C#5:0.5 "
            "B4:0.5 G#4:0.5 F#4:0.5 E4:1.5"
        ),
        tags=["classical", "romantic", "grieg"],
    ),
    SongSpec(
        slug="mountain_king",
        title="In the Hall of the Mountain King (Peer Gynt)",
        composer="Edvard Grieg (1875)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Peer_Gynt_Suite_No.1,_Op.46_(Grieg,_Edvard)",
        instrument="piano",
        difficulty=6,
        bpm=128,
        key_signature=2,
        melody=(
            "B3:0.5 C#4:0.5 D4:0.5 E4:0.5 F#4:0.5 D4:0.5 F#4:1 "
            "F4:0.5 C#4:0.5 F4:1 E4:0.5 C4:0.5 E4:1 "
            "B3:0.5 C#4:0.5 D4:0.5 E4:0.5 F#4:0.5 D4:0.5 F#4:0.5 B4:0.5 "
            "A4:0.5 F#4:0.5 D4:0.5 F#4:0.5 A4:2"
        ),
        tags=["classical", "romantic", "grieg"],
    ),
    SongSpec(
        slug="brahms_lullaby",
        title="Wiegenlied (Brahms' Lullaby, Op. 49 No. 4)",
        composer="Johannes Brahms (1868)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/5_Lieder,_Op.49_(Brahms,_Johannes)",
        instrument="vocals",
        difficulty=2,
        bpm=88,
        time_sig=(3, 4),
        melody=(
            "E4:0.5 E4:0.5 G4:1.5 E4:0.5 E4:1 G4:1 R:1 "
            "E4:0.5 G4:0.5 C5:1 B4:1 A4:1 A4:1 G4:1 R:1 "
            "D4:0.5 E4:0.5 F4:1 D4:1 D4:0.5 E4:0.5 F4:1 R:1 "
            "D4:0.5 F4:0.5 B4:0.5 A4:0.5 G4:1 B4:1 C5:2"
        ),
        tags=["classical", "brahms", "lullaby"],
    ),
    SongSpec(
        slug="greensleeves",
        title="Greensleeves",
        composer="Traditional English Ballad (c. 1580)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Greensleeves_(Anonymous)",
        instrument="guitar",
        difficulty=4,
        bpm=92,
        time_sig=(6, 8),
        melody=(
            "A4:0.5 C5:1 D5:0.5 E5:0.75 F5:0.25 E5:0.5 D5:1 B4:0.5 G4:0.75 A4:0.25 B4:0.5 "
            "C5:1 A4:0.5 A4:0.75 G#4:0.25 A4:0.5 B4:1 G#4:0.5 E4:1.5 "
            "A4:0.5 C5:1 D5:0.5 E5:0.75 F5:0.25 E5:0.5 D5:1 B4:0.5 G4:0.75 A4:0.25 B4:0.5 "
            "C5:0.75 B4:0.25 A4:0.5 G#4:0.75 F#4:0.25 G#4:0.5 A4:1.5"
        ),
        genres=["folk"],
        tags=["traditional", "english", "guitar"],
    ),
    SongSpec(
        slug="scarborough_fair",
        title="Scarborough Fair",
        composer="Traditional English Folk Ballad",
        source_name="Choral Public Domain Library (CPDL)",
        source_url="https://www.cpdl.org/wiki/index.php/Scarborough_Fair_(Traditional)",
        instrument="guitar",
        difficulty=3,
        bpm=96,
        time_sig=(3, 4),
        melody=(
            "D4:2 D4:1 A4:2 A4:1 E4:1.5 F4:0.5 E4:1 D4:3 "
            "R:1 A4:1 C5:1 D5:2 C5:1 A4:1 B4:1 G4:1 A4:3 "
            "R:1 D5:1 D5:1 D5:2 C5:1 A4:1.5 G4:0.5 F4:1 E4:2 C4:1 "
            "D4:2 A4:1 G4:2 F4:1 E4:1.5 D4:0.5 C4:1 D4:3"
        ),
        genres=["folk"],
        tags=["traditional", "dorian", "english"],
    ),
    SongSpec(
        slug="amazing_grace",
        title="Amazing Grace",
        composer="John Newton (lyrics, 1779) & William Walker (tune 'New Britain', 1835)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200149084/",
        instrument="vocals",
        difficulty=2,
        bpm=84,
        time_sig=(3, 4),
        key_signature=1,
        melody=(
            "D4:1 G4:2 B4:0.5 G4:0.5 B4:2 A4:1 G4:2 E4:1 D4:2 "
            "D4:1 G4:2 B4:0.5 G4:0.5 B4:2 A4:1 D5:3 "
            "B4:1 D5:1.5 B4:0.5 D5:0.5 B4:0.5 G4:2 D4:1 E4:1.5 G4:0.5 G4:0.5 E4:0.5 D4:2 "
            "D4:1 G4:2 B4:0.5 G4:0.5 B4:2 A4:1 G4:3"
        ),
        genres=["folk"],
        tags=["hymn", "traditional", "vocals"],
    ),
    SongSpec(
        slug="auld_lang_syne",
        title="Auld Lang Syne",
        composer="Robert Burns (1788) & Traditional Scottish Air",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200000001/",
        instrument="vocals",
        difficulty=2,
        bpm=96,
        key_signature=-1,
        melody=(
            "C4:1 F4:1.5 F4:0.5 F4:1 A4:1 G4:1.5 F4:0.5 G4:1 A4:1 "
            "F4:1.5 F4:0.5 A4:1 C5:1 D5:3 "
            "D5:1 C5:1.5 A4:0.5 A4:1 F4:1 G4:1.5 F4:0.5 G4:1 A4:1 "
            "F4:1.5 D4:0.5 D4:1 C4:1 F4:3"
        ),
        genres=["folk"],
        tags=["scottish", "traditional", "vocals"],
    ),
    SongSpec(
        slug="danny_boy",
        title="Danny Boy (Londonderry Air)",
        composer="Frederic Weatherly (1913) & Traditional Irish Air",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Londonderry_Air_(Anonymous)",
        instrument="vocals",
        difficulty=4,
        bpm=76,
        melody=(
            "B3:0.5 C4:0.5 D4:0.5 E4:1.5 D4:0.5 E4:0.5 A4:0.5 G4:0.5 E4:0.5 D4:0.5 C4:0.5 A3:1 "
            "C4:0.5 E4:0.5 F4:0.5 G4:1.5 A4:0.5 G4:0.5 E4:0.5 C4:0.5 E4:0.5 D4:2 "
            "B3:0.5 C4:0.5 D4:0.5 E4:1.5 D4:0.5 E4:0.5 A4:0.5 G4:0.5 E4:0.5 D4:0.5 C4:0.5 A3:1 "
            "B3:0.5 C4:0.5 D4:0.5 E4:1.5 F4:0.5 E4:0.5 D4:0.5 C4:0.5 D4:0.5 C4:2"
        ),
        genres=["folk"],
        tags=["irish", "traditional", "vocals"],
    ),
    SongSpec(
        slug="frere_jacques",
        title="Frère Jacques",
        composer="Traditional French Round (c. 1780)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Fr%C3%A8re_Jacques_(Anonymous)",
        instrument="piano",
        difficulty=1,
        bpm=108,
        melody=(
            "C4:1 D4:1 E4:1 C4:1 C4:1 D4:1 E4:1 C4:1 "
            "E4:1 F4:1 G4:2 E4:1 F4:1 G4:2 "
            "G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:1 C4:1 "
            "G4:0.5 A4:0.5 G4:0.5 F4:0.5 E4:1 C4:1 "
            "C4:1 G3:1 C4:2 C4:1 G3:1 C4:2"
        ),
        genres=["folk"],
        tags=["french", "traditional", "beginner"],
    ),
    SongSpec(
        slug="mary_had_a_little_lamb",
        title="Mary Had a Little Lamb",
        composer="Sarah Josepha Hale & Lowell Mason (1830)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200154033/",
        instrument="piano",
        difficulty=1,
        bpm=112,
        melody=(
            "E4:1 D4:1 C4:1 D4:1 E4:1 E4:1 E4:2 "
            "D4:1 D4:1 D4:2 E4:1 G4:1 G4:2 "
            "E4:1 D4:1 C4:1 D4:1 E4:1 E4:1 E4:1 E4:1 "
            "D4:1 D4:1 E4:1 D4:1 C4:4"
        ),
        genres=["folk"],
        tags=["traditional", "beginner"],
    ),
    SongSpec(
        slug="row_row_row_your_boat",
        title="Row, Row, Row Your Boat",
        composer="Eliphalet Oram Lyte (1881)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200154034/",
        instrument="vocals",
        difficulty=1,
        bpm=100,
        time_sig=(6, 8),
        melody=(
            "C4:1.5 C4:1.5 C4:1 D4:0.5 E4:1.5 "
            "E4:1 D4:0.5 E4:1 F4:0.5 G4:3 "
            "C5:0.5 C5:0.5 C5:0.5 G4:0.5 G4:0.5 G4:0.5 "
            "E4:0.5 E4:0.5 E4:0.5 C4:0.5 C4:0.5 C4:0.5 "
            "G4:1 F4:0.5 E4:1 D4:0.5 C4:3"
        ),
        genres=["folk"],
        tags=["round", "traditional", "beginner"],
    ),
    SongSpec(
        slug="london_bridge",
        title="London Bridge Is Falling Down",
        composer="Traditional English Nursery Rhyme (c. 1744)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/London_Bridge_is_Falling_Down_(Anonymous)",
        instrument="piano",
        difficulty=1,
        bpm=112,
        melody=(
            "G4:1.5 A4:0.5 G4:1 F4:1 E4:1 F4:1 G4:2 "
            "D4:1 E4:1 F4:2 E4:1 F4:1 G4:2 "
            "G4:1.5 A4:0.5 G4:1 F4:1 E4:1 F4:1 G4:2 "
            "D4:2 G4:2 E4:1 C4:3"
        ),
        genres=["folk"],
        tags=["english", "traditional", "beginner"],
    ),
    SongSpec(
        slug="aura_lee",
        title="Aura Lee",
        composer="George R. Poulton & W. W. Fosdick (1861)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200001053/",
        instrument="guitar",
        difficulty=2,
        bpm=88,
        melody=(
            "G4:1 C5:1 B4:1 C5:1 D5:1 A4:1 D5:2 "
            "C5:1 B4:1 A4:1 B4:1 C5:4 "
            "G4:1 C5:1 B4:1 C5:1 D5:1 A4:1 D5:2 "
            "C5:1 B4:1 A4:1 B4:1 C5:4"
        ),
        genres=["folk"],
        tags=["american", "ballad", "guitar"],
    ),
    SongSpec(
        slug="oh_susanna",
        title="Oh! Susanna",
        composer="Stephen Foster (1848)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/sm1848.431060/",
        instrument="guitar",
        difficulty=3,
        bpm=116,
        melody=(
            "C4:0.5 D4:0.5 E4:1 G4:1 G4:1.5 A4:0.5 G4:1 E4:1 C4:1.5 D4:0.5 E4:1 E4:1 D4:1 C4:1 D4:2 "
            "C4:0.5 D4:0.5 E4:1 G4:1 G4:1.5 A4:0.5 G4:1 E4:1 C4:1.5 D4:0.5 E4:1 E4:1 D4:1 D4:1 C4:2 "
            "F4:2 F4:2 A4:1 A4:2 A4:1 G4:1 G4:1 E4:1 C4:1 D4:3 "
            "C4:0.5 D4:0.5 E4:1 G4:1 G4:1.5 A4:0.5 G4:1 E4:1 C4:1.5 D4:0.5 E4:1 E4:1 D4:1 D4:1 C4:2"
        ),
        genres=["folk"],
        tags=["american", "stephen foster", "guitar"],
    ),
    SongSpec(
        slug="camptown_races",
        title="Camptown Races",
        composer="Stephen Foster (1850)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/sm1850.471310/",
        instrument="piano",
        difficulty=2,
        bpm=120,
        melody=(
            "G4:0.5 G4:0.5 G4:0.5 E4:0.5 G4:0.5 A4:0.5 G4:0.5 E4:0.5 E4:1 D4:1 E4:1 D4:1 "
            "G4:0.5 G4:0.5 G4:0.5 E4:0.5 G4:0.5 A4:0.5 G4:0.5 E4:0.5 D4:1.5 E4:0.5 D4:1 C4:1 "
            "C4:1.5 C4:0.5 E4:1 G4:1 C5:3 R:1 A4:1.5 A4:0.5 C5:1 A4:1 G4:3 R:1 "
            "G4:0.5 G4:0.5 G4:0.5 E4:0.5 G4:0.5 A4:0.5 G4:0.5 E4:0.5 D4:1.5 E4:0.5 D4:1 C4:1"
        ),
        genres=["folk"],
        tags=["american", "stephen foster"],
    ),
    SongSpec(
        slug="yankee_doodle",
        title="Yankee Doodle",
        composer="Traditional American Tune (c. 1755)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200000025/",
        instrument="woodwind",
        difficulty=2,
        bpm=120,
        time_sig=(2, 4),
        melody=(
            "C4:0.5 C4:0.5 D4:0.5 E4:0.5 C4:0.5 E4:0.5 D4:1 "
            "C4:0.5 C4:0.5 D4:0.5 E4:0.5 C4:1 B3:1 "
            "C4:0.5 C4:0.5 D4:0.5 E4:0.5 F4:0.5 E4:0.5 D4:0.5 C4:0.5 "
            "B3:0.5 G3:0.5 A3:0.5 B3:0.5 C4:1 C4:1"
        ),
        genres=["folk"],
        tags=["american", "march", "traditional"],
    ),
    SongSpec(
        slug="when_the_saints",
        title="When the Saints Go Marching In",
        composer="Traditional American Spiritual (1896)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200197383/",
        instrument="woodwind",
        difficulty=3,
        bpm=124,
        melody=(
            "C4:1 E4:1 F4:1 G4:4 R:1 C4:1 E4:1 F4:1 G4:4 R:1 "
            "C4:1 E4:1 F4:1 G4:2 E4:2 C4:2 E4:2 D4:4 R:1 "
            "E4:1 E4:1 D4:1 C4:2 C4:1 E4:1 G4:2 G4:1 F4:3 R:1 "
            "E4:1 F4:1 G4:2 E4:2 C4:2 D4:2 C4:4"
        ),
        genres=["jazz"],
        tags=["spiritual", "jazz", "new orleans"],
    ),
    SongSpec(
        slug="swing_low_sweet_chariot",
        title="Swing Low, Sweet Chariot",
        composer="Wallace Willis (c. 1865)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200197495/",
        instrument="vocals",
        difficulty=3,
        bpm=84,
        melody=(
            "E4:1 C4:2 E4:1 C4:1 C4:0.5 A3:0.5 G3:2 "
            "C4:0.5 C4:0.5 C4:0.5 C4:0.5 E4:1 G4:1 G4:3 "
            "A4:0.5 G4:0.5 E4:1 C4:2 E4:1 C4:1 C4:0.5 A3:0.5 G3:2 "
            "C4:0.5 C4:0.5 C4:0.5 C4:0.5 E4:1 D4:1 C4:3"
        ),
        genres=["folk"],
        tags=["spiritual", "traditional", "vocals"],
    ),
    SongSpec(
        slug="shenandoah",
        title="Shenandoah",
        composer="Traditional American Folk Song (c. 1830)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200196390/",
        instrument="vocals",
        difficulty=3,
        bpm=76,
        melody=(
            "G3:1 C4:1.5 C4:0.5 C4:1 D4:0.5 E4:0.5 G4:1 F4:0.5 E4:0.5 A4:2 "
            "G4:1 A4:1 G4:1.5 E4:0.5 G4:1 E4:0.5 D4:0.5 C4:2 "
            "E4:1 G4:1 G4:1.5 G4:0.5 E4:1 C4:1 D4:1.5 C4:0.5 A3:2 "
            "G3:1 C4:1.5 D4:0.5 E4:1 G4:1 E4:1.5 D4:0.5 C4:3"
        ),
        genres=["folk"],
        tags=["american", "folk", "shanty"],
    ),
    SongSpec(
        slug="red_river_valley",
        title="Red River Valley",
        composer="Traditional North American Folk Song (c. 1879)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/lomaxbib000605/",
        instrument="guitar",
        difficulty=2,
        bpm=96,
        melody=(
            "G4:1 C5:1 E5:1 E5:1 E5:1 E5:1 D5:1 E5:1 D5:1 C5:3 "
            "G4:1 C5:1 E5:1 C5:1 E5:1 G5:1 F5:1 E5:1 D5:4 "
            "G5:1 F5:1 E5:1 E5:1 D5:1 C5:1 D5:1 E5:1 C5:1 A4:3 "
            "A4:1 G4:1 B4:1 D5:1 F5:1 E5:1 D5:1 C5:1 B4:1 C5:3"
        ),
        genres=["folk"],
        tags=["folk", "western", "guitar"],
    ),
    SongSpec(
        slug="home_on_the_range",
        title="Home on the Range",
        composer="Brewster M. Higley & Daniel E. Kelley (1873)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200000010/",
        instrument="guitar",
        difficulty=3,
        bpm=96,
        time_sig=(3, 4),
        melody=(
            "G3:1 C4:1 D4:1 E4:1.5 C4:0.5 B3:0.5 A3:0.5 F4:1 F4:1 F4:1 E4:1 F4:1 G4:1 "
            "C4:1 C4:1 C4:1 B3:1 C4:1 D4:3 "
            "G3:1 C4:1 D4:1 E4:1.5 C4:0.5 B3:0.5 A3:0.5 F4:1 F4:1 F4:1 F4:1 E4:1 D4:1 "
            "C4:1 B3:1 C4:1 D4:1 C4:1 B3:1 C4:3"
        ),
        genres=["folk"],
        tags=["american", "western", "folk"],
    ),
    SongSpec(
        slug="clementine",
        title="Oh My Darling, Clementine",
        composer="Percy Montrose (1884)",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/ihas.200033319/",
        instrument="guitar",
        difficulty=2,
        bpm=108,
        time_sig=(3, 4),
        melody=(
            "C4:0.75 C4:0.25 C4:1 G3:1 E4:0.75 E4:0.25 E4:1 C4:1 "
            "C4:0.75 E4:0.25 G4:1.5 G4:0.5 F4:0.5 E4:0.5 D4:2 "
            "D4:0.75 E4:0.25 F4:1 F4:1 E4:0.75 D4:0.25 E4:1 C4:1 "
            "C4:0.75 E4:0.25 D4:1 G3:1 B3:0.75 D4:0.25 C4:2"
        ),
        genres=["folk"],
        tags=["american", "folk", "waltz"],
    ),
    SongSpec(
        slug="waltzing_matilda",
        title="Waltzing Matilda",
        composer="Banjo Paterson & Christina Macpherson (1895)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Waltzing_Matilda_(Cowan,_Marie)",
        instrument="vocals",
        difficulty=3,
        bpm=112,
        melody=(
            "E4:1 E4:1 E4:1 E4:1 G4:1.5 E4:0.5 D4:1 C4:1 "
            "A3:1 C4:1 E4:1 G4:1 F4:1 E4:1 D4:2 "
            "E4:1 E4:1 E4:1 E4:1 G4:1.5 E4:0.5 D4:1 C4:1 "
            "A3:1 C4:1 D4:1 E4:1 D4:1 C4:1 C4:2"
        ),
        genres=["folk"],
        tags=["australian", "folk", "traditional"],
    ),
    SongSpec(
        slug="sakura_sakura",
        title="Sakura Sakura (Cherry Blossoms)",
        composer="Traditional Japanese Melody (Edo Period)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Sakura_Sakura_(Traditional)",
        instrument="woodwind",
        difficulty=3,
        bpm=84,
        melody=(
            "A4:1 A4:1 B4:2 A4:1 A4:1 B4:2 "
            "A4:1 B4:1 C5:1 B4:1 A4:1 B4:0.5 A4:0.5 F4:2 "
            "E4:1 C4:1 E4:1 F4:1 E4:1 E4:0.5 C4:0.5 B3:2 "
            "A4:1 B4:1 C5:1 B4:1 A4:1 B4:0.5 A4:0.5 F4:2 "
            "E4:1 C4:1 E4:1 F4:1 E4:1 E4:0.5 C4:0.5 B3:2 A4:1 A4:1 B4:2 A4:1 A4:1 B4:2"
        ),
        genres=["folk"],
        tags=["japanese", "traditional", "pentatonic"],
    ),
    SongSpec(
        slug="arirang",
        title="Arirang",
        composer="Traditional Korean Folk Song",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Arirang_(Traditional)",
        instrument="vocals",
        difficulty=3,
        bpm=88,
        time_sig=(3, 4),
        melody=(
            "C4:1.5 D4:0.5 C4:1 D4:1.5 E4:0.5 G4:1 A4:1.5 G4:0.5 E4:1 D4:3 "
            "C4:1.5 D4:0.5 E4:1 G4:1.5 A4:0.5 G4:1 E4:1.5 D4:0.5 C4:1 D4:3 "
            "G4:1.5 G4:0.5 G4:1 A4:1.5 G4:0.5 E4:1 G4:1.5 E4:0.5 D4:1 C4:3"
        ),
        genres=["folk"],
        tags=["korean", "traditional", "pentatonic"],
    ),
    SongSpec(
        slug="la_cucaracha",
        title="La Cucaracha",
        composer="Traditional Spanish / Mexican Folk Song",
        source_name="Library of Congress",
        source_url="https://www.loc.gov/item/jukebox-130541/",
        instrument="guitar",
        difficulty=4,
        bpm=126,
        time_sig=(3, 4),
        melody=(
            "C4:0.5 C4:0.5 C4:0.5 F4:1.5 A4:1 C4:0.5 C4:0.5 C4:0.5 F4:1.5 A4:1 "
            "F4:0.5 F4:0.5 E4:0.5 E4:0.5 D4:0.5 D4:0.5 C4:2 R:0.5 "
            "C4:0.5 C4:0.5 C4:0.5 E4:1.5 G4:1 C4:0.5 C4:0.5 C4:0.5 E4:1.5 G4:1 "
            "C5:0.5 D5:0.5 C5:0.5 Bb4:0.5 A4:0.5 G4:0.5 F4:2"
        ),
        genres=["folk"],
        tags=["mexican", "spanish", "folk"],
    ),
    SongSpec(
        slug="o_sole_mio",
        title="O Sole Mio (Chorus Theme)",
        composer="Eduardo di Capua & Giovanni Capurro (1898)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/'O_sole_mio_(Di_Capua,_Eduardo)",
        instrument="vocals",
        difficulty=5,
        bpm=92,
        melody=(
            "G4:1.5 F4:0.5 E4:1 D4:1 C4:2 R:1 "
            "C4:0.5 D4:0.5 E4:1.5 D4:0.5 C4:1 B3:1 A3:2 R:1 "
            "A4:1.5 G4:0.5 F4:1 E4:1 D4:2 R:1 "
            "G4:0.5 F4:0.5 E4:1.5 D4:0.5 C4:1 B3:1 C4:3"
        ),
        tags=["italian", "classical", "vocals"],
    ),
    SongSpec(
        slug="can_can",
        title="Galop Infernal / Can-Can (Orpheus in the Underworld)",
        composer="Jacques Offenbach (1858)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Orph%C3%A9e_aux_enfers_(Offenbach,_Jacques)",
        instrument="piano",
        difficulty=6,
        bpm=148,
        time_sig=(2, 4),
        melody=(
            "C4:1 C4:0.5 D4:0.5 F4:0.5 E4:0.5 D4:0.5 G4:0.5 "
            "G4:0.5 G4:0.5 A4:0.5 E4:0.5 F4:0.5 D4:0.5 D4:0.5 D4:0.5 "
            "F4:0.5 E4:0.5 D4:0.5 C4:0.5 C5:0.5 B4:0.5 A4:0.5 G4:0.5 "
            "F4:0.5 E4:0.5 D4:0.5 C4:0.5 C4:1"
        ),
        tags=["classical", "offenbach", "fast"],
    ),
    SongSpec(
        slug="the_entertainer",
        title="The Entertainer (Main Theme)",
        composer="Scott Joplin (1902)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/The_Entertainer_(Joplin,_Scott)",
        instrument="piano",
        difficulty=7,
        bpm=96,
        time_sig=(2, 4),
        melody=(
            "D4:0.25 D#4:0.25 E4:0.25 C5:0.5 E4:0.25 C5:0.5 E4:0.25 C5:0.75 "
            "C5:0.25 D5:0.25 D#5:0.25 E5:0.25 C5:0.25 D5:0.25 E5:0.5 B4:0.25 D5:0.5 C5:0.75 "
            "D4:0.25 D#4:0.25 E4:0.25 C5:0.5 E4:0.25 C5:0.5 E4:0.25 C5:0.75 "
            "A4:0.25 G4:0.25 F#4:0.25 A4:0.25 C5:0.25 E5:0.5 D5:0.25 C5:0.25 A4:0.25 D5:1"
        ),
        genres=["jazz"],
        tags=["ragtime", "scott joplin", "piano"],
    ),
    SongSpec(
        slug="maple_leaf_rag",
        title="Maple Leaf Rag (Opening Strain)",
        composer="Scott Joplin (1899)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Maple_Leaf_Rag_(Joplin,_Scott)",
        instrument="piano",
        difficulty=8,
        bpm=104,
        time_sig=(2, 4),
        key_signature=-4,
        melody=(
            "R:0.25 Ab4:0.25 C5:0.25 Eb5:0.25 Ab4:0.25 C5:0.25 Eb5:0.5 "
            "R:0.25 G4:0.25 Bb4:0.25 Eb5:0.25 G4:0.25 Bb4:0.25 Eb5:0.5 "
            "R:0.25 Ab4:0.25 C5:0.25 Eb5:0.25 Ab5:0.25 G5:0.25 F5:0.25 Eb5:0.25 "
            "Db5:0.25 C5:0.25 Bb4:0.25 Ab4:0.25 G4:0.25 Bb4:0.25 Eb5:0.5 Ab4:1"
        ),
        genres=["jazz"],
        tags=["ragtime", "scott joplin", "advanced"],
    ),
    SongSpec(
        slug="william_tell_finale",
        title="William Tell Overture (Finale Theme)",
        composer="Gioachino Rossini (1829)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Guillaume_Tell_(Rossini,_Gioacchino)",
        instrument="woodwind",
        difficulty=6,
        bpm=144,
        time_sig=(2, 4),
        melody=(
            "G4:0.25 G4:0.25 G4:0.5 G4:0.25 G4:0.25 G4:0.5 G4:0.25 G4:0.25 C5:0.5 D5:0.5 E5:0.5 "
            "G4:0.25 G4:0.25 G4:0.5 G4:0.25 G4:0.25 C5:0.5 E5:0.5 D5:0.5 B4:0.5 G4:0.5 "
            "G4:0.25 G4:0.25 G4:0.5 G4:0.25 G4:0.25 G4:0.5 G4:0.25 G4:0.25 C5:0.5 D5:0.5 E5:0.5 "
            "F5:0.5 E5:0.5 D5:0.5 C5:0.5 D5:0.5 B4:0.5 C5:1"
        ),
        tags=["classical", "rossini", "fast"],
    ),
    SongSpec(
        slug="beethoven_symphony_5",
        title="Symphony No. 5 in C Minor, Op. 67 (Opening Motif)",
        composer="Ludwig van Beethoven (1808)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Symphony_No.5,_Op.67_(Beethoven,_Ludwig_van)",
        instrument="piano",
        difficulty=5,
        bpm=108,
        time_sig=(2, 4),
        key_signature=-3,
        melody=(
            "R:0.5 G4:0.5 G4:0.5 G4:0.5 Eb4:2 "
            "R:0.5 F4:0.5 F4:0.5 F4:0.5 D4:2 "
            "R:0.5 G4:0.5 G4:0.5 G4:0.5 Eb4:0.5 "
            "Ab4:0.5 Ab4:0.5 Ab4:0.5 G4:0.5 "
            "Eb5:0.5 Eb5:0.5 Eb5:0.5 C5:2"
        ),
        tags=["classical", "beethoven", "symphony"],
    ),
    SongSpec(
        slug="swan_lake_theme",
        title="Swan Lake, Op. 20 (Main Theme)",
        composer="Pyotr Ilyich Tchaikovsky (1876)",
        source_name="IMSLP",
        source_url="https://imslp.org/wiki/Swan_Lake,_Op.20_(Tchaikovsky,_Pyotr)",
        instrument="woodwind",
        difficulty=5,
        bpm=88,
        key_signature=2,
        melody=(
            "F#5:2 B4:0.5 C#5:0.5 D5:0.5 E5:0.5 F#5:1.5 D5:0.5 F#5:1.5 D5:0.5 "
            "F#5:1.5 B4:0.5 D5:0.5 B4:0.5 G4:0.5 D5:0.5 B4:2 "
            "E5:0.5 D5:0.5 C#5:0.5 B4:0.5 F#5:2 B4:0.5 C#5:0.5 D5:0.5 E5:0.5 "
            "F#5:1.5 D5:0.5 F#5:1.5 D5:0.5 F#5:2"
        ),
        tags=["classical", "tchaikovsky", "ballet"],
    ),
]


def build_documents(now: datetime) -> list[tuple[str, dict, dict]]:
    """Return [(scenario_id, scenario_doc, version_doc), ...] for all 40 songs."""
    out: list[tuple[str, dict, dict]] = []
    for spec in PUBLIC_DOMAIN_SONGS:
        sid = f"{SCENARIO_PREFIX}{spec.slug}"
        version_id = f"{sid}_v1"
        parsed = parse_melody(spec.melody)
        tempo_map = [
            {
                "atBeat": 0,
                "bpm": spec.bpm,
                "timeSigNum": spec.time_sig[0],
                "timeSigDen": spec.time_sig[1],
            }
        ]
        chart_notes = [
            {
                "index": idx,
                "midiPitch": pitch,
                "startBeat": start_beat,
                "durationBeats": dur_beats,
                "velocity": 90,
            }
            for idx, (pitch, start_beat, dur_beats) in enumerate(parsed)
        ]
        chart = {
            "keySignature": spec.key_signature,
            "tempoMap": tempo_map,
            "parts": [
                {
                    "partId": "lead",
                    "name": "Lead",
                    "instrument": spec.instrument,
                    "notes": chart_notes,
                }
            ],
        }
        duration_ms = _duration_ms(parsed, tempo_map)
        version_doc = {
            "id": version_id,
            "scenarioId": sid,
            "versionNumber": 1,
            "chart": chart,
            "scoringRules": dict(DEFAULT_SCORING_RULES),
            "durationMs": duration_ms,
            "mediaAssetIds": [],
            "createdByUid": ADMIN_UID,
            "createdAt": now,
        }
        scenario_doc = {
            "id": sid,
            "authorUid": ADMIN_UID,
            "title": spec.title,
            "description": spec.description,
            "instrument": spec.instrument,
            "genres": list(spec.genres),
            "visibility": "public",
            "tags": ["public domain", *spec.tags],
            "authorDifficulty": spec.difficulty,
            "crowdDifficulty": None,
            "avgRating": None,
            "ratingCount": 0,
            "playCount": 0,
            "currentVersionId": version_id,
            "currentVersionNumber": 1,
            "createdAt": now,
            "updatedAt": now,
        }
        out.append((sid, scenario_doc, version_doc))
    return out


def seed(dry_run: bool = False) -> None:
    now = datetime.now(UTC)
    docs = build_documents(now)
    if dry_run:
        print(f"[dry-run] Would write {len(docs)} public domain song scenarios:")
        for sid, sdoc, vdoc in docs:
            n_notes = len(vdoc["chart"]["parts"][0]["notes"])
            print(f"  {sid}: {sdoc['title']} ({sdoc['instrument']}, diff={sdoc['authorDifficulty']}, {n_notes} notes, {vdoc['durationMs']}ms)")
        return

    from app.firebase import get_firestore_client

    db = get_firestore_client()
    ensure_admin_user(db, now)

    for sid, sdoc, vdoc in docs:
        ref = db.collection("scenarios").document(sid)
        ref.collection("versions").document(vdoc["id"]).set(vdoc)
        ref.set(sdoc)
        print(f"Wrote {sid}: {sdoc['title']}")

    print(f"Seeded {len(docs)} public domain song scenarios.")


def clean() -> None:
    from app.firebase import get_firestore_client

    db = get_firestore_client()
    for spec in PUBLIC_DOMAIN_SONGS:
        sid = f"{SCENARIO_PREFIX}{spec.slug}"
        ref = db.collection("scenarios").document(sid)
        for version in ref.collection("versions").stream():
            version.reference.delete()
        ref.delete()
    print(f"Deleted {len(PUBLIC_DOMAIN_SONGS)} public domain song scenarios.")


if __name__ == "__main__":
    if "--clean" in sys.argv:
        clean()
    else:
        seed(dry_run="--dry-run" in sys.argv)
