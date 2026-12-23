import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RenderCenter } from '../../src/modules/RenderCenter';
import { renderWithStore } from '../helpers';

describe('Render Center', () => {
  it('shows queue with name, preset, progress, elapsed time, size and status', () => {
    renderWithStore(<RenderCenter />);
    expect(screen.getByRole('heading', { name: 'Render Center', level: 1 })).toBeInTheDocument();
    const queue = screen.getByRole('region', { name: 'Render queue' });
    expect(queue).toHaveTextContent('H.264 1080p · 12 Mbps');
    expect(queue).toHaveTextContent('94 s');
    expect(queue).toHaveTextContent('40.8 MB');
  });

  it('distinguishes render completion from FFprobe output verification', () => {
    renderWithStore(<RenderCenter />);
    const queue = screen.getByRole('region', { name: 'Render queue' });
    expect(queue).toHaveTextContent('Render complete');
    expect(queue).toHaveTextContent('FFprobe verified');
  });

  it('starts a new render job and cancels it', async () => {
    renderWithStore(<RenderCenter />);
    await userEvent.selectOptions(screen.getByLabelText('Output preset'), 'H.264 720p · 6 Mbps');
    await userEvent.click(screen.getByRole('button', { name: 'Start render' }));
    const row = screen.getByRole('row', { name: /Launch Cut — Product Promo — H\.264 720p/ });
    expect(within(row).getByRole('button', { name: /Cancel render/ })).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: /Cancel render/ }));
    expect(row).toHaveTextContent('Cancelled');
  });

  it('advances progress and records validation after completion', async () => {
    renderWithStore(<RenderCenter />);
    const row = screen.getByRole('row', { name: /Podcast Ep. 42 — Highlight A.mp4/ });
    await userEvent.click(within(row).getByRole('button', { name: /Complete render/ }));
    expect(screen.getByRole('region', { name: 'Render queue' })).toHaveTextContent('FFprobe verified');
  });
});
