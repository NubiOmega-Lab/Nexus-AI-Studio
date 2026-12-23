# Local API and IPC Contracts

These are logical contracts. Prefer Tauri commands/events for UI ↔ native core; do not expose an unauthenticated local HTTP server solely to imitate REST.

## Projects
- project_create(name, settings) -> ProjectSummary
- project_open(project_id_or_path) -> Project
- project_save(project_id) -> SaveResult
- project_duplicate(project_id, new_name) -> ProjectSummary
- project_recover() -> RecoveryReport

## Media
- media_import(project_id, paths[]) -> Asset[]
- media_probe(asset_id) -> MediaMetadata
- media_generate_proxy(asset_id, profile) -> Job
- media_relink(asset_id, path) -> Asset

## Timeline
- timeline_get(sequence_id) -> TimelineSnapshot
- timeline_apply_command(sequence_id, command, expected_revision) -> CommandResult
- timeline_undo(sequence_id) -> TimelineSnapshot
- timeline_redo(sequence_id) -> TimelineSnapshot

Commands are a discriminated union: InsertClip, SplitClip, TrimClip, MoveClip, DeleteClip, SetTransform, SetVolume, AddEffect, AddTransition, AddText, AddKeyframe. Every command validates IDs, ranges, permissions and revision.

## Render
- render_start(project_id, sequence_id, preset) -> RenderJob
- render_cancel(job_id) -> CancelResult
- render_get(job_id) -> RenderStatus

## Templates
- template_list(filters) -> TemplateSummary[]
- template_validate(template_package) -> ValidationReport
- template_instantiate(template_id, slot_bindings, sequence_settings) -> Sequence
- template_save_custom(template_id, overrides) -> Template

## Voice
- voice_import_audio(project_id, file_path) -> VoiceAsset
- voice_profile_create(config) -> VoiceProfile
- voice_tts_generate(provider, model, voice, text, instructions) -> VoiceGeneration
- voice_generation_preview(generation_id) -> AudioPreview
- voice_align(voice_asset_id, sequence_id) -> Alignment
- voice_add_to_timeline(voice_asset_id, track_id, start_tick) -> Clip

Gemini model names, voice names, request fields and supported languages must be discovered/verified from current official documentation. Never hardcode undocumented parameters.

## Clipper
- clipper_analyze(asset_id, config) -> ClipAnalysisJob
- clipper_candidates(job_id) -> ClipCandidate[]
- clipper_update_candidate(candidate_id, in_tick, out_tick) -> ClipCandidate
- clipper_export(candidate_id, preset) -> RenderJob

## AI tasks
- ai_task_create(project_id, instruction, context, approval_mode) -> Task
- ai_task_get(task_id) -> Task
- ai_task_approve(task_id, plan_id) -> Task
- ai_task_cancel(task_id) -> Task

Plan contract fields: plan_id, schema_version, project_id, expected_revision, summary, operations[], warnings[], estimated_impact. Operations must map only to supported native commands.

## Skills
- skill_inspect_source(url_or_local_path) -> InspectionReport
- skill_register(inspection_id, pinned_commit) -> Skill
- skill_set_permissions(skill_id, permissions) -> Skill
- skill_enable(skill_id, approval_record) -> Skill
- skill_disable(skill_id) -> Skill

## Events
- project.saved
- media.import.progress
- media.proxy.completed
- timeline.revision.changed
- ai.task.started
- ai.plan.ready
- ai.task.failed
- voice.generation.progress
- clipper.analysis.progress
- render.progress
- render.completed
- system.error

All events carry event_id, schema_version, timestamp and correlation_id. Redact secrets and sensitive content.
