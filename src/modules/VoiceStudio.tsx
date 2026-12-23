import { useRef, useState } from 'react';
import { AudioLines, CheckCircle2, FileAudio, Info, Pause, Play, Plus, RefreshCw, Settings } from 'lucide-react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ModuleHeader } from '../components/ModuleHeader';
import { Panel } from '../components/Panel';
import { SectionHeader } from '../components/SectionHeader';
import { StatusBadge } from '../components/StatusBadge';
import { Tabs } from '../components/Tabs';
import { useStore } from '../state/store';
import { formatTimecode, ticksFromSeconds } from '../utils/time';

export function VoiceStudio() {
  const { state, dispatch } = useStore();
  const [tab, setTab] = useState('uploaded');
  const [script, setScript] = useState('');
  const [model, setModel] = useState('gemini-2.5-flash-preview-tts');
  const [voice, setVoice] = useState('Kore');
  const [previewing, setPreviewing] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const fps = state.timeline.fps;
  const uploaded = state.voiceAssets.filter((a) => a.source === 'uploaded');
  const generated = state.voiceAssets.filter((a) => a.source === 'gemini-tts');

  return (
    <div className="nx-module">
      <ModuleHeader
        title="Voice Studio"
        subtitle="Uploaded narration audio and Gemini text-to-speech, kept clearly separate"
        actions={<StatusBadge tone="teal" label={`${state.voiceAssets.length} voice assets`} />}
      />

      <div className="nx-voice-tabs-row">
        <Tabs
          items={[{ id: 'uploaded', label: 'Uploaded Audio', badge: String(uploaded.length) }, { id: 'tts', label: 'Gemini TTS', badge: String(generated.length) }]}
          value={tab}
          onChange={setTab}
          label="Voice sources"
        />
      </div>

      {tab === 'uploaded' ? (
        <div className="nx-voice-layout">
          <Panel title="Uploaded audio">
            <SectionHeader
              title="Uploaded audio"
              subtitle="User-owned audio · original source preserved"
              action={
                <>
                  <input ref={fileRef} type="file" accept="audio/*" multiple className="nx-visually-hidden" aria-label="Import audio files" onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    for (const file of files) dispatch({ type: 'voice/import', name: file.name, sizeKb: Math.max(1, Math.round(file.size / 1024)), durationTicks: ticksFromSeconds(12, fps) });
                    if (fileRef.current) fileRef.current.value = '';
                  }} />
                  <Button variant="primary" icon={<Plus size={15} aria-hidden="true" />} onClick={() => fileRef.current?.click()}>Import audio</Button>
                </>
              }
            />
            {uploaded.length === 0 ? (
              <EmptyState title="No uploaded voice-over" description="Import your own WAV or MP3 narration. The original file is preserved unchanged." actionLabel="Import audio" onAction={() => fileRef.current?.click()} />
            ) : (
              <div className="nx-voice-assets">
                {uploaded.map((asset) => (
                  <div key={asset.id} className="nx-voice-asset">
                    <div className="nx-voice-asset-head">
                      <FileAudio size={16} aria-hidden="true" />
                      <strong>{asset.name}</strong>
                      <StatusBadge tone="teal" label="Imported · original preserved" />
                    </div>
                    <Waveform />
                    <div className="nx-voice-asset-meta nx-meta nx-tabular">
                      <span>{formatTimecode(asset.durationTicks, fps)}</span>
                      <span>{asset.sizeKb} KB</span>
                      <span>Added {asset.createdAt}</span>
                      <Button size="sm" variant="tertiary" iconOnly aria-label={`Preview ${asset.name}`} title="Preview" onClick={() => setPreviewing(previewing === asset.id ? null : asset.id)} icon={previewing === asset.id ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
          <Panel title="Approved narration">
            <SectionHeader title="Approved narration" subtitle="Timing source for narration-led storyboards" />
            <p className="nx-detail-desc">Approved uploaded audio is never overwritten by generated speech. Use Voice Studio segments to align captions and shot timing in the Editor.</p>
            <StatusBadge tone="info" label="Local processing only" />
          </Panel>
        </div>
      ) : (
        <div className="nx-voice-layout">
          <Panel title="Gemini TTS generation">
            <SectionHeader title="Generate speech" subtitle="Text-to-speech only — not voice cloning" />
            <div className="nx-tts-notice">
              <Info size={15} aria-hidden="true" />
              <span>Gemini TTS converts script text into speech using documented model/voice presets. It does not clone a speaker's voice. Verify current model and voice names against official docs before live use.</span>
            </div>
            <div className="nx-field">
              <label className="nx-field-label" htmlFor="tts-script">Script</label>
              <textarea id="tts-script" className="nx-textarea" value={script} onChange={(e) => setScript(e.target.value)} placeholder="Enter narration script…" />
            </div>
            <div className="nx-tts-controls">
              <div className="nx-field">
                <label className="nx-field-label" htmlFor="tts-model">Model</label>
                <select id="tts-model" className="nx-select" value={model} onChange={(e) => setModel(e.target.value)}>
                  <option value="gemini-2.5-flash-preview-tts">gemini-2.5-flash-preview-tts</option>
                  <option value="gemini-2.5-pro-preview-tts">gemini-2.5-pro-preview-tts</option>
                </select>
              </div>
              <div className="nx-field">
                <label className="nx-field-label" htmlFor="tts-voice">Voice preset</label>
                <select id="tts-voice" className="nx-select" value={voice} onChange={(e) => setVoice(e.target.value)}>
                  <option value="Kore">Kore</option>
                  <option value="Aoede">Aoede</option>
                  <option value="Charon">Charon</option>
                  <option value="Puck">Puck</option>
                </select>
              </div>
            </div>
            <div className="nx-tts-actions">
              <Button variant="primary" icon={<AudioLines size={15} aria-hidden="true" />} disabled={!script.trim()} onClick={() => dispatch({ type: 'voice/generate', script, model, voice })}>Generate preview</Button>
              {!state.settings.geminiConfigured && (
                <EmptyState title="Gemini key not configured" description="Configure a Gemini API key in Settings to enable live text-to-speech. Local editing continues without it." actionLabel="Open Settings" onAction={() => dispatch({ type: 'nav/select', module: 'settings' })} />
              )}
            </div>
          </Panel>

          <Panel title="Generation history">
            <SectionHeader title="Generation history" subtitle="Generated · Gemini TTS · metadata preserved" />
            <div className="nx-generation-list nx-scroll">
              {state.voiceGenerations.length === 0 ? (
                <EmptyState title="No generations yet" description="Enter a script and generate a preview." />
              ) : state.voiceGenerations.map((gen) => (
                <div key={gen.id} className="nx-generation">
                  <div className="nx-generation-head">
                    <StatusBadge tone="success" label="Generated · Gemini TTS" />
                    <span className="nx-meta nx-tabular">{gen.createdAt}</span>
                  </div>
                  <div className="nx-meta">{gen.model} · {gen.voice}</div>
                  <p className="nx-detail-desc">“{gen.script}”</p>
                  <Waveform />
                  <table className="nx-table nx-segment-table">
                    <caption className="nx-visually-hidden">Segment timing</caption>
                    <thead><tr><th scope="col">Segment</th><th scope="col">Text</th><th scope="col">In</th><th scope="col">Out</th><th scope="col">Status</th></tr></thead>
                    <tbody>
                      {gen.segments.map((seg, i) => (
                        <tr key={seg.id}>
                          <td className="nx-tabular">{String(i + 1).padStart(2, '0')}</td>
                          <td>{seg.text}</td>
                          <td className="nx-num">{formatTimecode(seg.startTick, fps)}</td>
                          <td className="nx-num">{formatTimecode(seg.endTick, fps)}</td>
                          <td><StatusBadge tone="success" label="Ready" icon={<CheckCircle2 size={12} aria-hidden="true" />} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="nx-generation-actions">
                    <Button size="sm" variant="secondary" icon={<RefreshCw size={14} aria-hidden="true" />} onClick={() => dispatch({ type: 'voice/generate', script: gen.script, model: gen.model, voice: gen.voice })}>Regenerate</Button>
                    <Button size="sm" variant="tertiary" icon={<Settings size={14} aria-hidden="true" />} onClick={() => dispatch({ type: 'nav/select', module: 'settings' })}>Provider settings</Button>
                  </div>
                </div>
              ))}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}

function Waveform() {
  return (
    <div className="nx-audio-waveform" aria-hidden="true">
      {Array.from({ length: 64 }, (_, i) => <i key={i} style={{ height: `${18 + ((i * 29 + (i % 7) * 11) % 78)}%` }} />)}
    </div>
  );
}
