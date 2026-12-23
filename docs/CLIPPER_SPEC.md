# AI Video Clipper Specification

## Goal
Turn a long local video into multiple reviewable, context-preserving short-video candidates.

## Pipeline
1. Probe media and generate proxy.
2. Extract audio.
3. Transcribe with timestamps using configured provider/local model.
4. Optional speaker diarization where supported.
5. Detect scene changes and silence.
6. Generate candidate windows around semantic moments.
7. Rank with explainable signals.
8. Let user review and adjust in/out points.
9. Reframe to 9:16 with subject/speaker tracking where feasible.
10. Generate captions/title overlays.
11. Export batch clips and preserve source timestamps.

## Candidate scoring (initial heuristic, configurable)
- Hook clarity: 25%
- Story completeness/context: 25%
- Information value: 20%
- Emotional/engagement signal: 15%
- Visual quality: 10%
- Audio quality: 5%

Scores are editorial guidance, not a promise of virality or performance.

## Safety and quality
- Do not cut a sentence mid-word.
- Avoid clips that remove necessary context or invert meaning.
- Show transcript excerpt and source in/out timestamps.
- Suppress near-duplicate candidates.
- Ensure crop bounds remain within frame.
- Allow user override of all candidate boundaries.
- Distinguish model confidence from editorial score.

## MVP
Generate transcript-based candidates, review UI, manual in/out adjustment, 9:16 crop preset, captions and export. Advanced face tracking and speaker layouts may follow.
