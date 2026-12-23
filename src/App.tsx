import { useEffect } from 'react';
import { Bell, X } from 'lucide-react';
import { AppShell } from './components/AppShell';
import { Button } from './components/Button';
import { CreateProjectDialog } from './components/CreateProjectDialog';
import { StatusBadge } from './components/StatusBadge';
import { MODULES, type ModuleId } from './config/navigation';
import { AgentOffice } from './modules/AgentOffice';
import { Dashboard } from './modules/Dashboard';
import { Editor } from './modules/Editor';
import { RenderCenter } from './modules/RenderCenter';
import { Settings } from './modules/Settings';
import { SkillsHub } from './modules/SkillsHub';
import { TemplateStudio } from './modules/TemplateStudio';
import { VideoClipper } from './modules/VideoClipper';
import { VoiceStudio } from './modules/VoiceStudio';
import { StoreProvider, useStore } from './state/store';
import './theme/base.css';
import './components/components.css';
import './components/shell.css';
import './modules/modules.css';

function moduleFromHash(): ModuleId | null {
  const id = window.location.hash.replace('#', '') as ModuleId;
  return MODULES.some((m) => m.id === id) ? id : null;
}

function Shell() {
  const { state, dispatch } = useStore();
  const activeProject = state.projects.find((p) => p.id === state.activeProjectId) ?? null;

  useEffect(() => {
    const fromHash = moduleFromHash();
    if (fromHash && fromHash !== state.activeModule) dispatch({ type: 'nav/select', module: fromHash });
    // Only react to initial URL hash; navigation after mount is app-driven.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onHash = () => {
      const fromHash = moduleFromHash();
      if (fromHash) dispatch({ type: 'nav/select', module: fromHash });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [dispatch]);

  const inspector = state.activeModule === 'dashboard' ? (
    <div className="nx-assistant">
      <div className="nx-assistant-section">
        <h3 className="nx-subsection-title">AI Assistant</h3>
        <p className="nx-meta">Local-first planning. Cloud providers are optional and require explicit setup.</p>
        <div className="nx-assistant-prompt">
          <label className="nx-field-label" htmlFor="assistant-goal">Describe an editing goal</label>
          <textarea id="assistant-goal" className="nx-textarea" placeholder="e.g. Trim silence and add a 5s intro title" disabled={!state.settings.geminiConfigured && !state.settings.openaiConfigured} />
          <Button variant="secondary" disabled={!state.settings.geminiConfigured && !state.settings.openaiConfigured} onClick={() => dispatch({ type: 'nav/select', module: 'agents' })}>Open approval queue</Button>
          <p className="nx-field-hint">Configure a provider in Settings to generate typed plans. No media is uploaded automatically.</p>
        </div>
      </div>
      <div className="nx-assistant-section">
        <h3 className="nx-subsection-title">Recent activity</h3>
        <ul className="nx-activity-list">
          {state.activity.slice(0, 6).map((item) => (
            <li key={item.id}>
              <span className="nx-tabular nx-meta">{item.at}</span>
              <span>{item.text}</span>
              <StatusBadge tone={item.tone === 'neutral' ? 'neutral' : item.tone} label={item.module} />
            </li>
          ))}
        </ul>
      </div>
      {state.notifications.some((n) => !n.read) && (
        <div className="nx-assistant-notices">
          <Bell size={14} aria-hidden="true" />
          <span>{state.notifications.filter((n) => !n.read).length} unread notices</span>
          <Button size="sm" variant="tertiary" onClick={() => dispatch({ type: 'notifications/clear' })}>Mark read</Button>
        </div>
      )}
    </div>
  ) : null;

  return (
    <>
      <AppShell
        activeModule={state.activeModule}
        workspace={state.settings.workspace}
        projectName={activeProject?.name ?? null}
        notificationCount={state.notifications.filter((n) => !n.read).length}
        onSelectModule={(module) => dispatch({ type: 'nav/select', module })}
        onNewProject={() => { dispatch({ type: 'nav/select', module: 'dashboard' }); dispatch({ type: 'dialogs/openCreateProject' }); }}
        onSettings={() => dispatch({ type: 'nav/select', module: 'settings' })}
        inspectorTitle="AI Assistant & Activity"
        inspectorContent={inspector}
      >
        {state.activeModule === 'dashboard' && <Dashboard />}
        {state.activeModule === 'editor' && <Editor />}
        {state.activeModule === 'templates' && <TemplateStudio />}
        {state.activeModule === 'clipper' && <VideoClipper />}
        {state.activeModule === 'voice' && <VoiceStudio />}
        {state.activeModule === 'agents' && <AgentOffice />}
        {state.activeModule === 'skills' && <SkillsHub />}
        {state.activeModule === 'render' && <RenderCenter />}
        {state.activeModule === 'settings' && <Settings />}
      </AppShell>
      <CreateProjectDialog
        open={state.createProjectDialog}
        onCreate={(name) => { dispatch({ type: 'project/create', name }); dispatch({ type: 'dialogs/closeCreateProject' }); }}
        onCancel={() => dispatch({ type: 'dialogs/closeCreateProject' })}
      />
      <div className="nx-toasts" role="status" aria-live="polite" aria-label="Notifications">
        {state.toasts.map((t) => (
          <div key={t.id} className={`nx-toast nx-toast--${t.tone}`}>
            <StatusBadge tone={t.tone === 'neutral' ? 'info' : t.tone} label={t.tone} />
            <span>{t.text}</span>
            <Button size="sm" variant="tertiary" iconOnly aria-label={`Dismiss ${t.text}`} onClick={() => dispatch({ type: 'toast/dismiss', id: t.id })} icon={<X size={14} aria-hidden="true" />} />
          </div>
        ))}
      </div>
    </>
  );
}

export function App() {
  return <StoreProvider><Shell /></StoreProvider>;
}
