import { ChevronDown, FolderOpen, Plus } from 'lucide-react';
import { MODULES, MODULE_GROUPS, type ModuleId } from '../config/navigation';
import { Button } from './Button';

export interface SidebarProps {
  activeModule: ModuleId;
  workspace: string;
  projectName: string | null;
  onSelectModule: (id: ModuleId) => void;
  onNewProject: () => void;
  onSelectProject?: () => void;
}

export function Sidebar({ activeModule, workspace, projectName, onSelectModule, onNewProject, onSelectProject }: SidebarProps) {
  return (
    <aside className="nx-sidebar" aria-label="Workspace sidebar">
      <div className="nx-sidebar-top">
        <button type="button" className="nx-workspace-select" aria-label={`Workspace: ${workspace}`} title={`Workspace: ${workspace}`}>
          <span className="nx-workspace-avatar" aria-hidden="true">L</span>
          <span className="nx-workspace-text">
            <strong>{workspace}</strong>
            <small>Local-first workspace</small>
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </button>
        <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={onNewProject} className="nx-sidebar-new">
          New project
        </Button>
      </div>

      <div className="nx-sidebar-project">
        <span className="nx-sidebar-label">Current project</span>
        <button type="button" className="nx-project-slot" onClick={onSelectProject} title={projectName ?? 'No project open'}>
          <FolderOpen size={15} aria-hidden="true" />
          <span>{projectName ?? 'No project open'}</span>
        </button>
      </div>

      <nav className="nx-sidebar-nav nx-scroll" aria-label="Modules">
        {MODULE_GROUPS.map((group) => (
          <div key={group.id} className="nx-nav-group">
            <div className="nx-sidebar-label">{group.label}</div>
            {MODULES.filter((m) => m.group === group.id).map((item) => {
              const Icon = item.icon;
              const active = item.id === activeModule;
              return (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  className={`nx-nav-link${active ? ' is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  title={item.description}
                  onClick={(event) => { event.preventDefault(); onSelectModule(item.id); }}
                >
                  <Icon size={17} aria-hidden="true" />
                  <span>{item.label}</span>
                </a>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="nx-sidebar-footer">
        <span className="nx-sidebar-label">Local engine</span>
        <span className="nx-sidebar-status">FFmpeg 9.0.1 · Offline ready</span>
      </div>
    </aside>
  );
}
