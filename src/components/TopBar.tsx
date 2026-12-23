import { Bell, Minus, Settings, Square, X } from 'lucide-react';
import { MODULES, type ModuleId } from '../config/navigation';
import { Button } from './Button';

export interface TopBarProps {
  activeModule: ModuleId;
  projectName: string | null;
  notificationCount: number;
  onNotifications: () => void;
  onSettings: () => void;
}

export function TopBar({ activeModule, projectName, notificationCount, onNotifications, onSettings }: TopBarProps) {
  const module = MODULES.find((m) => m.id === activeModule);
  return (
    <header className="nx-topbar">
      <div className="nx-topbar-left">
        <div className="nx-brand" aria-label="NEXUS AI Video Studio">
          <span className="nx-brand-mark" aria-hidden="true">N</span>
          <span className="nx-brand-name">NEXUS</span>
          <span className="nx-brand-sub">AI Video Studio</span>
        </div>
        <span className="nx-topbar-sep" aria-hidden="true" />
        <span className="nx-topbar-module">{module?.label}</span>
      </div>
      <div className="nx-topbar-center">
        {projectName ? (
          <span className="nx-context-chip" title={`Current project: ${projectName}`}>
            <span className="nx-context-label">Project</span>
            <strong>{projectName}</strong>
          </span>
        ) : (
          <span className="nx-context-empty">No project open</span>
        )}
      </div>
      <div className="nx-topbar-right">
        <Button
          variant="tertiary"
          iconOnly
          aria-label={notificationCount > 0 ? `Notifications, ${notificationCount} unread` : 'Notifications'}
          title="Notifications"
          onClick={onNotifications}
          icon={<Bell size={17} aria-hidden="true" />}
        >
          {notificationCount > 0 && <span className="nx-notif-dot nx-tabular" aria-hidden="true">{notificationCount}</span>}
        </Button>
        <Button variant="tertiary" iconOnly aria-label="Settings" title="Settings" onClick={onSettings} icon={<Settings size={17} aria-hidden="true" />} />
        <span className="nx-topbar-sep" aria-hidden="true" />
        <div className="nx-window-controls" aria-label="Window controls">
          <Button variant="tertiary" iconOnly size="sm" aria-label="Minimize window" disabled icon={<Minus size={14} aria-hidden="true" />} />
          <Button variant="tertiary" iconOnly size="sm" aria-label="Maximize window" disabled icon={<Square size={12} aria-hidden="true" />} />
          <Button variant="tertiary" iconOnly size="sm" aria-label="Close window" disabled icon={<X size={14} aria-hidden="true" />} />
        </div>
      </div>
    </header>
  );
}
