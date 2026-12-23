import { useState, type ReactNode } from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { ModuleId } from '../config/navigation';
import { Button } from './Button';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';

export interface AppShellProps {
  activeModule: ModuleId;
  workspace: string;
  projectName: string | null;
  notificationCount: number;
  onSelectModule: (id: ModuleId) => void;
  onNewProject: () => void;
  onSettings: () => void;
  inspectorTitle?: string;
  inspectorContent?: ReactNode;
  children: ReactNode;
}

export function AppShell({
  activeModule, workspace, projectName, notificationCount, onSelectModule, onNewProject, onSettings,
  inspectorTitle, inspectorContent, children,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const hasInspector = Boolean(inspectorTitle && inspectorContent);
  return (
    <div className={`nx-app-shell${hasInspector && !collapsed ? ' nx-app-shell--inspector' : ''}`}>
      <TopBar
        activeModule={activeModule}
        projectName={projectName}
        notificationCount={notificationCount}
        onNotifications={() => onSelectModule('dashboard')}
        onSettings={onSettings}
      />
      <div className="nx-app-body">
        <Sidebar
          activeModule={activeModule}
          workspace={workspace}
          projectName={projectName}
          onSelectModule={onSelectModule}
          onNewProject={onNewProject}
          onSelectProject={() => onSelectModule('dashboard')}
        />
        <main className="nx-main nx-scroll" id="main-content">{children}</main>
        {hasInspector && (
          <aside className="nx-right-pane" aria-label={inspectorTitle}>
            <div className="nx-right-pane-header">
              <span>{inspectorTitle}</span>
              <Button
                variant="tertiary"
                iconOnly
                size="sm"
                aria-label={collapsed ? `Expand ${inspectorTitle}` : `Collapse ${inspectorTitle}`}
                title={collapsed ? `Expand ${inspectorTitle}` : `Collapse ${inspectorTitle}`}
                onClick={() => setCollapsed((v) => !v)}
                icon={collapsed ? <PanelLeftOpen size={15} aria-hidden="true" /> : <PanelLeftClose size={15} aria-hidden="true" />}
              />
            </div>
            {!collapsed && <div className="nx-right-pane-body nx-scroll">{inspectorContent}</div>}
          </aside>
        )}
      </div>
    </div>
  );
}
