# Voice Studio Specification

## Supported modes
A. Uploaded Voice: user imports audio they own or are authorized to use. This is ordinary audio asset import/editing, not cloning.
B. Gemini TTS: user configures Gemini API credentials; app discovers or uses verified supported TTS models and voice presets.
C. Future Custom Voice: only via provider that explicitly supports custom voice cloning and requires documented voice-owner consent.

## Workflow
Approved script → choose source → preview → generate/import → process → align → approve → add to timeline → generate captions.

## Uploaded voice
Support formats accepted by FFmpeg build. Preserve original file. Create working copy/proxy for processing. Basic MVP: trim, gain, fades, waveform, normalization where implemented, timeline insertion. Denoise is optional and must be clearly labeled if unavailable.

## Gemini TTS
- API key stored in Windows Credential Manager/DPAPI.
- Never log key or include it in project.
- Verify current official API documentation during implementation.
- Do not hardcode model/voice names from stale examples.
- Show supported model/voice capabilities and language limitations.
- Generate preview and individual segments; retry selected segment.
- Store provider/model/voice/instructions/script hash/output metadata.
- Explain that Gemini API key does not itself enable voice cloning.

## Alignment
Approved VO duration is source of truth for narration-led storyboard timing. Store script revision, audio asset, segments, timing and model settings together. Never replace approved audio without explicit confirmation.

## Consent
For uploaded voice, user confirms rights/authorization. For future cloning, require explicit voice-owner consent and provider policy compliance. No impersonation without authorization.
