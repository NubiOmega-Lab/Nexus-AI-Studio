import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createDemoState } from '../../src/data/fixtures';
import { VoiceStudio } from '../../src/modules/VoiceStudio';
import { renderWithStore } from '../helpers';

describe('Voice Studio', () => {
  it('separates Uploaded Audio from Gemini TTS and never implies voice cloning', () => {
    renderWithStore(<VoiceStudio />);
    expect(screen.getByRole('tab', { name: /Uploaded Audio/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Gemini TTS/ })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Uploaded audio' })).toHaveTextContent('original source preserved');
    expect(screen.queryByText(/voice cloning/i)).not.toBeInTheDocument();
  });

  it('imports user-owned audio with clear imported label and waveform', async () => {
    renderWithStore(<VoiceStudio />);
    const input = screen.getByLabelText('Import audio files');
    await userEvent.upload(input, new File(['audio-bytes'], 'my_narration.wav', { type: 'audio/wav' }));
    const uploaded = screen.getByRole('region', { name: 'Uploaded audio' });
    expect(within(uploaded).getByText('my_narration.wav')).toBeInTheDocument();
    expect(uploaded).toHaveTextContent('Imported · original preserved');
  });

  it('blocks TTS generation with setup guidance when Gemini key is not configured', async () => {
    renderWithStore(<VoiceStudio />);
    await userEvent.click(screen.getByRole('tab', { name: /Gemini TTS/ }));
    expect(screen.getByText(/not voice cloning/i)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Script'), 'A short product intro.');
    await userEvent.click(screen.getByRole('button', { name: 'Generate preview' }));
    expect(screen.getByRole('status')).toHaveTextContent('Configure a Gemini API key');
  });

  it('shows script, model, voice, waveform and segment timings when configured', async () => {
    const seed = createDemoState();
    seed.settings.geminiConfigured = true;
    renderWithStore(<VoiceStudio />, seed);
    await userEvent.click(screen.getByRole('tab', { name: /Gemini TTS/ }));
    await userEvent.type(screen.getByLabelText('Script'), 'Meet the new standard. Built to last.');
    await userEvent.selectOptions(screen.getByLabelText('Voice preset'), 'Aoede');
    await userEvent.click(screen.getByRole('button', { name: 'Generate preview' }));
    const generations = screen.getByRole('region', { name: 'Generation history' });
    expect(generations).toHaveTextContent('Aoede');
    expect(generations).toHaveTextContent('00:00:00:00');
    expect(generations).toHaveTextContent('Generated · Gemini TTS');
  });
});
