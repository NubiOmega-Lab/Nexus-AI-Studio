import { describe, expect, it } from 'vitest';
import { createDemoState } from '../../src/data/fixtures';
import { mapNativeProject, projectService } from '../../src/services/projectService';

describe('native project service boundary', () => {
  it('maps native project records into UI project DTOs with tabular dates', () => {
    const dto = mapNativeProject({
      id: 'prj-1', name: 'CGA Épisode 01', root_path: 'C:\\data\\prj', manifest_path: 'C:\\data\\prj\\project.json',
      manifest_version: 1, settings_json: '{"local_only":true}', created_at: '2026-12-23T10:00:00Z', updated_at: '2026-12-23T11:30:00Z',
    });
    expect(dto.id).toBe('prj-1');
    expect(dto.name).toBe('CGA Épisode 01');
    expect(dto.updatedAt).toBe('2026-12-23 11:30');
    expect(dto.fps).toBe(30);
    expect(dto.width).toBe(1920);
  });

  it('returns a clear unavailable error in browser preview mode', async () => {
    await expect(projectService.listProjects()).rejects.toMatchObject({ code: 'Internal' });
  });

  it('preserves UI state shape when hydrating native projects', () => {
    const state = createDemoState();
    expect(state.projects.length).toBeGreaterThan(0);
    expect(state.settings.localOnly).toBe(true);
  });
});
