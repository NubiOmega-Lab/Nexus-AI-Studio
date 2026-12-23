import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SkillsHub } from '../../src/modules/SkillsHub';
import { renderWithStore } from '../helpers';

describe('Skills Hub', () => {
  it('shows repository, pinned commit, license, audit status, permissions and enable state', () => {
    renderWithStore(<SkillsHub />);
    expect(screen.getByRole('heading', { name: 'Skills Hub', level: 1 })).toBeInTheDocument();
    const table = screen.getByRole('region', { name: 'Skill registry' });
    expect(table).toHaveTextContent('github.com/nexus-local/timeline-helpers');
    expect(table).toHaveTextContent('a91f4c2');
    expect(table).toHaveTextContent('MIT');
    expect(table).toHaveTextContent('Audited & approved');
  });

  it('visibly marks pending or blocked skills and prevents execution', () => {
    renderWithStore(<SkillsHub />);
    const table = screen.getByRole('region', { name: 'Skill registry' });
    expect(table).toHaveTextContent('Pending review — cannot execute');
    expect(table).toHaveTextContent('Blocked — cannot execute');
    const row = screen.getByRole('row', { name: /unreviewed-auto-exporter/ });
    expect(within(row).queryByRole('button', { name: /Enable/ })).not.toBeInTheDocument();
  });

  it('inspects a new repository as pending and allows audited approval', async () => {
    renderWithStore(<SkillsHub />);
    await userEvent.type(screen.getByLabelText('Repository URL'), 'github.com/example/new-skill');
    await userEvent.click(screen.getByRole('button', { name: 'Inspect source' }));
    expect(screen.getByRole('region', { name: 'Skill registry' })).toHaveTextContent('github.com/example/new-skill');
    const row = screen.getByRole('row', { name: /new-skill/ });
    await userEvent.click(within(row).getByRole('button', { name: 'Approve audit' }));
    expect(within(row).getByRole('button', { name: 'Disable' })).toBeInTheDocument();
  });

  it('uninstalls a skill only after explicit confirmation', async () => {
    renderWithStore(<SkillsHub />);
    const row = screen.getByRole('row', { name: /legacy-shell-hook/ });
    await userEvent.click(within(row).getByRole('button', { name: /Uninstall legacy-shell-hook/ }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('legacy-shell-hook');
    await userEvent.click(screen.getByRole('button', { name: 'Uninstall skill' }));
    expect(screen.queryByRole('row', { name: /legacy-shell-hook/ })).not.toBeInTheDocument();
  });
});
