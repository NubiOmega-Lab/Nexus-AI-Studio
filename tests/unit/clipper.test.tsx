import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { VideoClipper } from '../../src/modules/VideoClipper';
import { renderWithStore } from '../helpers';

describe('AI Video Clipper', () => {
  it('renders source player, transcript panel and candidate list with explainable scores', () => {
    renderWithStore(<VideoClipper />);
    expect(screen.getByRole('heading', { name: 'AI Video Clipper', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Source player' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Transcript and timestamps' })).toBeInTheDocument();
    const candidates = screen.getByRole('region', { name: 'Clip candidates' });
    expect(candidates).toHaveTextContent('editorial estimate');
    expect(candidates).toHaveTextContent('Speech completeness');
    expect(candidates).toHaveTextContent('00:00:12:00 – 00:00:38:00');
  });

  it('selects a candidate and distinguishes AI suggestions from confirmed user edits', async () => {
    renderWithStore(<VideoClipper />);
    const review = screen.getByRole('region', { name: 'Review workspace' });
    expect(review).toHaveTextContent('AI suggestion');
    await userEvent.click(screen.getByRole('button', { name: 'Confirm boundaries' }));
    expect(review).toHaveTextContent('Confirmed user edit');
  });

  it('edits in/out boundaries and queues vertical export', async () => {
    renderWithStore(<VideoClipper />);
    await userEvent.selectOptions(screen.getByLabelText('In point (s)'), '15');
    await userEvent.selectOptions(screen.getByLabelText('Out point (s)'), '34');
    expect(screen.getByRole('region', { name: 'Review workspace' })).toHaveTextContent('00:00:15:00');
    await userEvent.click(screen.getByRole('button', { name: 'Export clip' }));
    expect(screen.getByTestId('state-probe')).toHaveAttribute('data-module', 'render');
  });

  it('shows an empty state when no candidates match the filter', async () => {
    renderWithStore(<VideoClipper />);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter candidates' }), 'no-such-moment');
    expect(screen.getByRole('status')).toHaveTextContent('No candidates match');
  });
});
