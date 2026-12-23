import type { Project } from '../types/domain';
import { invokeNative } from './bridge';

export interface NativeProjectRecord {
  id: string;
  name: string;
  root_path: string;
  manifest_path: string;
  manifest_version: number;
  settings_json: string;
  created_at: string;
  updated_at: string;
}

export interface NativeSequenceRecord {
  id: string;
  project_id: string;
  name: string;
  width: number;
  height: number;
  fps_num: number;
  fps_den: number;
  timebase: number;
  duration_ticks: number;
}

export interface RecoveryReport {
  recovered: boolean;
  revision: number;
  reason: string;
}

export interface NativeProjectBundle {
  project: NativeProjectRecord;
  sequences: NativeSequenceRecord[];
  recovery: RecoveryReport;
}

function isoToUi(iso: string): string {
  return iso.replace('T', ' ').slice(0, 16);
}

export function mapNativeProject(record: NativeProjectRecord, sequence?: NativeSequenceRecord): Project {
  return {
    id: record.id,
    name: record.name,
    createdAt: isoToUi(record.created_at),
    updatedAt: isoToUi(record.updated_at),
    fps: sequence ? Math.round(sequence.fps_num / sequence.fps_den) : 30,
    width: sequence?.width ?? 1920,
    height: sequence?.height ?? 1080,
    durationTicks: sequence?.duration_ticks ?? 0,
    clipCount: 0,
    assetCount: 0,
  };
}

/** Typed project persistence service. All calls go through the single IPC bridge. */
export const projectService = {
  async listProjects(): Promise<NativeProjectRecord[]> {
    return invokeNative<NativeProjectRecord[]>('project_list');
  },
  async createProject(name: string, settingsJson = '{}'): Promise<NativeProjectRecord> {
    return invokeNative<NativeProjectRecord>('project_create', { name, settings_json: settingsJson });
  },
  async openProject(id: string): Promise<NativeProjectBundle> {
    return invokeNative<NativeProjectBundle>('project_open', { id });
  },
  async saveProject(id: string, name: string, settingsJson: string): Promise<NativeProjectRecord> {
    return invokeNative<NativeProjectRecord>('project_save', { id, name, settings_json: settingsJson });
  },
  async duplicateProject(id: string, newName: string): Promise<NativeProjectRecord> {
    return invokeNative<NativeProjectRecord>('project_duplicate', { id, new_name: newName });
  },
  async deleteProject(id: string): Promise<void> {
    await invokeNative<void>('project_delete', { id });
  },
  async recoverProject(id: string): Promise<RecoveryReport> {
    return invokeNative<RecoveryReport>('project_recover', { id });
  },
  async autosaveCheckpoint(id: string, revision: number, snapshotJson: string): Promise<void> {
    await invokeNative('project_autosave_checkpoint', { id, revision, snapshot_json: snapshotJson });
  },
  async getSettings(): Promise<Record<string, unknown>> {
    return invokeNative<Record<string, unknown>>('settings_get');
  },
  async setSetting(key: string, valueJson: string): Promise<void> {
    await invokeNative('settings_set', { key, value_json: valueJson });
  },
};
