import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Dashboard } from '../../src/modules/Dashboard';
import { renderWithStore } from '../helpers';

describe('Dashboard module', () => {
  it('shows compact project summary, primary actions, recent projects and template gallery', () => {
    renderWithStore(<Dashboard />);
    expect(screen.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New project' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Recent projects' })).toHaveTextContent('Launch Cut — Product Promo');
    expect(screen.getByRole('region', { name: 'Template gallery' })).toHaveTextContent('Product Commercial — 30s');
    expect(screen.getByTestId('state-probe')).toHaveAttribute('data-module', 'dashboard');
  });

  it('opens the shared create-project dialog from the primary action', async () => {
    renderWithStore(<Dashboard />);
    await userEvent.click(screen.getByRole('button', { name: 'New project' }));
    expect(screen.getByTestId('state-probe')).toHaveAttribute('data-create-dialog', 'true');
  });

  it('requires explicit confirmation naming the target before deleting a project', async () => {
    renderWithStore(<Dashboard />);
    const row = screen.getByRole('row', { name: /Podcast Ep. 42 Highlights/ });
    await userEvent.click(within(row).getByRole('button', { name: /Delete Podcast Ep. 42 Highlights/ }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Podcast Ep. 42 Highlights');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('region', { name: 'Recent projects' })).toHaveTextContent('Podcast Ep. 42 Highlights');
  });

  it('uses a template as an entry point into the editor', async () => {
    renderWithStore(<Dashboard />);
    const gallery = screen.getByRole('region', { name: 'Template gallery' });
    await userEvent.click(within(gallery).getByRole('button', { name: /Use Product Commercial — 30s/ }));
    expect(screen.getByTestId('state-probe')).toHaveAttribute('data-module', 'editor');
  });
});
