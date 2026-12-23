import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { AgentOffice } from '../../src/modules/AgentOffice';
import { renderWithStore } from '../helpers';

describe('Agent Office', () => {
  it('renders an operational agent table with role, state, task, permissions and last activity', () => {
    renderWithStore(<AgentOffice />);
    expect(screen.getByRole('heading', { name: 'Agent Office', level: 1 })).toBeInTheDocument();
    const table = screen.getByRole('region', { name: 'Agent registry' });
    expect(table).toHaveTextContent('AG-008');
    expect(table).toHaveTextContent('Timeline inspection and typed plans');
    expect(table).toHaveTextContent('project:read');
    expect(table).toHaveTextContent('Plan pending approval');
  });

  it('shows approval queue with typed plan summary and allows approve or cancel', async () => {
    renderWithStore(<AgentOffice />);
    await userEvent.click(screen.getByRole('tab', { name: /Tasks & approvals/ }));
    const queue = screen.getByRole('region', { name: 'Task queue' });
    expect(queue).toHaveTextContent('SplitClip(clip-02, 420)');
    await userEvent.click(within(queue).getByRole('button', { name: 'Approve plan' }));
    expect(queue).toHaveTextContent('Completed');
  });

  it('queues a new agent task and shows logs', async () => {
    renderWithStore(<AgentOffice />);
    await userEvent.type(screen.getByLabelText('Task instruction'), 'Check audio peaks');
    await userEvent.click(screen.getByRole('button', { name: 'Queue task' }));
    await userEvent.click(screen.getByRole('tab', { name: /Tasks & approvals/ }));
    expect(screen.getByRole('region', { name: 'Task queue' })).toHaveTextContent('Check audio peaks');
    await userEvent.click(screen.getByRole('tab', { name: /Logs/ }));
    expect(screen.getByRole('region', { name: 'Activity log' })).toHaveTextContent('Agent Office');
  });
});
