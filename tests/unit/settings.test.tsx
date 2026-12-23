import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Settings } from '../../src/modules/Settings';
import { renderWithStore } from '../helpers';

describe('Settings', () => {
  it('shows general, providers and privacy tabs with local-first defaults', () => {
    renderWithStore(<Settings />);
    expect(screen.getByRole('heading', { name: 'Settings', level: 1 })).toBeInTheDocument();
    expect(screen.getByLabelText('Local-only mode')).toBeChecked();
    expect(screen.getByRole('tab', { name: 'Providers' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Privacy & security' })).toBeInTheDocument();
  });

  it('updates autosave interval and UI zoom', async () => {
    renderWithStore(<Settings />);
    await userEvent.selectOptions(screen.getByLabelText('Autosave interval (s)'), '30');
    await userEvent.selectOptions(screen.getByLabelText('App zoom'), '125');
    expect(screen.getByLabelText('Autosave interval (s)')).toHaveValue('30');
    expect(screen.getByLabelText('App zoom')).toHaveValue('125');
  });

  it('shows provider setup guidance without storing keys in the database', async () => {
    renderWithStore(<Settings />);
    await userEvent.click(screen.getByRole('tab', { name: 'Providers' }));
    expect(screen.getByRole('region', { name: 'Provider hub' })).toHaveTextContent('Windows Credential Manager');
    expect(screen.getByRole('region', { name: 'Provider hub' })).toHaveTextContent('Not configured');
  });

  it('requires explicit consent before media upload and confirms workspace reset', async () => {
    renderWithStore(<Settings />);
    await userEvent.click(screen.getByRole('tab', { name: 'Privacy & security' }));
    expect(screen.getByLabelText('Explicit media upload consent')).not.toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Reset demo workspace' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Demo workspace');
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
  });
});
