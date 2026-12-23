import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AppShell } from '../../src/components/AppShell';
import { Sidebar } from '../../src/components/Sidebar';
import { TopBar } from '../../src/components/TopBar';
import { MODULES } from '../../src/config/navigation';

describe('app shell, navigation and sidebar', () => {
  it('defines all nine modules in the required order', () => {
    expect(MODULES.map((m) => m.id)).toEqual([
      'dashboard', 'editor', 'templates', 'clipper', 'voice', 'agents', 'skills', 'render', 'settings',
    ]);
  });

  it('TopBar shows brand, active module, project context, notifications and settings', async () => {
    const onNotify = vi.fn();
    const onSettings = vi.fn();
    render(
      <TopBar
        activeModule="editor"
        projectName="Launch Cut"
        notificationCount={2}
        onNotifications={onNotify}
        onSettings={onSettings}
      />,
    );
    expect(screen.getByText('NEXUS')).toBeInTheDocument();
    expect(screen.getByText('Editor')).toBeInTheDocument();
    expect(screen.getByText('Launch Cut')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Notifications, 2 unread/ }));
    expect(onNotify).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onSettings).toHaveBeenCalledTimes(1);
  });

  it('Sidebar renders workspace selector, new project, module links and marks current module', async () => {
    const onSelect = vi.fn();
    const onNewProject = vi.fn();
    render(
      <Sidebar
        activeModule="dashboard"
        workspace="Local Studio"
        projectName="Launch Cut"
        onSelectModule={onSelect}
        onNewProject={onNewProject}
      />,
    );
    expect(screen.getByRole('button', { name: /Workspace: Local Studio/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'New project' }));
    expect(onNewProject).toHaveBeenCalledTimes(1);
    const nav = screen.getByRole('navigation', { name: 'Modules' });
    const current = nav.querySelector('[aria-current="page"]');
    expect(current).toHaveTextContent('Dashboard');
    await userEvent.click(screen.getByRole('link', { name: 'Render Center' }));
    expect(onSelect).toHaveBeenCalledWith('render');
  });

  it('AppShell exposes main landmark and optional collapsible inspector', async () => {
    render(
      <AppShell
        activeModule="dashboard"
        workspace="Local Studio"
        projectName="Launch Cut"
        notificationCount={0}
        onSelectModule={vi.fn()}
        onNewProject={vi.fn()}
        onSettings={vi.fn()}
        inspectorTitle="AI Assistant"
        inspectorContent={<p>Assistant ready</p>}
      >
        <div>Dashboard content</div>
      </AppShell>,
    );
    expect(screen.getByRole('main')).toHaveTextContent('Dashboard content');
    expect(screen.getByRole('complementary', { name: 'AI Assistant' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Collapse AI Assistant' })).toBeInTheDocument();
  });
});
