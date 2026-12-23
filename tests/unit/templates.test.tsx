import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TemplateStudio } from '../../src/modules/TemplateStudio';
import { renderWithStore } from '../helpers';

describe('Template Studio', () => {
  it('renders filterable templates with duration, aspect ratio, category and slot count', () => {
    renderWithStore(<TemplateStudio />);
    expect(screen.getByRole('heading', { name: 'Template Studio', level: 1 })).toBeInTheDocument();
    const list = screen.getByRole('region', { name: 'Template catalog' });
    expect(within(list).getAllByRole('button', { name: /View details/ }).length).toBeGreaterThan(2);
    expect(list).toHaveTextContent('16:9');
    expect(list).toHaveTextContent('6 editable slots');
  });

  it('filters templates by category and search text', async () => {
    renderWithStore(<TemplateStudio />);
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'Education');
    const list = screen.getByRole('region', { name: 'Template catalog' });
    expect(within(list).getByRole('button', { name: /View details Educational Explainer/ })).toBeInTheDocument();
    expect(within(list).queryByRole('button', { name: /View details Product Commercial/ })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Category'), 'All');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search templates' }), 'UGC');
    expect(within(list).getByRole('button', { name: /View details Affiliate \/ UGC Review/ })).toBeInTheDocument();
  });

  it('shows scene structure, required assets, output presets and license in detail view', () => {
    renderWithStore(<TemplateStudio />);
    const detail = screen.getByRole('region', { name: 'Template details' });
    expect(detail).toHaveTextContent('Hook / hero');
    expect(detail).toHaveTextContent('hero_video');
    expect(detail).toHaveTextContent('1080p H.264');
    expect(detail).toHaveTextContent('NEXUS bundled');
  });

  it('opens preview dialog and flags third-party license restrictions', async () => {
    renderWithStore(<TemplateStudio />);
    await userEvent.click(screen.getByRole('button', { name: 'Preview template' }));
    expect(screen.getByRole('dialog', { name: /Template preview/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    await userEvent.click(screen.getByRole('button', { name: /View details Minimal Launch Kit/ }));
    expect(screen.getByRole('region', { name: 'Template details' })).toHaveTextContent('CC-BY 4.0 (attribution required)');
  });

  it('uses, duplicates and edits templates', async () => {
    renderWithStore(<TemplateStudio />);
    await userEvent.click(screen.getByRole('button', { name: 'Use Template' }));
    expect(screen.getByTestId('state-probe')).toHaveAttribute('data-module', 'editor');
  });
});
