# Start of spoken lesson feedback is cut off

- Fix timestamp: 2026-12-01 10:54:35 UTC (+0000)
- Base commit: c738cb1be35f6164f3a1c8498f8c8f2b63a977c8

## Symptom

After answering a lesson question, the first words of the spoken feedback were
usually missing ("Genau. Haftung" of "Genau. Haftung und Mitspracherecht …").
Explanations were not affected.

## Root cause

Not yet confirmed on the affected device. Evidence so far, as reported by the
user:

- Replaying while sound is still coming out plays the whole feedback, so the
  stored clip is complete. ElevenLabs and the clip endpoint are ruled out.
- It happens over Bluetooth in a Chromium browser.

Explanations and feedback start through the same `LessonSession.play()`. They
differ in what comes before: explanations follow each other through autoplay,
while a question is read and answered in silence. The Bluetooth output most
likely powers down in that silence and loses the beginning while it wakes up.

## Changes

- New `src/lib/study/output-keeper.ts`: `OutputKeeper` loops noise at -80 dBFS
  through an `AudioContext`, suspends it after five minutes without a touch and
  closes it on release.
- `src/lib/study/lesson.svelte.ts`: with a voice, moving, typing or choosing an
  answer, submitting, retrying and playing touch the keeper; turning the voice
  off and leaving the lesson release it.
- Unit tests for both.

## Device check

Over Bluetooth in Chromium: open a question, wait at least 60 seconds without
sound, choose an answer and press Check. The feedback must start with its first
word, three times, once of them after reloading the page on the question.
If it does not, the cause above is wrong: measure on the device before changing
more code.
