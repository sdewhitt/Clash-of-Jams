# Guitar testing — user story #53

Checks that Clash of Jams works with a real guitar played through an amplifier into a
microphone: notes are detected correctly, wrong or late notes lower the score, and a full
scenario can be played to a final score.

| Task | What                                      | Where                                 |
| ---- | ----------------------------------------- | ------------------------------------- |
| 1    | Record real guitar takes with known notes | `frontend/src/audio/guitar-takes/`    |
| 2    | Automated tests that score each take      | `frontend/src/audio/guitar.test.ts`   |
| 3    | Play five full scenarios and log issues   | [Play-through log](#play-through-log) |
| 4    | Fix the issues and replay                 | [Issue log](#issue-log)               |

## Result

Recorded and passing (2026-12-09): **Your Tab Scale**, a 16-note scale at 80 bpm played on
guitar through an amplifier into the microphone.

| Measure                              | Value                                                                                     |
| ------------------------------------ | ----------------------------------------------------------------------------------------- |
| Final score shown live in the game   | 95,222                                                                                    |
| Score from re-scoring the saved take | 95,167 (within 55)                                                                        |
| Notes the game counted as played     | 16 of 16                                                                                  |
| Notes heard at the written pitch     | 15 of 16; the one miss was a D# played for a D, which the game rightly marked wrong pitch |
| Timing                               | First five notes 120 to 170 ms late (marked late), the rest within about 60 ms            |

Files: `frontend/src/audio/guitar-takes/your-tab-scale.wav` (the take) and
`your-tab-scale.mid` (the scenario's own Export MIDI, used as the answer key).

## Setup

- Guitar in standard tuning (E2 A2 D3 G3 B3 E4), tuned with the in-game tuner first.
- Guitar into an amplifier, amplifier into the computer's microphone (or a mic on an audio
  interface). Place the mic about 30 cm from the speaker, at moderate volume.
- **Headphones for the game's sound.** The count-in, metronome and backing must not reach
  the microphone, or they get scored as notes.
- In **Settings**, pick the microphone as the audio input and set the input latency
  (the calibration there measures it for you).
- Play at speed 1×.

## Task 1: recording a take

### A take of any scenario

This is how Your Tab Scale was recorded, and the quickest way to add another:

1. In the **Scenario Editor**, open a guitar scenario and click **Export MIDI**.
2. Play the scenario at speed 1×. On the results screen, write down the **final score**,
   set the backing volume to 0 if there is a slider, and click **Download audio**.
3. Save the two files as `frontend/src/audio/guitar-takes/<id>.mid` and `<id>.wav`.
4. Add `{ id: '<id>', scenario: '<title>', appScore: <score> }` to `SCENARIO_TAKES` in
   `frontend/src/audio/guitar-recordings.ts`.

### The full test set (optional)

`guitar-recordings.ts` also defines six takes that each target one check: open strings,
on time against off the beat, right notes against wrong notes, and high frets. Their tests
are skipped until the takes are recorded. To record them, play each answer key as a real
scenario in the game:

1. Open the **Audio Lab** (`/audio_lab`, section 4, _Test recordings_). Find the guitar rows and click
   **MIDI** to download each answer key: `guitar-open-strings`, `guitar-pentatonic`,
   `guitar-riff` and `guitar-high-frets`.
2. In the **Scenario Editor**, create a scenario for each one: import the `.mid` file, set
   the instrument to **Guitar**, and save. Keep them private if you like.
3. Play the scenario with the guitar, following the instructions for the take below.
4. On the results screen, write down the **final score**. Under the audio section, set the
   backing volume to **0** and download the WAV.
5. Rename the file to the take's ID and put it in `frontend/src/audio/guitar-takes/`,
   for example `guitar-takes/riff.wav`.
6. In `guitar-recordings.ts`, set that take's `appScore` to the score you wrote down.

| Take ID            | Scenario            | How to play it                                                                         |
| ------------------ | ------------------- | -------------------------------------------------------------------------------------- |
| `open-strings`     | guitar-open-strings | Pick each open string once, on the beat, and let it ring for two beats.                |
| `pentatonic`       | guitar-pentatonic   | Play the scale in time, one note per beat, muting each note as the next starts.        |
| `riff`             | guitar-riff         | Play the riff in time, as written.                                                     |
| `riff-off-beat`    | guitar-riff         | Right notes, but come in about half a beat late and drift ahead and behind the beat.   |
| `riff-wrong-notes` | guitar-riff         | In time, but play the riff on the A string instead (every note five semitones higher). |
| `high-frets`       | guitar-high-frets   | Play the notes on the high E string (frets 12 to 22), in time, one per beat.           |

The run export starts at beat 0 and is already corrected for input latency, so the WAV
needs no trimming. If you record in another app instead, export 16-bit WAV, trim it so it
starts exactly on beat 0, and note that in the play-through log.

Each take is about 1 MB. Keep them short: just the scenario, nothing before or after.

## Task 2: the automated tests

From `frontend/`:

```bash
npx vitest run src/audio/guitar.test.ts --reporter=verbose
```

| Check (story's unit tests)                        | Test                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Each open string is detected as the right note    | `open strings > hears the open E2 string …` (one per string)                          |
| On time scores higher than off the beat           | `scores the riff played on time above the same riff played off the beat`              |
| Correct notes score higher than wrong notes       | `scores the riff with the right notes above the same riff with wrong notes`           |
| Playing a scenario in real time scores accurately | `<take>: scoring the saved take matches the score the game showed live, within 5,000` |
| Correct notes are detected                        | `<take>: hears at least 90% of the notes and scores at least 90,000`                  |

Your Tab Scale covers the last two rows. The first three need the optional takes.

"Hears" uses the game's own matching: a note counts as played unless the game marks it
missed, meaning nothing was detected within 240 ms (twice the 120 ms hit window). The
synthetic recordings are held to 50 ms, but a person playing is rarely that tight: Your
Tab Scale's first notes were 170 ms late and the game, correctly, scored them as late.

A take that hasn't been recorded yet is **skipped**, not failed, and a live-score check
is skipped until its `appScore` is filled in. The tests also check the guitar profile's
range and that every answer key can be transcribed when synthesized, so they guard the
setup before any take exists.

How a take is scored: the WAV is decoded (`decodeWav` in `src/audio/wav.ts`), given one
second of quiet room noise in front so a note on beat 0 has an attack, transcribed with
the guitar profile (`GUITAR_PROFILE` in `src/audio/instruments.ts`), and scored against
its answer key by the same scoring engine the game uses.

## Task 3: play-through log

Play at least five full scenarios with the guitar. Use the four answer-key scenarios plus
at least one ordinary scenario from the catalogue with guitar as its instrument. Log every
problem in the [issue log](#issue-log), however small.

| #   | Scenario          | Date       | Final score | Felt right?                                                        | Issues |
| --- | ----------------- | ---------- | ----------- | ------------------------------------------------------------------ | ------ |
| 1   | Your Tab Scale    | 2026-12-09 | 95,222      | Yes: the late opening notes and the D# were really played that way | G2     |
| 2   | guitar-pentatonic |            |             |                                                                    |        |
| 3   | guitar-riff       |            |             |                                                                    |        |
| 4   | guitar-high-frets |            |             |                                                                    |        |
| 5   |                   |            |             |                                                                    |        |

"Felt right?" means: did the notes the game showed as hit or missed match what you played?

## Issue log

| ID  | Found in                | What happened                                                                                                                                                                                                                                                               | Status    | Fix                                                                                              |
| --- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------ |
| G2  | Your Tab Scale (task 3) | Four extra notes were detected besides the 16 played: a ringing note heard again, and one an octave above the note before it (a harmonic). The score was barely affected, because extra notes aren't matched to the answer key.                                             | Open, low | None yet. Watch for it in faster scenarios, where an extra note could be taken for the next one. |
| G1  | Test harness (task 2)   | The detector drops the last note of a take that starts with digital silence (exact zeros), but not one that starts with quiet noise. A real microphone always has some noise, so live play is unlikely to hit this. Worth checking with an interface that has a noise gate. | Open      | The tests pad with quiet noise, not silence.                                                     |

## Guitar profile

Until this story, guitar used the default detector settings. It now has its own profile:

- **Range:** MIDI 38 to 86, from drop-D low D (73 Hz) to the 22nd fret of the high E
  string (D6, 1175 Hz). Scenario notes outside this range trigger the usual warning
  ("… are outside the guitar's range"), and detected notes outside it are dropped.
- **Pitch search:** 70 Hz to 1250 Hz, just around that range, so amplifier hum (50/60 Hz) and
  high pick noise are less likely to be taken for notes.
