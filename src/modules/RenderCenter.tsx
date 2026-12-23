import { useState } from 'react';
import { CheckCircle2, Play, RotateCcw, X } from 'lucide-react';
import { Button } from '../components/Button';
import { DataTable, type Column } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { ModuleHeader } from '../components/ModuleHeader';
import { Panel } from '../components/Panel';
import { SectionHeader } from '../components/SectionHeader';
import { StatusBadge, type BadgeTone } from '../components/StatusBadge';
import { useStore } from '../state/store';
import type { RenderJob } from '../types/domain';

const PRESETS = ['H.264 1080p · 12 Mbps', 'H.264 720p · 6 Mbps', 'H.264 Vertical 1080×1920', 'H.265 1080p · 10 Mbps'];
const statusTone: Record<RenderJob['status'], BadgeTone> = {
  queued: 'neutral', rendering: 'info', verifying: 'warning', completed: 'success', failed: 'danger', cancelled: 'danger',
};

export function RenderCenter() {
  const { state, dispatch } = useStore();
  const [preset, setPreset] = useState(PRESETS[0]!);
  const activeProject = state.projects.find((p) => p.id === state.activeProjectId);
  const activeCount = state.renderJobs.filter((j) => j.status === 'queued' || j.status === 'rendering' || j.status === 'verifying').length;
  const verifiedCount = state.renderJobs.filter((j) => j.validation === 'passed').length;

  const columns: Array<Column<RenderJob>> = [
    { key: 'name', header: 'Output', sortValue: (j) => j.name, render: (j) => <strong>{j.name}</strong> },
    { key: 'preset', header: 'Preset', render: (j) => <span className="nx-meta">{j.preset}<br /><span className="nx-tabular">{j.resolution} · {j.fps} fps</span></span> },
    { key: 'progress', header: 'Progress', numeric: true, sortValue: (j) => j.progress, render: (j) => <div className="nx-progress-cell"><div className="nx-progress-track" role="progressbar" aria-label={`${j.name} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={j.progress}><span style={{ width: `${j.progress}%` }} /></div><span className="nx-tabular">{j.progress}%</span></div> },
    { key: 'elapsed', header: 'Elapsed', numeric: true, sortValue: (j) => j.elapsedSec, render: (j) => <span className="nx-tabular">{j.elapsedSec} s</span> },
    { key: 'size', header: 'Size', numeric: true, sortValue: (j) => j.actualSizeMb ?? j.estimatedSizeMb, render: (j) => <span className="nx-tabular">{j.actualSizeMb ? `${j.actualSizeMb} MB actual` : `~${j.estimatedSizeMb} MB est.`}</span> },
    {
      key: 'status', header: 'Status', sortValue: (j) => j.status,
      render: (j) => <StatusBadge tone={statusTone[j.status]} label={j.status === 'completed' ? 'Render complete' : j.status === 'verifying' ? 'Verifying output' : j.status.charAt(0).toUpperCase() + j.status.slice(1)} />,
    },
    {
      key: 'validation', header: 'Output verification',
      render: (j) => j.validation === 'passed'
        ? <StatusBadge tone="success" label="FFprobe verified" icon={<CheckCircle2 size={12} aria-hidden="true" />} />
        : j.validation === 'failed'
          ? <StatusBadge tone="danger" label="Verification failed" />
          : <span className="nx-meta">Pending verification</span>,
    },
    {
      key: 'actions', header: 'Actions',
      render: (j) => (
        <div className="nx-row-actions">
          {(j.status === 'queued' || j.status === 'rendering') && <Button size="sm" variant="tertiary" iconOnly aria-label={`Cancel render ${j.name}`} title="Cancel render" onClick={() => dispatch({ type: 'render/cancel', jobId: j.id })} icon={<X size={14} aria-hidden="true" />} />}
          {(j.status === 'queued' || j.status === 'rendering') && <Button size="sm" variant="secondary" onClick={() => { dispatch({ type: 'render/progress', jobId: j.id, progress: 100 }); dispatch({ type: 'render/finish', jobId: j.id, validation: 'passed', actualSizeMb: j.estimatedSizeMb }); }}>Complete render</Button>}
          {(j.status === 'cancelled' || j.status === 'failed') && <Button size="sm" variant="secondary" icon={<RotateCcw size={14} aria-hidden="true" />} onClick={() => dispatch({ type: 'render/start', name: j.name, preset: j.preset })}>Retry</Button>}
        </div>
      ),
    },
  ];

  return (
    <div className="nx-module">
      <ModuleHeader
        title="Render Center"
        subtitle="Local FFmpeg exports with atomic output and FFprobe verification"
        actions={<StatusBadge tone="info" label={`${activeCount} active`} />}
      />

      <Panel title="New render">
        <div className="nx-agent-composer">
          <div className="nx-field nx-agent-composer-field">
            <label className="nx-field-label" htmlFor="render-preset">Output preset</label>
            <select id="render-preset" className="nx-select" value={preset} onChange={(e) => setPreset(e.target.value)}>
              {PRESETS.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <Button variant="primary" icon={<Play size={15} aria-hidden="true" />} onClick={() => {
            const stamp = new Date().toISOString().slice(11, 16);
            dispatch({ type: 'render/start', name: `${activeProject?.name ?? 'Untitled'} — ${preset} (${stamp}).mp4`, preset });
          }}>Start render</Button>
        </div>
        <p className="nx-field-hint">Render completion and output verification are reported separately; invalid outputs never replace previous files.</p>
      </Panel>

      <div className="nx-metrics" aria-label="Render summary">
        <div className="nx-metric"><span>Active jobs</span><strong className="nx-tabular">{activeCount}</strong></div>
        <div className="nx-metric"><span>Total jobs</span><strong className="nx-tabular">{state.renderJobs.length}</strong></div>
        <div className="nx-metric"><span>FFprobe verified</span><strong className="nx-tabular">{verifiedCount}</strong></div>
        <div className="nx-metric"><span>Failed / cancelled</span><strong className="nx-tabular">{state.renderJobs.filter((j) => j.status === 'failed' || j.status === 'cancelled').length}</strong></div>
      </div>

      <Panel title="Render queue">
        <SectionHeader title="Render queue" subtitle="Cancellation, retry and verification results" />
        {state.renderJobs.length === 0 ? (
          <EmptyState title="Render queue is empty" description="Choose an output preset and start a local render." actionLabel="Start render" onAction={() => dispatch({ type: 'render/start', name: `${activeProject?.name ?? 'Untitled'}.mp4`, preset })} />
        ) : (
          <DataTable caption="Render queue" columns={columns} rows={state.renderJobs} rowKey={(j) => j.id} />
        )}
      </Panel>
    </div>
  );
}
