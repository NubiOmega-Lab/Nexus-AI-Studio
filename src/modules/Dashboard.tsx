import { useState } from 'react';
import { Copy, Film, FolderOpen, Plus, Trash2 } from 'lucide-react';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable, type Column } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { ModuleHeader } from '../components/ModuleHeader';
import { Panel } from '../components/Panel';
import { SectionHeader } from '../components/SectionHeader';
import { StatusBadge } from '../components/StatusBadge';
import { useStore } from '../state/store';
import type { Project } from '../types/domain';
import { formatTimecode } from '../utils/time';

export function Dashboard() {
  const { state, dispatch } = useStore();
  const [deleting, setDeleting] = useState<Project | null>(null);

  const active = state.projects.find((p) => p.id === state.activeProjectId);
  const pendingApprovals = state.agentTasks.filter((t) => t.state === 'waiting-approval').length;
  const activeRenders = state.renderJobs.filter((j) => j.status === 'rendering' || j.status === 'queued').length;

  const columns: Array<Column<Project>> = [
    {
      key: 'name', header: 'Project', sortValue: (p) => p.name,
      render: (p) => (
        <span className="nx-project-name-cell">
          <strong>{p.name}</strong>
          {p.id === state.activeProjectId && <StatusBadge tone="info" label="Active" />}
        </span>
      ),
    },
    { key: 'updated', header: 'Updated', sortValue: (p) => p.updatedAt, render: (p) => <span className="nx-tabular">{p.updatedAt}</span> },
    { key: 'format', header: 'Format', render: (p) => <span className="nx-tabular">{p.width}×{p.height} · {p.fps} fps</span> },
    { key: 'duration', header: 'Duration', numeric: true, sortValue: (p) => p.durationTicks, render: (p) => <span className="nx-tabular">{formatTimecode(p.durationTicks, p.fps)}</span> },
    {
      key: 'actions', header: 'Actions',
      render: (p) => (
        <div className="nx-row-actions">
          <Button size="sm" variant="tertiary" icon={<FolderOpen size={14} aria-hidden="true" />} aria-label={`Open ${p.name}`} onClick={() => dispatch({ type: 'project/open', projectId: p.id })}>Open</Button>
          <Button size="sm" variant="tertiary" icon={<Copy size={14} aria-hidden="true" />} aria-label={`Duplicate ${p.name}`} onClick={() => dispatch({ type: 'project/duplicate', projectId: p.id, newName: `${p.name} (copy)` })} />
          <Button size="sm" variant="tertiary" icon={<Trash2 size={14} aria-hidden="true" />} aria-label={`Delete ${p.name}`} onClick={() => setDeleting(p)} />
        </div>
      ),
    },
  ];

  return (
    <div className="nx-module">
      <ModuleHeader
        title="Dashboard"
        subtitle={`${state.settings.workspace} · local-first editing · autosave every ${state.settings.autosaveSec}s`}
        badge={state.settings.showDemoBadge ? <StatusBadge tone="neutral" label="Demo workspace" /> : undefined}
        actions={
          <>
            <Button variant="secondary" icon={<Film size={15} aria-hidden="true" />} onClick={() => dispatch({ type: 'nav/select', module: 'editor' })}>Open Editor</Button>
            <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={() => dispatch({ type: 'dialogs/openCreateProject' })}>New project</Button>
          </>
        }
      />

      <div className="nx-metrics" aria-label="Workspace summary">
        <div className="nx-metric"><span>Projects</span><strong className="nx-tabular">{state.projects.length}</strong></div>
        <div className="nx-metric"><span>Active sequence</span><strong className="nx-tabular">{active ? formatTimecode(active.durationTicks, active.fps) : '—'}</strong></div>
        <div className="nx-metric"><span>Render queue</span><strong className="nx-tabular">{activeRenders} active</strong></div>
        <div className="nx-metric"><span>Pending approvals</span><strong className="nx-tabular">{pendingApprovals}</strong></div>
      </div>

      <div className="nx-dashboard-grid">
        <Panel title="Recent projects">
          <SectionHeader title="Recent projects" subtitle="Local projects saved in this workspace" />
          {state.projects.length === 0 ? (
            <EmptyState title="No projects yet" description="Create a project to start a local timeline." actionLabel="New project" onAction={() => dispatch({ type: 'dialogs/openCreateProject' })} />
          ) : (
            <DataTable caption="Recent projects" columns={columns} rows={state.projects} rowKey={(p) => p.id} />
          )}
        </Panel>

        <Panel title="Template gallery">
          <SectionHeader title="Template gallery" subtitle="Structured scenes, slots and output presets" action={<Button variant="tertiary" onClick={() => dispatch({ type: 'nav/select', module: 'templates' })}>All templates</Button>} />
          {state.templates.length === 0 ? (
            <EmptyState title="No templates installed" description="Bundled templates are loaded by the template engine. Open Template Studio for details." actionLabel="Open Template Studio" onAction={() => dispatch({ type: 'nav/select', module: 'templates' })} />
          ) : (
          <div className="nx-template-mini-grid">
            {state.templates.slice(0, 3).map((t) => (
              <div key={t.id} className="nx-template-mini">
                <div className="nx-template-mini-top">
                  <strong>{t.name}</strong>
                  <StatusBadge tone={t.source === 'bundled' ? 'teal' : 'warning'} label={t.source === 'bundled' ? 'Bundled' : 'Third-party'} />
                </div>
                <div className="nx-meta nx-tabular">{t.category} · {t.aspectRatio} · {t.durationSec}s · {t.slotCount} slots</div>
                <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'templates/use', templateId: t.id })}>Use {t.name}</Button>
              </div>
            ))}
          </div>
          )}
        </Panel>
      </div>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete project"
        message={deleting ? `Delete project '${deleting.name}' and its local timeline data? This cannot be undone.` : ''}
        confirmLabel="Delete project"
        onCancel={() => setDeleting(null)}
        onConfirm={() => { if (deleting) dispatch({ type: 'project/delete', projectId: deleting.id }); setDeleting(null); }}
      />
    </div>
  );
}
