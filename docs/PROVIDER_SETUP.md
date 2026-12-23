# Provider Setup Guide — Draft

## General
Provider integrations are optional. Store credentials in Windows Credential Manager/DPAPI. Never paste secrets into prompts, source code, project JSON or logs.

## OpenAI / GPT
Implementation agent must verify current official API documentation, supported endpoints, authentication and model capabilities. Expose model selection only for verified supported models.

## Google Gemini
Implementation agent must verify current official Gemini API documentation for text/multimodal and TTS model support, request schema, supported voices/languages, output encoding and quotas. Gemini TTS is not equivalent to voice cloning.

## Muse.ai, Topview, Higgsfield
Do not invent endpoints. Audit official documentation, available account permissions, API credentials, job lifecycle and download/export support. Implement adapter only for confirmed capabilities. If unsupported, show “not available through current API” and keep manual asset import.

## Local-only mode
Disable all external provider requests. Local editing, templates, uploaded voice and rendering must remain functional.
