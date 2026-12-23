import { useState } from 'react';
import { Check, Crop, Film, Pause, Play, Scissors, Search } from 'lucide-react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ModuleHeader } from '../components/ModuleHeader';
import { Panel } from '../components/Panel';
import { SectionHeader } from '../components/SectionHeader';
import { StatusBadge } from '../components/StatusBadge';
import { useStore } from '../state/store';
import { formatTimecode, ticksFromSeconds } from '../utils/time';

const TRANSCRIPT = [
  { sec: 8, text: 'Today we are looking at how the mechanism works in real conditions…' },
  { sec: 12, text: '…the first thing you notice is how quiet the mechanism is.' },
  { sec: 24, text: 'It holds alignment even under load, without drifting.' },
  { sec: 64, text: '…compared to the older model, this cuts setup time in half…' },
  { sec: 150, text: '…if you want something reliable every day, this is the one I would pick…' },
];

export function VideoClipper() {
  const { state, dispatch } = useStore();
  const [query, setQuery] = useState('');
  const [sourceTick, setSourceTick] = useState(ticksFromSeconds(12, 30));
  const [analyzing, setAnalyzing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const fps = 30;

  const filtered = state.candidates.filter((c) => c.label.toLowerCase().includes(query.toLowerCase()));
  const selected = state.candidates.find((c) => c.id === state.selectedCandidateId) ?? state.candidates[0];
  const inSec = Math.round((selected?.inTick ?? 0) / fps);
  const outSec = Math.round((selected?.outTick ?? 30 * fps) / fps);
  const seconds = Array.from({ length: 180 }, (_, i) => i + 1);

  return (
    <div className="nx-module">
      <ModuleHeader
        title="AI Video Clipper"
        subtitle="Long-to-short candidate review with source traceability"
        actions={
          <Button variant="secondary" icon={<Scissors size={15} aria-hidden="true" />} onClick={() => { setAnalyzing(true); setTimeout(() => setAnalyzing(false), 200); }}>
            Analyze source
          </Button>
        }
      />

      <div className="nx-clipper-top">
        <Panel title="Source player">
          <SectionHeader title="Source player" subtitle="studio_broll.mp4 · 1920×1080 · 30 fps" />
          <div className="nx-source-frame">
            <Film size={26} aria-hidden="true" />
            <strong>Long-form source</strong>
            <span className="nx-meta nx-tabular">{formatTimecode(sourceTick, fps)}</span>
          </div>
          <div className="nx-source-controls">
            <Button size="sm" variant="secondary" iconOnly aria-label={playing ? 'Pause source' : 'Play source'} onClick={() => setPlaying((v) => !v)} icon={playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} />
            <input type="range" min={0} max={180 * fps} value={sourceTick} aria-label="Source playback position" onChange={(e) => setSourceTick(Number(e.target.value))} />
            <span className="nx-timecode nx-tabular">{formatTimecode(sourceTick, fps)}</span>
          </div>
        </Panel>

        <Panel title="Transcript and timestamps">
          <SectionHeader title="Transcript and timestamps" subtitle="Click a timestamp to seek the source" />
          <div className="nx-transcript nx-scroll">
            {TRANSCRIPT.map((line) => (
              <button key={line.sec} type="button" className="nx-transcript-line" onClick={() => setSourceTick(ticksFromSeconds(line.sec, fps))}>
                <span className="nx-tabular">{formatTimecode(ticksFromSeconds(line.sec, fps), fps)}</span>
                <span>{line.text}</span>
              </button>
            ))}
          </div>
          {analyzing && <p className="nx-meta" role="status">Analyzing source for candidate moments…</p>}
        </Panel>
      </div>

      <div className="nx-clipper-bottom">
        <Panel title="Clip candidates">
          <SectionHeader title="Clip candidates" subtitle="Scores are editorial estimates, not virality predictions" />
          <div className="nx-search nx-clipper-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" className="nx-input" aria-label="Filter candidates" placeholder="Filter candidates" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="nx-candidate-list nx-scroll">
            {filtered.length === 0 ? (
              <EmptyState title="No candidates match" description="Adjust the filter or re-run analysis on the source." actionLabel="Clear filter" onAction={() => setQuery('')} />
            ) : filtered.map((c) => (
              <div key={c.id} className={`nx-candidate${selected?.id === c.id ? ' is-selected' : ''}`}>
                <div className="nx-candidate-head">
                  <button type="button" className="nx-candidate-select" onClick={() => dispatch({ type: 'clipper/select', candidateId: c.id })} aria-pressed={selected?.id === c.id}>
                    <strong>{c.label}</strong>
                    <span className="nx-meta nx-tabular">{c.sourceTimecode}</span>
                  </button>
                  <span className="nx-score nx-tabular" title="Editorial estimate">{c.score}</span>
                </div>
                <div className="nx-candidate-status">
                  <StatusBadge tone={c.status === 'confirmed' ? 'success' : 'info'} label={c.status === 'confirmed' ? 'Confirmed user edit' : 'AI suggestion'} />
                </div>
                <ul className="nx-signals">
                  {c.signals.map((s) => (
                    <li key={s.label}><span>{s.label}</span><strong className="nx-tabular">{s.value}</strong><small>{s.detail}</small></li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Panel>

        <Panel title="Review workspace">
          <SectionHeader title="Review workspace" subtitle="Edit boundaries and vertical crop before export" />
          {selected ? (
            <div className="nx-review">
              <div className="nx-review-status">
                <StatusBadge tone={selected.status === 'confirmed' ? 'success' : 'info'} label={selected.status === 'confirmed' ? 'Confirmed user edit' : 'AI suggestion'} />
                <span className="nx-meta nx-tabular">Selected {formatTimecode(selected.inTick, fps)} – {formatTimecode(selected.outTick, fps)}</span>
              </div>
              <div className="nx-review-crop">
                <div className="nx-crop-frame" aria-label="Vertical 9:16 crop preview">
                  <Crop size={18} aria-hidden="true" />
                  <strong>9:16 vertical crop</strong>
                  <span className="nx-meta nx-tabular">x {Math.round(selected.verticalCrop.x * 100)}% · w {Math.round(selected.verticalCrop.w * 100)}%</span>
                </div>
              </div>
              <div className="nx-boundary-row">
                <div className="nx-field">
                  <label className="nx-field-label" htmlFor="clip-in">In point (s)</label>
                  <select id="clip-in" className="nx-select" value={inSec} onChange={(e) => dispatch({ type: 'clipper/updateBounds', candidateId: selected.id, inTick: ticksFromSeconds(Number(e.target.value), fps), outTick: selected.outTick })}>
                    {seconds.slice(0, outSec).map((s) => <option key={s} value={s}>{s}s · {formatTimecode(ticksFromSeconds(s, fps), fps)}</option>)}
                  </select>
                </div>
                <div className="nx-field">
                  <label className="nx-field-label" htmlFor="clip-out">Out point (s)</label>
                  <select id="clip-out" className="nx-select" value={outSec} onChange={(e) => dispatch({ type: 'clipper/updateBounds', candidateId: selected.id, inTick: selected.inTick, outTick: ticksFromSeconds(Number(e.target.value), fps) })}>
                    {seconds.slice(inSec + 1, 181).map((s) => <option key={s} value={s}>{s}s · {formatTimecode(ticksFromSeconds(s, fps), fps)}</option>)}
                  </select>
                </div>
              </div>
              <blockquote className="nx-transcript-quote">“{selected.transcriptExcerpt}”</blockquote>
              <div className="nx-review-actions">
                <Button variant="secondary" icon={<Check size={15} aria-hidden="true" />} onClick={() => dispatch({ type: 'clipper/confirm', candidateId: selected.id })}>Confirm boundaries</Button>
                <Button variant="primary" icon={<Scissors size={15} aria-hidden="true" />} onClick={() => dispatch({ type: 'clipper/export', candidateId: selected.id })}>Export clip</Button>
              </div>
            </div>
          ) : (
            <EmptyState title="No candidate selected" description="Select a candidate to review its boundaries." />
          )}
        </Panel>
      </div>
    </div>
  );
}
