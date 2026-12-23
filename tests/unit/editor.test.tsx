import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Editor } from '../../src/modules/Editor';
import { renderWithStore } from '../helpers';

describe('Editor and multitrack timeline', () => {
  it('renders dedicated workspace with tools, asset tabs, multitrack timeline and preview monitor', () => {
    renderWithStore(<Editor />);
    expect(screen.getByRole('heading', { name: 'Editor', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('tablist', { name: 'Asset bins' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Multitrack timeline' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Preview monitor' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Undo/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Redo/ })).toBeInTheDocument();
  });

  it('searches media bin and switches between asset tabs', async () => {
    renderWithStore(<Editor />);
    const bin = screen.getByRole('region', { name: 'Asset bin' });
    await userEvent.type(within(bin).getByRole('searchbox', { name: 'Search assets' }), 'hero');
    expect(within(bin).getByText('hero_product_a.mp4')).toBeInTheDocument();
    expect(within(bin).queryByText('ambient_bed.mp3')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Text' }));
    expect(within(bin).getByRole('button', { name: 'Add title' })).toBeInTheDocument();
  });

  it('splits a selected clip at the playhead and undoes/redoes the edit', async () => {
    renderWithStore(<Editor />);
    const before = Number(screen.getByTestId('state-probe').getAttribute('data-clips'));
    await userEvent.click(screen.getByRole('button', { name: /Split at playhead/ }));
    expect(Number(screen.getByTestId('state-probe').getAttribute('data-clips'))).toBe(before + 1);
    await userEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(Number(screen.getByTestId('state-probe').getAttribute('data-clips'))).toBe(before);
    await userEvent.click(screen.getByRole('button', { name: /Redo/ }));
    expect(Number(screen.getByTestId('state-probe').getAttribute('data-clips'))).toBe(before + 1);
  });

  it('supports keyboard shortcuts for split and undo', async () => {
    renderWithStore(<Editor />);
    const before = Number(screen.getByTestId('state-probe').getAttribute('data-clips'));
    await userEvent.keyboard('s');
    expect(Number(screen.getByTestId('state-probe').getAttribute('data-clips'))).toBe(before + 1);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(Number(screen.getByTestId('state-probe').getAttribute('data-clips'))).toBe(before);
  });

  it('selects a clip and exposes inspector trim/move/delete actions', async () => {
    renderWithStore(<Editor />);
    await userEvent.click(screen.getByRole('button', { name: /Select clip studio_broll.mp4/ }));
    const inspector = screen.getByRole('complementary', { name: 'Clip inspector' });
    expect(inspector).toHaveTextContent('studio_broll.mp4');
    await userEvent.click(within(inspector).getByRole('button', { name: 'Trim -1s' }));
    await userEvent.click(within(inspector).getByRole('button', { name: 'Move +1s' }));
    await userEvent.click(within(inspector).getByRole('button', { name: 'Delete clip' }));
    expect(screen.queryByRole('button', { name: /Select clip studio_broll.mp4/ })).not.toBeInTheDocument();
  });

  it('allows adding a title card from the Text bin to the timeline', async () => {
    renderWithStore(<Editor />);
    await userEvent.click(screen.getByRole('tab', { name: 'Text' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Title text' }), 'Launch Offer');
    await userEvent.click(screen.getByRole('button', { name: 'Add title' }));
    expect(screen.getByRole('button', { name: 'Select clip Title: Launch Offer' })).toHaveTextContent('Launch Offer');
  });
});

describe('Editor native timeline integration surface', () => {
  it('labels browser preview as local, adds a track, and exposes volume/effect controls', async () => {
    renderWithStore(<Editor />);
    expect(screen.getByTestId('timeline-sync-status')).toHaveTextContent('Browser preview');
    expect(screen.getByTestId('timeline-sync-status')).toHaveTextContent('not saved natively');
    expect(screen.getByRole('button', { name: /Export \(M4\)/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Add track' }));
    expect(screen.getByText('V2 Video')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Select clip studio_broll.mp4/ }));
    const inspector = screen.getByRole('complementary', { name: 'Clip inspector' });
    expect(within(inspector).getByLabelText('Volume (0–4)')).toBeInTheDocument();
    expect(within(inspector).getByRole('button', { name: 'Set volume' })).toBeInTheDocument();
    expect(within(inspector).getByRole('button', { name: 'Add effect' })).toBeInTheDocument();
  });
});
