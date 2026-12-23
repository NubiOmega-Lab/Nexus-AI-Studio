import { useEffect, useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ModuleHeader } from '../components/ModuleHeader';
import { Panel } from '../components/Panel';
import { SectionHeader } from '../components/SectionHeader';
import { StatusBadge } from '../components/StatusBadge';
import { Tabs } from '../components/Tabs';
import { nativeService } from '../services/nativeService';
import type { HealthResult } from '../services/contracts';
import { useStore } from '../state/store';

export function Settings() {
  const { state, dispatch } = useStore();
  const [tab, setTab] = useState('general');
  const [confirmReset, setConfirmReset] = useState(false);
  const [health, setHealth] = useState<HealthResult | null>(null);
  const runtimeInfo = nativeService.runtimeInfo();
  const s = state.settings;

  useEffect(() => {
    if (runtimeInfo.runtime !== 'tauri') return;
    let active = true;
    nativeService.healthCheck().then((result) => { if (active) setHealth(result); }).catch(() => { if (active) setHealth(null); });
    return () => { active = false; };
  }, [runtimeInfo.runtime]);

  return (
    <div className="nx-module">
      <ModuleHeader
        title="Settings"
        subtitle="Local-first defaults, provider credentials and privacy controls"
        actions={<StatusBadge tone={s.localOnly ? 'teal' : 'warning'} label={s.localOnly ? 'Local-only mode' : 'Provider access enabled'} />}
      />

      <Tabs items={[{ id: 'general', label: 'General' }, { id: 'providers', label: 'Providers' }, { id: 'privacy', label: 'Privacy & security' }]} value={tab} onChange={setTab} label="Settings sections" />

      {tab === 'general' && (
        <Panel title="General settings">
          <SectionHeader title="General" subtitle={`Workspace: ${s.workspace}`} />
          <div className="nx-settings-grid">
            <label className="nx-check-row">
              <input type="checkbox" aria-label="Local-only mode" checked={s.localOnly} onChange={(e) => dispatch({ type: 'settings/update', patch: { localOnly: e.target.checked } })} />
              <span><strong>Local-only mode</strong><small>Block all outbound provider requests until explicitly disabled</small></span>
            </label>
            <div className="nx-field">
              <label className="nx-field-label" htmlFor="autosave">Autosave interval (s)</label>
              <select id="autosave" className="nx-select" value={s.autosaveSec} onChange={(e) => dispatch({ type: 'settings/update', patch: { autosaveSec: Number(e.target.value) } })}>
                <option value={5}>5</option>
                <option value={10}>10</option>
                <option value={30}>30</option>
                <option value={60}>60</option>
              </select>
            </div>
            <div className="nx-field">
              <label className="nx-field-label" htmlFor="zoom">App zoom</label>
              <select id="zoom" className="nx-select" value={s.uiZoom} onChange={(e) => dispatch({ type: 'settings/update', patch: { uiZoom: Number(e.target.value) } })}>
                <option value={100}>100%</option>
                <option value={110}>110%</option>
                <option value={125}>125%</option>
                <option value={150}>150%</option>
              </select>
            </div>
            <label className="nx-check-row">
              <input type="checkbox" aria-label="Show demo workspace badge" checked={s.showDemoBadge} onChange={(e) => dispatch({ type: 'settings/update', patch: { showDemoBadge: e.target.checked } })} />
              <span><strong>Show demo workspace badge</strong><small>Label typed demo fixtures used for UI verification</small></span>
            </label>
            <div className="nx-runtime-info" role="region" aria-label="Native runtime">
              <strong>Native runtime</strong>
              <span className="nx-meta nx-tabular">{runtimeInfo.runtime === 'tauri' ? 'Tauri 2 · Rust core' : 'Web preview'} · IPC schema {runtimeInfo.schema_version}</span>
              <span className="nx-meta">Health: {health ? `${health.status} · FFmpeg on PATH: ${health.ffmpeg_available ? 'yes' : 'no'}` : 'checking…'}</span>
            </div>
          </div>
        </Panel>
      )}

      {tab === 'providers' && (
        <Panel title="Provider hub">
          <SectionHeader title="Provider hub" subtitle="Optional cloud adapters; local editing works without connectivity" />
          <div className="nx-provider-list">
            {[
              { name: 'OpenAI / GPT', configured: s.openaiConfigured, capability: 'Editing plans, script assistance' },
              { name: 'Google Gemini', configured: s.geminiConfigured, capability: 'Documented TTS models and text assistance' },
            ].map((p) => (
              <div key={p.name} className="nx-provider-row">
                <KeyRound size={16} aria-hidden="true" />
                <div className="nx-provider-info"><strong>{p.name}</strong><span className="nx-meta">{p.capability}</span></div>
                <StatusBadge tone={p.configured ? 'success' : 'neutral'} label={p.configured ? 'Configured' : 'Not configured'} />
                <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'nav/select', module: 'dashboard' })}>Setup guidance</Button>
              </div>
            ))}
          </div>
          <div className="nx-tts-notice">
            <ShieldCheck size={15} aria-hidden="true" />
            <span>API keys are stored in Windows Credential Manager / DPAPI, never in SQLite, project manifests, exports or logs. See docs/PROVIDER_SETUP.md for verified model and voice names.</span>
          </div>
        </Panel>
      )}

      {tab === 'privacy' && (
        <Panel title="Privacy and security">
          <SectionHeader title="Privacy and security" subtitle="Explicit consent, redacted logs and local data control" />
          <div className="nx-settings-grid">
            <label className="nx-check-row">
              <input type="checkbox" aria-label="Explicit media upload consent" checked={s.explicitUploadConsent} onChange={(e) => dispatch({ type: 'settings/update', patch: { explicitUploadConsent: e.target.checked } })} />
              <span><strong>Explicit media upload consent</strong><small>Required per task before any local media leaves this machine</small></span>
            </label>
            <div className="nx-security-note">
              <strong>Local-first guarantees</strong>
              <ul>
                <li>No media upload without explicit per-task consent.</li>
                <li>Untrusted skill repositories cannot execute scripts automatically.</li>
                <li>All AI timeline edits are typed plans requiring approval and remain undoable.</li>
                <li>Structured logs redact credentials and sensitive file paths.</li>
              </ul>
            </div>
          </div>
          <div className="nx-danger-zone">
            <div><strong>Reset demo workspace</strong><p className="nx-meta">Clears local demo state and restores typed fixtures. Does not delete files on disk.</p></div>
            <Button variant="danger" onClick={() => setConfirmReset(true)}>Reset demo workspace</Button>
          </div>
        </Panel>
      )}

      <ConfirmDialog
        open={confirmReset}
        title="Reset demo workspace"
        message="Reset Demo workspace state to the initial typed fixtures? Your current local UI state will be replaced."
        confirmLabel="Reset demo workspace"
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => { window.localStorage.removeItem('nexus.ui.state.v1'); window.location.reload(); }}
      />
    </div>
  );
}
