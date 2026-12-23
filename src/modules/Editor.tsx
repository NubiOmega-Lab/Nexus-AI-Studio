import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Download, Magnet, Mic2, Pause, Play, Plus, Redo2, Search, Scissors,
  Type, Undo2, ZoomIn, ZoomOut, Volume2, VolumeX, Lock, Trash2,
} from 'lucide-react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { InspectorPanel } from '../components/InspectorPanel';
import { StatusBadge } from '../components/StatusBadge';
import { Tabs } from '../components/Tabs';
import { isTauriRuntime } from '../services/bridge';
import { useStore } from '../state/store';
import { NativeMediaBin } from './NativeMediaBin';
import type { Clip, TrackKind } from '../types/domain';
import type { EffectType } from '../services/timelineService';
import { formatTimecode, ticksFromSeconds } from '../utils/time';

const BIN_TABS = [
  { id: 'media', label: 'Media' },
  { id: 'effects', label: 'Effects' },
  { id: 'transitions', label: 'Transitions' },
  { id: 'text', label: 'Text' },
  { id: 'audio', label: 'Audio' },
];

const STATIC_BIN_ITEMS: Record<string, string[]> = {
  effects: ['Color Balance', 'Crop & Pad', 'Sharpen', 'Denoise', 'Lumetri Match'],
  transitions: ['Cross Dissolve', 'Dip to Black', 'Wipe Left', 'Slide', 'Cut'],
  audio: ['Normalize -14 LUFS', 'Fade In / Out', 'High-pass 80 Hz', 'Compressor', 'Denoise'],
};

export function Editor() {
  const { state, dispatch } = useStore();
  const tl = state.timeline;
  const [binTab, setBinTab] = useState('media');
  const [query, setQuery] = useState('');
  const [titleText, setTitleText] = useState('');
  const [aspect, setAspect] = useState('16:9');
  const [playing, setPlaying] = useState(false);
  const [loadingBin, setLoadingBin] = useState(false);
  const [newTrackKind, setNewTrackKind] = useState<TrackKind>('video');
  const [volumeInput, setVolumeInput] = useState('1');
  const [opacityInput, setOpacityInput] = useState('1');
  const [effectType, setEffectType] = useState<EffectType>('brightness');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const activeProject = state.projects.find((p) => p.id === state.activeProjectId);
  const selectedClip = tl.clips.find((c) => c.id === tl.selectedClipId) ?? null;
  const nextClip = selectedClip
    ? tl.clips
        .filter((c) => c.trackId === selectedClip.trackId && c.startTick >= selectedClip.startTick + selectedClip.durationTicks)
        .sort((a, b) => a.startTick - b.startTick)[0] ?? null
    : null;
  const adjacentNext = nextClip && selectedClip && nextClip.startTick === selectedClip.startTick + selectedClip.durationTicks
    ? nextClip
    : null;
  const fps = tl.fps;
  const native = isTauriRuntime();

  const sequenceDuration = useMemo(() => {
    const maxClipEnd = tl.clips.reduce((max, c) => Math.max(max, c.startTick + c.durationTicks), 0);
    return Math.max(ticksFromSeconds(45, fps), maxClipEnd + ticksFromSeconds(5, fps));
  }, [tl.clips, fps]);

  function splitAtPlayhead() {
    const candidate = tl.clips.find((c) => c.id === tl.selectedClipId && tl.playheadTick > c.startTick && tl.playheadTick < c.startTick + c.durationTicks)
      ?? tl.clips.find((c) => tl.playheadTick > c.startTick && tl.playheadTick < c.startTick + c.durationTicks);
    if (candidate) dispatch({ type: 'timeline/split', clipId: candidate.id, atTick: tl.playheadTick });
  }

  function deleteSelected() {
    if (tl.selectedClipId) dispatch({ type: 'timeline/delete', clipId: tl.selectedClipId });
  }

  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault(); dispatch({ type: 'timeline/undo' });
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault(); dispatch({ type: 'timeline/redo' });
      } else if (e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault(); splitAtPlayhead();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault(); deleteSelected();
      } else if (e.key === ' ') {
        e.preventDefault(); setPlaying((v) => !v);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function onRulerKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const delta = (e.key === 'ArrowRight' ? 1 : -1) * fps;
      dispatch({ type: 'timeline/setPlayhead', tick: tl.playheadTick + delta });
    }
  }

  function onRulerClick(e: React.MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left + e.currentTarget.scrollLeft;
    dispatch({ type: 'timeline/setPlayhead', tick: Math.round((px / tl.zoom) * fps) });
  }

  function onImportFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setLoadingBin(true);
    const items = Array.from(files).map((file) => ({
      name: file.name,
      kind: (file.type.startsWith('audio/') ? 'audio' : file.type.startsWith('image/') ? 'image' : 'video') as 'audio' | 'image' | 'video',
      sizeMb: Math.max(0.1, Number((file.size / (1024 * 1024)).toFixed(1))),
      durationTicks: ticksFromSeconds(12, fps),
    }));
    dispatch({ type: 'media/import', files: items });
    setLoadingBin(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  const filteredAssets = state.assets.filter((a) => a.name.toLowerCase().includes(query.toLowerCase()));
  const visibleStatic = (STATIC_BIN_ITEMS[binTab] ?? []).filter((item) => item.toLowerCase().includes(query.toLowerCase()));
  const zoomPxPerSec = tl.zoom;
  const totalWidth = Math.max(960, Math.ceil((sequenceDuration / fps) * zoomPxPerSec));
  const rulerSeconds = Math.ceil(totalWidth / zoomPxPerSec);

  return (
    <div className="nx-editor">
      <div className="nx-editor-toolbar">
        <div className="nx-editor-identity">
          <h1>Editor</h1>
          <span className="nx-topbar-sep" aria-hidden="true" />
          <strong>{activeProject?.name ?? 'No project'}</strong>
          <StatusBadge tone="neutral" label={`Sequence rev ${tl.revision}`} />
          <span className="nx-meta" data-testid="timeline-sync-status" role="status">
            {native
              ? tl.syncState === 'native'
                ? tl.pending
                  ? 'Native timeline · saving…'
                  : 'Native timeline · saved'
                : 'Native timeline · loading…'
              : 'Browser preview · local timeline (not saved natively)'}
          </span>
        </div>
        <div className="nx-editor-tools">
          <Button size="sm" variant="tertiary" iconOnly aria-label="Undo (Ctrl+Z)" title="Undo (Ctrl+Z)" disabled={native ? tl.pending : tl.past.length === 0} onClick={() => dispatch({ type: 'timeline/undo' })} icon={<Undo2 size={16} aria-hidden="true" />} />
          <Button size="sm" variant="tertiary" iconOnly aria-label="Redo (Ctrl+Y)" title="Redo (Ctrl+Y)" disabled={native ? tl.pending : tl.future.length === 0} onClick={() => dispatch({ type: 'timeline/redo' })} icon={<Redo2 size={16} aria-hidden="true" />} />
          <span className="nx-topbar-sep" aria-hidden="true" />
          <Button size="sm" variant="secondary" icon={<Scissors size={15} aria-hidden="true" />} aria-label="Split at playhead (S)" title="Split at playhead (S)" onClick={splitAtPlayhead}>Split</Button>
          <Button size="sm" variant="tertiary" iconOnly aria-label="Delete selected clip (Delete)" title="Delete selected clip (Delete)" disabled={!tl.selectedClipId} onClick={deleteSelected} icon={<Trash2 size={15} aria-hidden="true" />} />
          <Button size="sm" variant={tl.snapping ? 'secondary' : 'tertiary'} iconOnly aria-label="Toggle snapping" aria-pressed={tl.snapping} title="Toggle snapping" onClick={() => dispatch({ type: 'timeline/toggleSnap' })} icon={<Magnet size={15} aria-hidden="true" />} />
          <span className="nx-topbar-sep" aria-hidden="true" />
          <Button size="sm" variant="primary" icon={<Download size={15} aria-hidden="true" />} disabled title="Final render arrives in M4 (preview and render milestone)">Export (M4)</Button>
        </div>
      </div>

      <div className="nx-editor-workspace">
        <section className="nx-editor-bin" aria-label="Asset bin">
          <Tabs items={BIN_TABS} value={binTab} onChange={(id) => { setBinTab(id); setQuery(''); }} label="Asset bins" variant="surface" />
          {binTab === 'media' && native && activeProject ? (
            <NativeMediaBin projectId={activeProject.id} fps={fps} />
          ) : (
          <>
          {binTab === 'media' && !native && <p className="nx-field-hint nx-bin-preview-hint">Browser preview · mock media metadata</p>}
          <div className="nx-bin-tools">
            <div className="nx-search">
              <Search size={14} aria-hidden="true" />
              <input type="search" className="nx-input" aria-label="Search assets" placeholder="Search assets" value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
            {binTab === 'media' && (
              <>
                <input ref={fileRef} type="file" multiple accept="video/*,audio/*,image/*" className="nx-visually-hidden" aria-label="Import media files" onChange={(e) => onImportFiles(e.target.files)} />
                <Button size="sm" variant="secondary" icon={<Plus size={14} aria-hidden="true" />} onClick={() => fileRef.current?.click()}>Import</Button>
              </>
            )}
          </div>
          <div className="nx-bin-list nx-scroll">
            {loadingBin && <p className="nx-meta" role="status">Reading media metadata…</p>}
            {binTab === 'media' && filteredAssets.length === 0 && !loadingBin && (
              <EmptyState title="No matching media" description={query ? 'Try a different search term.' : 'Import local video, audio or image files.'} actionLabel={query ? undefined : 'Import media'} onAction={query ? undefined : () => fileRef.current?.click()} />
            )}
            {binTab === 'media' && filteredAssets.map((asset) => (
              <div key={asset.id} className="nx-bin-item">
                <div className="nx-bin-thumb" data-kind={asset.kind} aria-hidden="true">{asset.kind === 'audio' ? <Mic2 size={16} /> : asset.kind === 'image' ? <Type size={16} /> : <Play size={16} />}</div>
                <div className="nx-bin-item-text">
                  <strong title={asset.name}>{asset.name}</strong>
                  <span className="nx-meta nx-tabular">{asset.kind} · {asset.resolution ?? asset.codec ?? '—'} · {asset.sizeMb} MB</span>
                </div>
                <Button size="sm" variant="tertiary" iconOnly aria-label={`Add ${asset.name} to timeline`} title="Add to timeline" onClick={() => dispatch({ type: 'timeline/addAsset', assetId: asset.id })} icon={<Plus size={15} aria-hidden="true" />} />
              </div>
            ))}
            {binTab === 'text' && (
              <div className="nx-bin-section">
                <span className="nx-field-label">Add title card</span>
                <input className="nx-input" aria-label="Title text" value={titleText} onChange={(e) => setTitleText(e.target.value)} placeholder="Enter title text" />
                <Button size="sm" variant="primary" icon={<Type size={14} aria-hidden="true" />} onClick={() => { dispatch({ type: 'timeline/addText', text: titleText || 'New title', startTick: tl.playheadTick }); setTitleText(''); }}>Add title</Button>
              </div>
            )}
            {binTab !== 'media' && binTab !== 'text' && (
              visibleStatic.length === 0
                ? <EmptyState title="No matching items" description="Try a different search term." />
                : visibleStatic.map((item) => (
                  <div key={item} className="nx-bin-item nx-bin-item--simple">
                    <span>{item}</span>
                    <StatusBadge tone="neutral" label="Available" />
                  </div>
                ))
            )}
          </div>
          </>
          )}
        </section>

        <section className="nx-timeline" aria-label="Multitrack timeline">
          <div className="nx-timeline-toolbar">
            <div className="nx-transport">
              <Button size="sm" variant="secondary" iconOnly aria-label={playing ? 'Pause playback' : 'Start playback'} title="Play / Pause (Space)" onClick={() => setPlaying((v) => !v)} icon={playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} />
              <span className="nx-timecode nx-tabular" aria-label="Current timecode">{formatTimecode(tl.playheadTick, fps)}</span>
              <span className="nx-meta nx-tabular">/ {formatTimecode(sequenceDuration, fps)} · {fps} fps</span>
            </div>
            <div className="nx-track-add">
              <label className="nx-visually-hidden" htmlFor="new-track-kind">New track kind</label>
              <select id="new-track-kind" className="nx-select" value={newTrackKind} onChange={(e) => setNewTrackKind(e.target.value as TrackKind)}>
                <option value="video">Video</option>
                <option value="audio">Audio</option>
                <option value="text">Text</option>
                <option value="overlay">Overlay</option>
              </select>
              <Button size="sm" variant="secondary" icon={<Plus size={14} aria-hidden="true" />} onClick={() => dispatch({ type: 'timeline/createTrack', kind: newTrackKind })}>Add track</Button>
            </div>
            <div className="nx-zoom-controls">
              <Button size="sm" variant="tertiary" iconOnly aria-label="Zoom out timeline" title="Zoom out" onClick={() => dispatch({ type: 'timeline/setZoom', zoom: tl.zoom - 4 })} icon={<ZoomOut size={15} aria-hidden="true" />} />
              <span className="nx-meta nx-tabular">{zoomPxPerSec} px/s</span>
              <Button size="sm" variant="tertiary" iconOnly aria-label="Zoom in timeline" title="Zoom in" onClick={() => dispatch({ type: 'timeline/setZoom', zoom: tl.zoom + 4 })} icon={<ZoomIn size={15} aria-hidden="true" />} />
            </div>
          </div>
          <div className="nx-timeline-scroll nx-scroll">
            <div className="nx-timeline-canvas" style={{ width: `${184 + totalWidth}px` }}>
              <div className="nx-ruler-row">
                <div className="nx-track-header nx-ruler-corner">Tracks</div>
                <div
                  className="nx-ruler"
                  role="slider"
                  tabIndex={0}
                  aria-label="Playhead position"
                  aria-valuemin={0}
                  aria-valuemax={sequenceDuration}
                  aria-valuenow={tl.playheadTick}
                  aria-valuetext={formatTimecode(tl.playheadTick, fps)}
                  onClick={onRulerClick}
                  onKeyDown={onRulerKeyDown}
                  style={{ width: `${totalWidth}px` }}
                >
                  {Array.from({ length: rulerSeconds + 1 }, (_, s) => (
                    <span key={s} className={`nx-ruler-tick${s % 5 === 0 ? ' is-major' : ''}`} style={{ left: `${s * zoomPxPerSec}px` }}>
                      {s % 5 === 0 && <em className="nx-tabular">{formatTimecode(ticksFromSeconds(s, fps), fps).slice(3, 8)}</em>}
                    </span>
                  ))}
                  <span className="nx-playhead-handle" style={{ left: `${(tl.playheadTick / fps) * zoomPxPerSec}px` }} aria-hidden="true" />
                </div>
              </div>
              {tl.tracks.map((track) => {
                const trackClips = tl.clips.filter((c) => c.trackId === track.id);
                return (
                  <div key={track.id} className="nx-track-row" style={{ height: `${track.height}px` }}>
                    <div className="nx-track-header">
                      <span className="nx-track-name" title={track.name}>{track.name}</span>
                      <div className="nx-track-flags">
                        <Button size="sm" variant="tertiary" iconOnly aria-label={`${track.muted ? 'Unmute' : 'Mute'} ${track.name}`} aria-pressed={track.muted} title={track.muted ? 'Unmute' : 'Mute'} onClick={() => dispatch({ type: 'timeline/toggleMute', trackId: track.id })} icon={track.muted ? <VolumeX size={13} aria-hidden="true" /> : <Volume2 size={13} aria-hidden="true" />} />
                        <Button size="sm" variant="tertiary" iconOnly aria-label={`Lock ${track.name}`} disabled title="Track lock (native core pending)" icon={<Lock size={12} aria-hidden="true" />} />
                      </div>
                    </div>
                    <div className="nx-track-lane" style={{ width: `${totalWidth}px` }} data-kind={track.kind as TrackKind}>
                      {trackClips.map((clip) => (
                        <ClipBlock key={clip.id} clip={clip} zoom={zoomPxPerSec} fps={fps} selected={clip.id === tl.selectedClipId} waveformTone={/music|bed/i.test(track.name) ? 'music' : 'narration'} peaks={state.assets.find((a) => a.id === clip.assetId)?.waveformPeaks} onSelect={() => dispatch({ type: 'timeline/selectClip', clipId: clip.id })} />
                      ))}
                    </div>
                  </div>
                );
              })}
              <div className="nx-playhead-line" style={{ left: `${184 + (tl.playheadTick / fps) * zoomPxPerSec}px` }} aria-hidden="true" />
            </div>
          </div>
          {tl.syncError && (
            <div className="nx-bin-error" role="alert"><span>{tl.syncError}</span></div>
          )}
          {tl.clips.length === 0 && (
            <div className="nx-timeline-empty"><EmptyState title="Timeline is empty" description="Add media from the asset bin or create a title card to begin." actionLabel="Add title" onAction={() => dispatch({ type: 'timeline/addText', text: 'New title', startTick: 0 })} /></div>
          )}
        </section>

        <aside className="nx-editor-preview-col">
          <section className="nx-preview" aria-label="Preview monitor">
            <div className="nx-preview-header">
              <strong>Preview</strong>
              <label className="nx-visually-hidden" htmlFor="preview-aspect">Aspect ratio</label>
              <select id="preview-aspect" className="nx-select nx-aspect-select" value={aspect} onChange={(e) => setAspect(e.target.value)}>
                <option value="16:9">16:9</option>
                <option value="9:16">9:16</option>
                <option value="1:1">1:1</option>
              </select>
            </div>
            <div className="nx-preview-stage">
              <div className={`nx-preview-frame nx-preview-frame--${aspect.replace(':', '-')}`}>
                <span className="nx-preview-label">Preview placeholder · decoded preview arrives in M4</span>
                <strong>{selectedClip?.name ?? 'No clip selected'}</strong>
                <span className="nx-meta nx-tabular">{formatTimecode(tl.playheadTick, fps)}</span>
              </div>
            </div>
            <div className="nx-preview-controls">
              <Button size="sm" variant="secondary" iconOnly aria-label={playing ? 'Pause' : 'Play'} onClick={() => setPlaying((v) => !v)} icon={playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />} />
              <span className="nx-timecode nx-tabular">{formatTimecode(tl.playheadTick, fps)}</span>
              <span className="nx-meta">Playhead only · no decoded video in M3</span>
            </div>
          </section>

          <InspectorPanel title="Clip inspector">
            {selectedClip ? (
              <div className="nx-inspector-fields">
                <div className="nx-inspector-name">{selectedClip.name}</div>
                <div className="nx-meta">Track {tl.tracks.find((t) => t.id === selectedClip.trackId)?.name} · {selectedClip.kind}</div>
                <dl className="nx-props">
                  <div><dt>Start</dt><dd className="nx-tabular">{formatTimecode(selectedClip.startTick, fps)}</dd></div>
                  <div><dt>Duration</dt><dd className="nx-tabular">{formatTimecode(selectedClip.durationTicks, fps)}</dd></div>
                  <div><dt>Source in</dt><dd className="nx-tabular">{formatTimecode(selectedClip.sourceInTick, fps)}</dd></div>
                </dl>
                <div className="nx-inspector-actions">
                  <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'timeline/trim', clipId: selectedClip.id, deltaStart: fps, deltaEnd: 0 })}>Trim -1s</Button>
                  <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'timeline/move', clipId: selectedClip.id, deltaTicks: fps })}>Move +1s</Button>
                  <Button size="sm" variant="danger" onClick={() => dispatch({ type: 'timeline/delete', clipId: selectedClip.id })}>Delete clip</Button>
                </div>
                {selectedClip.kind !== 'text' && (
                  <div className="nx-inspector-edit">
                    <label className="nx-field-label" htmlFor="clip-volume">Volume (0–4)</label>
                    <div className="nx-inspector-row">
                      <input id="clip-volume" className="nx-input" type="number" min="0" max="4" step="0.1" value={volumeInput} onChange={(e) => setVolumeInput(e.target.value)} />
                      <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'timeline/setVolume', clipId: selectedClip.id, volume: Number(volumeInput) })}>Set volume</Button>
                    </div>
                    <label className="nx-field-label" htmlFor="clip-opacity">Opacity (0–1)</label>
                    <div className="nx-inspector-row">
                      <input id="clip-opacity" className="nx-input" type="number" min="0" max="1" step="0.1" value={opacityInput} onChange={(e) => setOpacityInput(e.target.value)} />
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => dispatch({
                          type: 'timeline/setTransform',
                          clipId: selectedClip.id,
                          transform: {
                            x: selectedClip.transform?.x ?? 0,
                            y: selectedClip.transform?.y ?? 0,
                            scale: selectedClip.transform?.scale ?? 1,
                            opacity: Number(opacityInput),
                            rotation: selectedClip.transform?.rotation ?? 0,
                          },
                        })}
                      >
                        Set opacity
                      </Button>
                    </div>
                    <label className="nx-field-label" htmlFor="clip-effect">Effect</label>
                    <div className="nx-inspector-row">
                      <select id="clip-effect" className="nx-select" value={effectType} onChange={(e) => setEffectType(e.target.value as EffectType)}>
                        <option value="brightness">Brightness</option>
                        <option value="contrast">Contrast</option>
                        <option value="saturation">Saturation</option>
                        <option value="blur">Blur</option>
                        <option value="grayscale">Grayscale</option>
                        <option value="sharpen">Sharpen</option>
                        <option value="vignette">Vignette</option>
                      </select>
                      <Button size="sm" variant="secondary" onClick={() => dispatch({ type: 'timeline/addEffect', clipId: selectedClip.id, effectType })}>Add effect</Button>
                    </div>
                    {adjacentNext && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => dispatch({
                          type: 'timeline/addTransition',
                          leftClipId: selectedClip.id,
                          rightClipId: adjacentNext.id,
                          transitionType: 'cross_dissolve',
                          durationTicks: fps,
                        })}
                      >
                        Add cross dissolve to next clip
                      </Button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <EmptyState title="No clip selected" description="Select a clip on the timeline to inspect and adjust it." />
            )}
          </InspectorPanel>
        </aside>
      </div>
    </div>
  );
}

function ClipBlock({ clip, zoom, fps, selected, waveformTone, peaks, onSelect }: { clip: Clip; zoom: number; fps: number; selected: boolean; waveformTone: 'narration' | 'music'; peaks?: number[] | null; onSelect: () => void }) {
  return (
    <button
      type="button"
      className={`nx-clip nx-clip--${clip.kind}${selected ? ' is-selected' : ''}`}
      style={{ left: `${(clip.startTick / fps) * zoom}px`, width: `${Math.max(24, (clip.durationTicks / fps) * zoom)}px` }}
      aria-label={`Select clip ${clip.name}`}
      aria-pressed={selected}
      title={`${clip.name} · ${formatTimecode(clip.startTick, fps)} – ${formatTimecode(clip.startTick + clip.durationTicks, fps)}`}
      onClick={onSelect}
    >
      <span className="nx-clip-title">{clip.label ?? clip.name}</span>
      {clip.kind === 'audio' && (
        <span className="nx-waveform" data-waveform={waveformTone} aria-hidden="true">
          {peaks && peaks.length > 0
            ? peaks.filter((_, i) => i % Math.max(1, Math.floor(peaks.length / 18)) === 0).slice(0, 18).map((p, i) => <i key={i} style={{ height: `${Math.max(10, Math.round(p * 100))}%` }} />)
            : Array.from({ length: 18 }, (_, i) => <i key={i} style={{ height: `${25 + ((i * 37) % 65)}%` }} />)}
        </span>
      )}
    </button>
  );
}
