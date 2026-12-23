# Database Schema Design

SQLite is the local source of structured project state. Enable `PRAGMA foreign_keys=ON`; use migrations; choose WAL after concurrency tests; use transactions for commands.

## Core tables
- projects(id, name, root_path, manifest_version, settings_json, created_at, updated_at)
- sequences(id, project_id, name, width, height, fps_num, fps_den, timebase, duration_ticks)
- assets(id, project_id, relative_path, media_type, checksum, duration_ticks, metadata_json, created_at)
- tracks(id, sequence_id, name, track_type, order_index, muted, locked)
- clips(id, track_id, asset_id, timeline_start_tick, source_in_tick, source_out_tick, playback_rate_num, playback_rate_den, transform_json)
- keyframes(id, clip_id, property_name, tick, interpolation, value_json)
- effects(id, clip_id, effect_type, parameters_json, order_index)
- transitions(id, left_clip_id, right_clip_id, transition_type, duration_ticks, parameters_json)
- render_jobs(id, project_id, status, config_json, progress, output_relative_path, error_code, created_at, updated_at)
- history_commands(id, project_id, revision, command_type, payload_json, inverse_json, created_at)
- project_versions(id, project_id, snapshot_path, revision, created_at)
- providers(id, provider_key, display_name, enabled, config_json)
- models(id, provider_id, model_key, capabilities_json, enabled)
- ai_tasks(id, project_id, task_type, status, prompt, plan_json, expected_revision, created_at)
- agent_runs(id, task_id, agent_id, status, started_at, finished_at)
- agent_events(id, run_id, event_type, payload_json, created_at)
- templates(id, name, category, version, blueprint_json, license, source)
- template_slots(id, template_id, slot_key, slot_type, required, constraints_json)
- clip_projects(id, project_id, source_asset_id, config_json, status)
- clip_candidates(id, clip_project_id, source_start_tick, source_end_tick, score_json, rationale, transcript_excerpt, status)
- clip_exports(id, candidate_id, output_asset_id, export_config_json, status)
- voice_profiles(id, name, source_type, provider_key, language, settings_json, consent_state, created_at)
- voice_assets(id, profile_id, asset_id, source_kind, metadata_json)
- voice_generations(id, profile_id, provider_job_id, model_key, script_hash, settings_json, status, output_asset_id)
- voice_segments(id, generation_id, sequence_no, text, start_tick, end_tick, output_asset_id, status)
- voice_alignments(id, voice_asset_id, sequence_id, alignment_json, created_at)
- skills(id, skill_key, name, description, source_url, pinned_commit, license_id, content_hash, status)
- skill_versions(id, skill_id, version, commit_hash, manifest_json, created_at)
- skill_permissions(id, skill_id, permission, enabled)
- skill_installations(id, skill_id, install_path, status, approved_at)
- skill_execution_logs(id, skill_id, agent_id, status, redacted_input, output_summary, created_at)
- audit_logs(id, actor_type, actor_id, action, resource_type, resource_id, details_json, created_at)
- app_settings(key, value_json, updated_at)

## Rules
- Never store API secrets in these tables.
- Do not store media blobs in SQLite.
- Use parameterized SQL.
- Use indexes on project_id, sequence_id, track_id, asset_id, status and time ranges.
- Validate all JSON payloads against versioned schemas.
- Use integer ticks and rational frame rates, not floating point timestamps as canonical values.
- Keep voice consent and skill approval audit records.
