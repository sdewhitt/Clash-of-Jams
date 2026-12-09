"""
Seed script for User Story #13: 20 public admin-authored training scenarios and
4 read-only catalog playlists ("Start Here", "Pitch Training", "Scales", and
"Advanced Exercises").

Usage (from backend/):
    uv run python scripts/seed_training_catalog.py            # write to Firestore
    uv run python scripts/seed_training_catalog.py --dry-run  # validate & preview
    uv run python scripts/seed_training_catalog.py --clean    # delete seeded docs
"""

from __future__ import annotations

import sys
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

ADMIN_UID = "coj_admin"
ADMIN_DISPLAY_NAME = "Admin"
SCENARIO_PREFIX = "train_"
PLAYLIST_PREFIX = "cat_"

DEFAULT_SCORING_RULES = {
    "pitchWeight": 0.4,
    "rhythmWeight": 0.4,
    "completenessWeight": 0.2,
    "hitWindowMs": 120,
    "pitchToleranceCents": 50,
}

STRICT_PITCH_RULES = {
    "pitchWeight": 0.45,
    "rhythmWeight": 0.35,
    "completenessWeight": 0.2,
    "hitWindowMs": 120,
    "pitchToleranceCents": 35,
}


@dataclass(frozen=True)
class TrainingSpec:
    slug: str
    title: str
    description: str
    instrument: str
    difficulty: int
    tags: list[str]
    notes: list[tuple[int, float, float]]  # (midi_pitch, start_beat, duration_beats)
    tempo_map: list[dict]
    key_signature: int = 0
    genres: list[str] = field(default_factory=list)
    scoring_rules: dict = field(default_factory=lambda: dict(DEFAULT_SCORING_RULES))


def _seq(pitches: list[int], step: float = 1.0, dur: float | None = None, start: float = 0.0) -> list[tuple[int, float, float]]:
    """Build evenly spaced sequential notes."""
    length = step if dur is None else dur
    return [(pitch, start + i * step, length) for i, pitch in enumerate(pitches)]


def _tempo(bpm: int, num: int = 4, den: int = 4) -> list[dict]:
    return [{"atBeat": 0, "bpm": bpm, "timeSigNum": num, "timeSigDen": den}]


def _duration_ms(notes: list[tuple[int, float, float]], tempo_map: list[dict]) -> int:
    end_beat = max(start + dur for _, start, dur in notes)
    entries = sorted(tempo_map, key=lambda e: e["atBeat"])
    total_ms = 0.0
    for idx, entry in enumerate(entries):
        seg_start = entry["atBeat"]
        if seg_start >= end_beat:
            break
        next_start = entries[idx + 1]["atBeat"] if idx + 1 < len(entries) else end_beat
        seg_end = min(end_beat, next_start)
        if seg_end > seg_start:
            total_ms += (seg_end - seg_start) * (60_000.0 / entry["bpm"])
    return round(total_ms)


def _hanon_notes() -> list[tuple[int, float, float]]:
    # Classic 1-3-4-5-4-3-2-1 pattern ascending C4..F4 then descending
    c_major = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79]
    pitches: list[int] = []
    for root in range(4):
        pitches.extend([
            c_major[root], c_major[root + 2], c_major[root + 3], c_major[root + 4],
            c_major[root + 5], c_major[root + 4], c_major[root + 3], c_major[root + 2],
        ])
    pitches.append(72)
    return _seq(pitches, step=0.5, dur=0.5)


def _build_training_scenarios() -> list[TrainingSpec]:
    return [
        # --- Start Here (5) ---
        TrainingSpec(
            slug="start_steady_pulse",
            title="Steady Pulse — Middle C Quarter Notes",
            description=(
                "Task: Play 16 steady quarter notes on Middle C (C4) at 90 BPM. "
                "Focus on locking in with the count-in and keeping every beat even."
            ),
            instrument="piano",
            difficulty=1,
            tags=["training", "beginner", "rhythm", "start here"],
            notes=_seq([60] * 16, step=1.0),
            tempo_map=_tempo(90),
        ),
        TrainingSpec(
            slug="start_five_finger",
            title="Five-Finger Warmup (C to G)",
            description=(
                "Task: Play C4–D4–E4–F4–G4 and back down twice in steady quarter notes. "
                "Keep your hand relaxed and aim for smooth, even note lengths."
            ),
            instrument="piano",
            difficulty=1,
            tags=["training", "beginner", "warmup", "start here"],
            notes=_seq([60, 62, 64, 65, 67, 65, 64, 62, 60, 62, 64, 65, 67, 65, 64, 62, 60], step=1.0),
            tempo_map=_tempo(96),
        ),
        TrainingSpec(
            slug="start_half_quarter",
            title="Half & Quarter Note Rhythm Drill",
            description=(
                "Task: Alternate between two-beat half notes and one-beat quarter notes on a C major triad. "
                "Hold the half notes for their full duration before moving on."
            ),
            instrument="piano",
            difficulty=2,
            tags=["training", "beginner", "rhythm", "start here"],
            notes=[
                (60, 0, 2), (64, 2, 1), (67, 3, 1),
                (72, 4, 2), (67, 6, 1), (64, 7, 1),
                (60, 8, 2), (62, 10, 1), (64, 11, 1),
                (67, 12, 2), (60, 14, 2),
            ],
            tempo_map=_tempo(100),
        ),
        TrainingSpec(
            slug="start_open_strings",
            title="Guitar Open Strings Orientation",
            description=(
                "Task: Pluck each open guitar string from low E (E2) up to high E (E4) and back down "
                "in slow half notes. Let each string ring cleanly without muting."
            ),
            instrument="guitar",
            difficulty=1,
            tags=["training", "beginner", "guitar", "start here"],
            notes=_seq([40, 45, 50, 55, 59, 64, 59, 55, 50, 45, 40], step=2.0),
            tempo_map=_tempo(80),
        ),
        TrainingSpec(
            slug="start_vocal_five_tone",
            title="Vocal Five-Tone Solfege Warmup",
            description=(
                "Task: Sing Do–Re–Mi–Fa–Sol–Fa–Mi–Re–Do cleanly in C major and then D major. "
                "Focus on steady breath support and centered pitch on each syllable."
            ),
            instrument="vocals",
            difficulty=2,
            tags=["training", "beginner", "vocals", "start here"],
            notes=_seq(
                [60, 62, 64, 65, 67, 65, 64, 62, 60, 62, 64, 66, 67, 69, 67, 66, 64, 62],
                step=1.0,
            ),
            tempo_map=_tempo(84),
        ),
        # --- Pitch Training (5) ---
        TrainingSpec(
            slug="pitch_fifths_octaves",
            title="Perfect Fifths & Octaves Ear Drill",
            description=(
                "Task: Match perfect fifths (C4–G4, D4–A4) and full octaves (C4–C5, D4–D5) with strict "
                "35-cent pitch tolerance. Listen for the pure resonance of each interval."
            ),
            instrument="vocals",
            difficulty=3,
            tags=["training", "pitch", "ear training", "intervals"],
            notes=_seq([60, 67, 60, 67, 62, 69, 62, 69, 60, 72, 60, 72, 62, 74, 62, 74], step=1.5),
            tempo_map=_tempo(80),
            scoring_rules=dict(STRICT_PITCH_RULES),
        ),
        TrainingSpec(
            slug="pitch_major_minor_thirds",
            title="Major vs. Minor Thirds Precision",
            description=(
                "Task: Contrast major thirds (4 semitones) against minor thirds (3 semitones) across C, D, and F. "
                "Lock in the subtle half-step difference cleanly."
            ),
            instrument="vocals",
            difficulty=4,
            tags=["training", "pitch", "ear training", "thirds"],
            notes=_seq([60, 64, 60, 63, 62, 66, 62, 65, 65, 69, 65, 68, 60, 64, 60], step=1.5),
            tempo_map=_tempo(80),
            scoring_rules=dict(STRICT_PITCH_RULES),
        ),
        TrainingSpec(
            slug="pitch_triad_arpeggios",
            title="Diatonic Triad Arpeggios",
            description=(
                "Task: Play broken major and minor triads climbing the C major scale (C, Dm, Em, F, G, Am, C). "
                "Hear the quality change between major and minor chords."
            ),
            instrument="piano",
            difficulty=3,
            tags=["training", "pitch", "arpeggios", "chords"],
            notes=_seq([
                60, 64, 67, 64,
                62, 65, 69, 65,
                64, 67, 71, 67,
                65, 69, 72, 69,
                67, 71, 74, 71,
                69, 72, 76, 72,
                72,
            ], step=1.0),
            tempo_map=_tempo(92),
        ),
        TrainingSpec(
            slug="pitch_chromatic_neighbors",
            title="Half-Step & Whole-Step Neighbor Tones",
            description=(
                "Task: Alternate between anchor notes (C4, E4, G4) and their upper/lower half-step neighbors. "
                "Avoid sliding between pitches; aim for crisp semitone steps."
            ),
            instrument="vocals",
            difficulty=4,
            tags=["training", "pitch", "chromatic", "ear training"],
            notes=_seq([
                60, 61, 60, 59, 60,
                64, 65, 64, 63, 64,
                67, 68, 67, 66, 67,
                60,
            ], step=1.0),
            tempo_map=_tempo(76),
            scoring_rules=dict(STRICT_PITCH_RULES),
        ),
        TrainingSpec(
            slug="pitch_wide_leaps",
            title="Wide Interval Leaps (4ths, 6ths, 7ths)",
            description=(
                "Task: Practice leaping cleanly from C4 to F4 (4th), A4 (6th), Bb4 (minor 7th), and B4 (major 7th) "
                "and returning to C4 without overshooting."
            ),
            instrument="vocals",
            difficulty=5,
            tags=["training", "pitch", "intervals", "ear training"],
            notes=_seq([60, 65, 60, 69, 60, 70, 60, 71, 60, 72, 60], step=2.0),
            tempo_map=_tempo(76),
            scoring_rules=dict(STRICT_PITCH_RULES),
        ),
        # --- Scales (5) ---
        TrainingSpec(
            slug="scale_c_major",
            title="C Major Scale (One Octave)",
            description=(
                "Task: Play the C major scale ascending from C4 to C5 and descending back to C4 in steady quarter notes."
            ),
            instrument="piano",
            difficulty=2,
            tags=["training", "scales", "major", "beginner"],
            notes=_seq([60, 62, 64, 65, 67, 69, 71, 72, 71, 69, 67, 65, 64, 62, 60], step=1.0),
            tempo_map=_tempo(100),
            key_signature=0,
        ),
        TrainingSpec(
            slug="scale_g_major",
            title="G Major Scale (One Sharp)",
            description=(
                "Task: Play the G major scale ascending from G4 to G5 and descending back to G4, "
                "remembering F# on both the way up and the way down."
            ),
            instrument="piano",
            difficulty=3,
            tags=["training", "scales", "major"],
            notes=_seq([67, 69, 71, 72, 74, 76, 78, 79, 78, 76, 74, 72, 71, 69, 67], step=1.0),
            tempo_map=_tempo(104),
            key_signature=1,
        ),
        TrainingSpec(
            slug="scale_a_natural_minor",
            title="A Natural Minor Scale",
            description=(
                "Task: Play the A natural minor scale from A3 to A4 and back. "
                "Notice the whole-step between G and A compared to harmonic minor."
            ),
            instrument="piano",
            difficulty=3,
            tags=["training", "scales", "minor"],
            notes=_seq([57, 59, 60, 62, 64, 65, 67, 69, 67, 65, 64, 62, 60, 59, 57], step=1.0),
            tempo_map=_tempo(100),
            key_signature=0,
        ),
        TrainingSpec(
            slug="scale_d_dorian",
            title="D Dorian Mode Scale",
            description=(
                "Task: Play the D Dorian scale from D4 to D5 and back — a minor scale with a raised 6th (B natural), "
                "widely used in jazz and folk improvisation."
            ),
            instrument="piano",
            difficulty=4,
            tags=["training", "scales", "modes", "jazz"],
            genres=["jazz"],
            notes=_seq([62, 64, 65, 67, 69, 71, 72, 74, 72, 71, 69, 67, 65, 64, 62], step=1.0),
            tempo_map=_tempo(104),
            key_signature=0,
        ),
        TrainingSpec(
            slug="scale_c_blues",
            title="C Blues Scale",
            description=(
                "Task: Play the 6-note C blues scale (C, Eb, F, F#, G, Bb, C) up and down at 96 BPM. "
                "Keep the chromatic F–F#–G passing motion crisp."
            ),
            instrument="guitar",
            difficulty=4,
            tags=["training", "scales", "blues", "guitar"],
            genres=["blues"],
            notes=_seq([48, 51, 53, 54, 55, 58, 60, 58, 55, 54, 53, 51, 48], step=1.0),
            tempo_map=_tempo(96),
            key_signature=-3,
        ),
        # --- Advanced Exercises (5) ---
        TrainingSpec(
            slug="adv_hanon_independence",
            title="Hanon-Style Finger Independence Drill",
            description=(
                "Task: Play continuous eighth notes in an ascending Hanon-style pattern (1–3–4–5–6–5–4–3) "
                "at 112 BPM. Aim for even articulation across every finger."
            ),
            instrument="piano",
            difficulty=7,
            tags=["training", "advanced", "technique", "hanon"],
            notes=_hanon_notes(),
            tempo_map=_tempo(112),
        ),
        TrainingSpec(
            slug="adv_syncopated_groove",
            title="Syncopated Eighth-Note Groove",
            description=(
                "Task: Nail off-beat eighth-note syncopations and accented anticipations across 4 bars at 116 BPM. "
                "Subdivide mentally in eighths to stay locked with the beat."
            ),
            instrument="piano",
            difficulty=7,
            tags=["training", "advanced", "rhythm", "syncopation"],
            genres=["jazz"],
            notes=[
                (60, 0.0, 0.5), (64, 0.5, 1.0), (67, 1.5, 0.5), (69, 2.0, 0.5), (67, 2.5, 1.0), (64, 3.5, 0.5),
                (62, 4.0, 0.5), (65, 4.5, 1.0), (69, 5.5, 0.5), (71, 6.0, 0.5), (69, 6.5, 1.0), (65, 7.5, 0.5),
                (64, 8.0, 0.5), (67, 8.5, 1.0), (72, 9.5, 0.5), (71, 10.0, 0.5), (67, 10.5, 1.0), (64, 11.5, 0.5),
                (60, 12.0, 1.5), (67, 13.5, 0.5), (72, 14.0, 2.0),
            ],
            tempo_map=_tempo(116),
        ),
        TrainingSpec(
            slug="adv_jazz_ii_v_i",
            title="Jazz ii–V–I Seventh Chord Arpeggios",
            description=(
                "Task: Outline Dm7, G7, Cmaj7, and Am7 in continuous eighth-note arpeggios at 110 BPM. "
                "Connect chord tones smoothly across each harmonic change."
            ),
            instrument="piano",
            difficulty=8,
            tags=["training", "advanced", "jazz", "arpeggios"],
            genres=["jazz"],
            notes=_seq([
                62, 65, 69, 72, 74, 72, 69, 65,  # Dm7
                67, 71, 74, 77, 79, 77, 74, 71,  # G7
                60, 64, 67, 71, 72, 71, 67, 64,  # Cmaj7
                57, 60, 64, 67, 69, 67, 64, 60,  # Am7
                60,
            ], step=0.5),
            tempo_map=_tempo(110),
        ),
        TrainingSpec(
            slug="adv_tempo_shift",
            title="Tempo Shift Precision (90 to 130 BPM)",
            description=(
                "Task: Start at 90 BPM for two bars, immediately accelerate to 130 BPM for the middle two bars, "
                "then drop back to 90 BPM for the finale. Watch the visual cue closely."
            ),
            instrument="piano",
            difficulty=8,
            tags=["training", "advanced", "rhythm", "tempo change"],
            notes=_seq([
                60, 62, 64, 65, 67, 65, 64, 62,
                60, 64, 67, 72, 71, 67, 64, 62,
                60, 64, 67, 64, 60,
            ], step=1.0),
            tempo_map=[
                {"atBeat": 0, "bpm": 90, "timeSigNum": 4, "timeSigDen": 4},
                {"atBeat": 8, "bpm": 130, "timeSigNum": 4, "timeSigDen": 4},
                {"atBeat": 16, "bpm": 90, "timeSigNum": 4, "timeSigDen": 4},
            ],
        ),
        TrainingSpec(
            slug="adv_chromatic_sprint",
            title="Chromatic Eighth-Note Speed Run",
            description=(
                "Task: Climb chromatically from C4 to C5 and back down in rapid eighth notes at 128 BPM. "
                "Maintain steady timing without rushing the descent."
            ),
            instrument="piano",
            difficulty=9,
            tags=["training", "advanced", "chromatic", "speed"],
            notes=_seq(list(range(60, 73)) + list(range(71, 59, -1)), step=0.5),
            tempo_map=_tempo(128),
        ),
    ]


TRAINING_SCENARIOS = _build_training_scenarios()

CATALOG_PLAYLISTS: list[dict] = [
    {
        "id": f"{PLAYLIST_PREFIX}start_here",
        "name": "Start Here",
        "description": "Essential beginner exercises to get comfortable with timing, pitch, and your instrument.",
        "slugs": [
            "start_steady_pulse",
            "start_five_finger",
            "start_half_quarter",
            "start_open_strings",
            "start_vocal_five_tone",
        ],
    },
    {
        "id": f"{PLAYLIST_PREFIX}pitch_training",
        "name": "Pitch Training",
        "description": "Interval, triad, and intonation drills to sharpen your ear and pitch accuracy.",
        "slugs": [
            "pitch_fifths_octaves",
            "pitch_major_minor_thirds",
            "pitch_triad_arpeggios",
            "pitch_chromatic_neighbors",
            "pitch_wide_leaps",
        ],
    },
    {
        "id": f"{PLAYLIST_PREFIX}scales",
        "name": "Scales",
        "description": "Foundational major, minor, modal, and blues scales for daily practice.",
        "slugs": [
            "scale_c_major",
            "scale_g_major",
            "scale_a_natural_minor",
            "scale_d_dorian",
            "scale_c_blues",
        ],
    },
    {
        "id": f"{PLAYLIST_PREFIX}advanced_exercises",
        "name": "Advanced Exercises",
        "description": "Challenging technical drills covering agility, syncopation, jazz harmony, and tempo shifts.",
        "slugs": [
            "adv_hanon_independence",
            "adv_syncopated_groove",
            "adv_jazz_ii_v_i",
            "adv_tempo_shift",
            "adv_chromatic_sprint",
        ],
    },
]


def ensure_admin_user(db, now: datetime) -> None:
    """Ensure the Admin author profile exists so Scenario Search resolves authorName='Admin'."""
    ref = db.collection("users").document(ADMIN_UID)
    if not ref.get().exists:
        ref.set({
            "uid": ADMIN_UID,
            "username": ADMIN_DISPLAY_NAME,
            "usernameLower": ADMIN_DISPLAY_NAME.lower(),
            "displayName": ADMIN_DISPLAY_NAME,
            "avatarUrl": None,
            "bio": "Official Clash of Jams training and public-domain catalog.",
            "role": "admin",
            "isBanned": False,
            "isSocialRestricted": False,
            "isProfilePublic": True,
            "friends": [],
            "communities": [],
            "createdAt": now,
            "updatedAt": now,
        })


def build_documents(now: datetime) -> tuple[list[tuple[str, dict, dict]], list[dict]]:
    """Return ([(scenario_id, scenario_doc, version_doc), ...], [playlist_doc, ...])."""
    scenarios_out: list[tuple[str, dict, dict]] = []
    for spec in TRAINING_SCENARIOS:
        sid = f"{SCENARIO_PREFIX}{spec.slug}"
        version_id = f"{sid}_v1"
        chart_notes = [
            {
                "index": idx,
                "midiPitch": pitch,
                "startBeat": start_beat,
                "durationBeats": dur_beats,
                "velocity": 90,
            }
            for idx, (pitch, start_beat, dur_beats) in enumerate(spec.notes)
        ]
        chart = {
            "keySignature": spec.key_signature,
            "tempoMap": spec.tempo_map,
            "parts": [
                {
                    "partId": "lead",
                    "name": "Lead",
                    "instrument": spec.instrument,
                    "notes": chart_notes,
                }
            ],
        }
        duration_ms = _duration_ms(spec.notes, spec.tempo_map)
        version_doc = {
            "id": version_id,
            "scenarioId": sid,
            "versionNumber": 1,
            "chart": chart,
            "scoringRules": spec.scoring_rules,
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
            "genres": spec.genres,
            "visibility": "public",
            "tags": spec.tags,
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
        scenarios_out.append((sid, scenario_doc, version_doc))

    playlists_out: list[dict] = []
    for pl in CATALOG_PLAYLISTS:
        playlists_out.append({
            "id": pl["id"],
            "ownerUid": ADMIN_UID,
            "communityId": None,
            "name": pl["name"],
            "description": pl["description"],
            "isPublic": True,
            "isCatalog": True,
            "scenarioIds": [f"{SCENARIO_PREFIX}{slug}" for slug in pl["slugs"]],
            "createdAt": now,
            "updatedAt": now,
        })

    return scenarios_out, playlists_out


def seed(dry_run: bool = False) -> None:
    now = datetime.now(UTC)
    scenarios_out, playlists_out = build_documents(now)
    if dry_run:
        print(f"[dry-run] Would write {len(scenarios_out)} training scenarios and {len(playlists_out)} catalog playlists:")
        for sid, sdoc, vdoc in scenarios_out:
            print(f"  scenario {sid}: {sdoc['title']} ({sdoc['instrument']}, diff={sdoc['authorDifficulty']}, {vdoc['durationMs']}ms)")
        for pdoc in playlists_out:
            print(f"  playlist {pdoc['id']}: {pdoc['name']} ({len(pdoc['scenarioIds'])} scenarios)")
        return

    from app.firebase import get_firestore_client

    db = get_firestore_client()
    ensure_admin_user(db, now)

    for sid, sdoc, vdoc in scenarios_out:
        ref = db.collection("scenarios").document(sid)
        ref.collection("versions").document(vdoc["id"]).set(vdoc)
        ref.set(sdoc)
        print(f"Wrote scenario {sid}: {sdoc['title']}")

    for pdoc in playlists_out:
        db.collection("playlists").document(pdoc["id"]).set(pdoc)
        print(f"Wrote catalog playlist {pdoc['id']}: {pdoc['name']} ({len(pdoc['scenarioIds'])} scenarios)")


def clean() -> None:
    from app.firebase import get_firestore_client

    db = get_firestore_client()
    for spec in TRAINING_SCENARIOS:
        sid = f"{SCENARIO_PREFIX}{spec.slug}"
        ref = db.collection("scenarios").document(sid)
        for version in ref.collection("versions").stream():
            version.reference.delete()
        ref.delete()
    for pl in CATALOG_PLAYLISTS:
        db.collection("playlists").document(pl["id"]).delete()
    print(f"Deleted {len(TRAINING_SCENARIOS)} training scenarios and {len(CATALOG_PLAYLISTS)} catalog playlists.")


if __name__ == "__main__":
    if "--clean" in sys.argv:
        clean()
    else:
        seed(dry_run="--dry-run" in sys.argv)
