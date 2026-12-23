import { useState } from 'react';
import { Search, ShieldAlert, Trash2 } from 'lucide-react';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DataTable, type Column } from '../components/DataTable';
import { EmptyState } from '../components/EmptyState';
import { ModuleHeader } from '../components/ModuleHeader';
import { Panel } from '../components/Panel';
import { SectionHeader } from '../components/SectionHeader';
import { SecurityBadge, StatusBadge } from '../components/StatusBadge';
import { useStore } from '../state/store';
import type { Skill } from '../types/domain';

export function SkillsHub() {
  const { state, dispatch } = useStore();
  const [repo, setRepo] = useState('');
  const [query, setQuery] = useState('');
  const [uninstalling, setUninstalling] = useState<Skill | null>(null);

  const filtered = state.skills.filter((s) => `${s.name} ${s.repository}`.toLowerCase().includes(query.toLowerCase()));

  const columns: Array<Column<Skill>> = [
    { key: 'name', header: 'Skill', sortValue: (s) => s.name, render: (s) => <span><strong>{s.name}</strong><br /><span className="nx-meta">{s.catalog}</span></span> },
    { key: 'source', header: 'Repository / Pin / License', render: (s) => <span className="nx-meta">{s.repository}<br /><span className="nx-tabular">{s.pinnedCommit} · {s.license}</span></span> },
    { key: 'audit', header: 'Audit status', sortValue: (s) => s.audit, render: (s) => <SecurityBadge state={s.audit === 'audited' ? 'approved' : s.audit === 'pending' ? 'pending' : 'blocked'} /> },
    { key: 'permissions', header: 'Permissions', render: (s) => s.permissions.length ? <div className="nx-chip-list">{s.permissions.map((p) => <span key={p} className="nx-chip nx-tabular">{p}</span>)}</div> : <span className="nx-meta">None declared</span> },
    { key: 'state', header: 'State', render: (s) => <StatusBadge tone={s.enabled ? 'success' : 'neutral'} label={s.enabled ? 'Enabled' : 'Disabled'} /> },
    {
      key: 'actions', header: 'Actions',
      render: (s) => (
        <div className="nx-row-actions">
          {s.audit === 'pending' && <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'skills/approve', skillId: s.id })}>Approve audit</Button>}
          {s.audit === 'audited' && (
            <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'skills/toggle', skillId: s.id })}>{s.enabled ? 'Disable' : 'Enable'}</Button>
          )}
          <Button size="sm" variant="tertiary" iconOnly aria-label={`Uninstall ${s.name}`} title="Uninstall" onClick={() => setUninstalling(s)} icon={<Trash2 size={14} aria-hidden="true" />} />
        </div>
      ),
    },
  ];

  return (
    <div className="nx-module">
      <ModuleHeader
        title="Skills Hub"
        subtitle="External repositories are untrusted until audited, pinned and approved"
        actions={<StatusBadge tone="warning" label={`${state.skills.filter((s) => s.audit !== 'audited').length} not executable`} icon={<ShieldAlert size={12} aria-hidden="true" />} />}
      />

      <Panel title="Inspect skill source">
        <div className="nx-agent-composer">
          <div className="nx-field nx-agent-composer-field">
            <label className="nx-field-label" htmlFor="skill-repo">Repository URL</label>
            <input id="skill-repo" className="nx-input" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="github.com/owner/repository" />
          </div>
          <Button variant="primary" disabled={!repo.trim()} onClick={() => { dispatch({ type: 'skills/inspect', name: repo.trim().split('/').pop() ?? 'unknown-skill', repository: repo.trim() }); setRepo(''); }}>Inspect source</Button>
        </div>
        <p className="nx-field-hint">Inspection registers a pending entry with scripts disabled. No repository code is executed automatically.</p>
      </Panel>

      <Panel title="Skill registry">
        <SectionHeader
          title="Skill registry"
          subtitle="Pinned commit, license, permissions and enable state"
          action={
            <div className="nx-search nx-skill-search">
              <Search size={14} aria-hidden="true" />
              <input type="search" className="nx-input" aria-label="Search skills" placeholder="Search skills" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          }
        />
        {filtered.length === 0 ? (
          <EmptyState title="No skills match" description="Clear the search or inspect a new source." actionLabel="Clear search" onAction={() => setQuery('')} />
        ) : (
          <DataTable caption="Skill registry" columns={columns} rows={filtered} rowKey={(s) => s.id} />
        )}
      </Panel>

      <ConfirmDialog
        open={Boolean(uninstalling)}
        title="Uninstall skill"
        message={uninstalling ? `Uninstall skill '${uninstalling.name}' from ${uninstalling.repository}? Its permissions will be revoked.` : ''}
        confirmLabel="Uninstall skill"
        onCancel={() => setUninstalling(null)}
        onConfirm={() => { if (uninstalling) dispatch({ type: 'skills/uninstall', skillId: uninstalling.id }); setUninstalling(null); }}
      />
    </div>
  );
}
