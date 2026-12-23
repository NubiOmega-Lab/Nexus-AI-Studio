import { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { Button } from '../components/Button';
import { DataTable, type Column } from '../components/DataTable';
import { ModuleHeader } from '../components/ModuleHeader';
import { Panel } from '../components/Panel';
import { SectionHeader } from '../components/SectionHeader';
import { StatusBadge, type BadgeTone } from '../components/StatusBadge';
import { Tabs } from '../components/Tabs';
import { useStore } from '../state/store';
import type { Agent, AgentTask, ActivityItem } from '../types/domain';

const agentTone: Record<Agent['state'], BadgeTone> = {
  idle: 'neutral', running: 'info', 'waiting-approval': 'warning', error: 'danger',
};
const taskTone: Record<AgentTask['state'], BadgeTone> = {
  queued: 'neutral', running: 'info', 'waiting-approval': 'warning', completed: 'success', cancelled: 'danger',
};
function titleLabel(value: string): string {
  return value.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

export function AgentOffice() {
  const { state, dispatch } = useStore();
  const [tab, setTab] = useState('registry');
  const [instruction, setInstruction] = useState('');
  const [agentId, setAgentId] = useState(state.agents[0]?.id ?? 'ag-001');

  const agentColumns: Array<Column<Agent>> = [
    { key: 'name', header: 'Agent', sortValue: (a) => a.name, render: (a) => <span><strong>{a.name}</strong><br /><span className="nx-meta nx-tabular">{a.code}</span></span> },
    { key: 'role', header: 'Role', render: (a) => a.role },
    { key: 'state', header: 'State', sortValue: (a) => a.state, render: (a) => <StatusBadge tone={agentTone[a.state]} label={titleLabel(a.state)} /> },
    { key: 'task', header: 'Current task', render: (a) => a.currentTask },
    { key: 'permissions', header: 'Permissions', render: (a) => <div className="nx-chip-list">{a.permissions.map((p) => <span key={p} className="nx-chip nx-tabular">{p}</span>)}</div> },
    { key: 'activity', header: 'Last activity', render: (a) => <span className="nx-meta">{a.lastActivity}</span> },
  ];

  const taskColumns: Array<Column<AgentTask>> = [
    { key: 'title', header: 'Task', sortValue: (t) => t.title, render: (t) => <strong>{t.title}</strong> },
    { key: 'agent', header: 'Agent', render: (t) => state.agents.find((a) => a.id === t.agentId)?.name ?? t.agentId },
    { key: 'state', header: 'State', sortValue: (t) => t.state, render: (t) => <StatusBadge tone={taskTone[t.state]} label={titleLabel(t.state)} /> },
    { key: 'plan', header: 'Typed plan / operations', render: (t) => t.planSummary ? <span className="nx-meta">{t.planSummary}{t.operations && <><br />{t.operations.join(' · ')}</>}</span> : <span className="nx-meta">—</span> },
    {
      key: 'actions', header: 'Actions',
      render: (t) => (
        <div className="nx-row-actions">
          {t.state === 'waiting-approval' && <Button size="sm" variant="secondary" icon={<Check size={14} aria-hidden="true" />} onClick={() => dispatch({ type: 'agents/approve', taskId: t.id })}>Approve plan</Button>}
          {(t.state === 'queued' || t.state === 'running' || t.state === 'waiting-approval') && <Button size="sm" variant="tertiary" icon={<X size={14} aria-hidden="true" />} onClick={() => dispatch({ type: 'agents/cancel', taskId: t.id })}>Cancel</Button>}
        </div>
      ),
    },
  ];

  const logColumns: Array<Column<ActivityItem>> = [
    { key: 'at', header: 'Time', render: (l) => <span className="nx-tabular">{l.at}</span> },
    { key: 'module', header: 'Module', render: (l) => l.module },
    { key: 'text', header: 'Event', render: (l) => l.text },
    { key: 'tone', header: 'Type', render: (l) => <StatusBadge tone={l.tone === 'neutral' ? 'neutral' : l.tone} label={l.tone} /> },
  ];

  return (
    <div className="nx-module">
      <ModuleHeader
        title="Agent Office"
        subtitle="Operational registry, typed plans and approval-gated task queue"
        actions={<StatusBadge tone="info" label={`${state.agentTasks.filter((t) => t.state === 'waiting-approval').length} awaiting approval`} />}
      />

      <Panel title="Queue agent task">
        <div className="nx-agent-composer">
          <div className="nx-field nx-agent-composer-field">
            <label className="nx-field-label" htmlFor="agent-select">Agent</label>
            <select id="agent-select" className="nx-select" value={agentId} onChange={(e) => setAgentId(e.target.value)}>
              {state.agents.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}
            </select>
          </div>
          <div className="nx-field nx-agent-composer-field">
            <label className="nx-field-label" htmlFor="task-instruction">Task instruction</label>
            <input id="task-instruction" className="nx-input" value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="e.g. Inspect timeline for audio peaks" />
          </div>
          <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} disabled={!instruction.trim()} onClick={() => { dispatch({ type: 'agents/createTask', agentId, title: instruction }); setInstruction(''); }}>Queue task</Button>
        </div>
        <p className="nx-field-hint">Agents propose typed plans only; all timeline edits require approval and remain undoable.</p>
      </Panel>

      <Tabs
        items={[{ id: 'registry', label: 'Agent registry', badge: String(state.agents.length) }, { id: 'tasks', label: 'Tasks & approvals', badge: String(state.agentTasks.length) }, { id: 'logs', label: 'Logs' }]}
        value={tab}
        onChange={setTab}
        label="Agent Office sections"
      />

      {tab === 'registry' && (
        <Panel title="Agent registry">
          <SectionHeader title="Agent registry" subtitle="Allowlisted tools and permission scopes" />
          <DataTable caption="Agent registry" columns={agentColumns} rows={state.agents} rowKey={(a) => a.id} />
        </Panel>
      )}
      {tab === 'tasks' && (
        <Panel title="Task queue">
          <SectionHeader title="Task queue" subtitle="Approval queue and run history" />
          <DataTable caption="Task queue" columns={taskColumns} rows={state.agentTasks} rowKey={(t) => t.id} />
        </Panel>
      )}
      {tab === 'logs' && (
        <Panel title="Activity log">
          <SectionHeader title="Activity log" subtitle="Structured local events" />
          <DataTable caption="Activity log" columns={logColumns} rows={state.activity} rowKey={(l) => l.id} />
        </Panel>
      )}
    </div>
  );
}
