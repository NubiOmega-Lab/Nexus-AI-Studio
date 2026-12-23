import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '../../src/components/Button';
import { ConfirmDialog } from '../../src/components/ConfirmDialog';
import { CreateProjectDialog } from '../../src/components/CreateProjectDialog';
import { DataTable } from '../../src/components/DataTable';
import { EmptyState } from '../../src/components/EmptyState';
import { InspectorPanel } from '../../src/components/InspectorPanel';
import { Panel } from '../../src/components/Panel';
import { SectionHeader } from '../../src/components/SectionHeader';
import { StatusBadge } from '../../src/components/StatusBadge';
import { Tabs } from '../../src/components/Tabs';

describe('shared component primitives', () => {
  it('Button renders variants, accessible icon-only label and disabled state', async () => {
    const onClick = vi.fn();
    render(
      <>
        <Button variant="primary" onClick={onClick}>New project</Button>
        <Button variant="tertiary" iconOnly aria-label="Refresh list" onClick={onClick} />
        <Button disabled>Disabled</Button>
      </>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'New project' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Refresh list' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Disabled' })).toBeDisabled();
  });

  it('Tabs support roving keyboard navigation and selection', async () => {
    const onSelect = vi.fn();
    render(<Tabs items={[{ id: 'a', label: 'Media' }, { id: 'b', label: 'Effects' }, { id: 'c', label: 'Text' }]} value="a" onChange={onSelect} label="Asset bins" />);
    const first = screen.getByRole('tab', { name: 'Media' });
    expect(first).toHaveAttribute('aria-selected', 'true');
    first.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(onSelect).toHaveBeenCalledWith('b');
    await userEvent.click(screen.getByRole('tab', { name: 'Text' }));
    expect(onSelect).toHaveBeenCalledWith('c');
  });

  it('DataTable renders compact rows and sortable numeric headers', async () => {
    const rows = [
      { id: '1', name: 'Alpha', size: 120 },
      { id: '2', name: 'Beta', size: 40 },
    ];
    render(
      <DataTable
        caption="Files"
        columns={[
          { key: 'name', header: 'Name', render: (r) => r.name, sortValue: (r) => r.name },
          { key: 'size', header: 'Size', render: (r) => `${r.size} MB`, sortValue: (r) => r.size, numeric: true },
        ]}
        rows={rows}
        rowKey={(r) => r.id}
      />,
    );
    expect(screen.getAllByRole('row')).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: /Size/ }));
    expect(screen.getAllByRole('row')[1]).toHaveTextContent('Beta');
  });

  it('StatusBadge pairs semantic color with a text label and icon', () => {
    render(<StatusBadge tone="success" label="Verified" />);
    const badge = screen.getByText('Verified');
    expect(badge).toBeInTheDocument();
    expect(badge.closest('[data-tone]')).toHaveAttribute('data-tone', 'success');
    expect(badge.closest('[data-tone]')?.querySelector('svg')).toBeInTheDocument();
  });

  it('EmptyState explains the state and offers one recovery action', async () => {
    const onAction = vi.fn();
    render(<EmptyState title="No projects yet" description="Create a project to start editing." actionLabel="Create project" onAction={onAction} />);
    expect(screen.getByText(/Create a project to start editing/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('ConfirmDialog names destructive target, supports cancel and Escape', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete project"
        message="Delete project 'Launch Cut' and all local timeline data? This cannot be undone."
        confirmLabel="Delete project"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Launch Cut');
    await userEvent.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Delete project' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('CreateProjectDialog names the project and supports Escape', async () => {
    const onCreate = vi.fn();
    const onCancel = vi.fn();
    render(<CreateProjectDialog open onCreate={onCreate} onCancel={onCancel} />);
    const dialog = screen.getByRole('dialog', { name: 'Create project' });
    await userEvent.type(within(dialog).getByLabelText('Project name'), 'Spring Campaign');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create project' }));
    expect(onCreate).toHaveBeenCalledWith('Spring Campaign');
    await userEvent.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('Panel, SectionHeader and InspectorPanel provide labeled regions', () => {
    render(
      <Panel title="Recent projects">
        <SectionHeader title="Recent projects" subtitle="Local workspace" action={<Button>Open</Button>} />
        <InspectorPanel title="Clip inspector">Selected clip details</InspectorPanel>
      </Panel>,
    );
    expect(screen.getByRole('region', { name: 'Recent projects' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Clip inspector' })).toHaveTextContent('Selected clip details');
    expect(within(screen.getByRole('region', { name: 'Recent projects' })).getByRole('button', { name: 'Open' })).toBeInTheDocument();
  });
});
