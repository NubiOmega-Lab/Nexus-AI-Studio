import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Link2, Play, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { Button } from '../components/Button';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { StatusBadge } from '../components/StatusBadge';
import { mediaService, mapNativeAsset, type NativeAsset, type NativeMediaJob } from '../services/mediaService';
import { useStore } from '../state/store';
import type { Asset } from '../types/domain';

const MEDIA_EXTENSIONS = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'wav', 'mp3', 'm4a', 'flac', 'png', 'jpg', 'jpeg'];
const ACTIVE_STATES = new Set(['queued', 'probing', 'thumbnail', 'proxy', 'waveform', 'validating']);

export function NativeMediaBin({ projectId, fps }: { projectId: string; fps: number }) {
  const { dispatch } = useStore();
  const [assets, setAssets] = useState<NativeAsset[]>([]);
  const [jobs, setJobs] = useState<NativeMediaJob[]>([]);
  const [mode, setMode] = useState<'copy' | 'reference'>('copy');
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState('all');
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [waveforms, setWaveforms] = useState<Record<string, number[]>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [relinkTarget, setRelinkTarget] = useState<NativeAsset | null>(null);
  const [removeTarget, setRemoveTarget] = useState<NativeAsset | null>(null);

  const refresh = useCallback(async () => {
    if (!projectId) return;
    try {
      const [nativeAssets, nativeJobs] = await Promise.all([
        mediaService.listAssets(projectId),
        mediaService.listJobs(projectId),
      ]);
      setAssets(nativeAssets);
      setJobs(nativeJobs);
      const uiAssets: Asset[] = nativeAssets.map((a) => ({
        ...mapNativeAsset(a, fps),
        thumbnailData: thumbnails[a.id] ?? null,
        waveformPeaks: waveforms[a.id] ?? null,
      }));
      dispatch({ type: 'native/assets', assets: uiAssets });

      // Load thumbnail/waveform caches once per completed asset.
      for (const asset of nativeAssets) {
        if (asset.processing_status !== 'completed') continue;
        if (asset.thumbnail_path && !thumbnails[asset.id]) {
          mediaService.thumbnail(asset.id).then((data) => {
            if (data) setThumbnails((prev) => ({ ...prev, [asset.id]: data }));
          }).catch(() => {});
        }
        if (asset.waveform_path && !waveforms[asset.id]) {
          mediaService.waveform(asset.id).then((peaks) => {
            if (peaks) setWaveforms((prev) => ({ ...prev, [asset.id]: peaks }));
          }).catch(() => {});
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot load native media library');
    }
  }, [projectId, fps, dispatch, thumbnails, waveforms]);

  useEffect(() => { void refresh(); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const activeJobs = jobs.filter((j) => ACTIVE_STATES.has(j.state));
  useEffect(() => {
    if (activeJobs.length === 0) return;
    const timer = window.setInterval(() => { void refresh(); }, 900);
    return () => window.clearInterval(timer);
  }, [activeJobs.length, refresh]);

  async function onImport() {
    setBusy(true);
    setError(null);
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({ multiple: true, title: 'Import media', filters: [{ name: 'Supported media', extensions: MEDIA_EXTENSIONS }] });
      const paths = typeof selected === 'string' ? [selected] : selected ?? [];
      if (paths.length > 0) {
        await mediaService.importAssets(projectId, paths, mode);
        await refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setBusy(false);
    }
  }

  async function onRelink() {
    if (!relinkTarget) return;
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({ multiple: false, title: `Relink ${relinkTarget.original_filename}`, filters: [{ name: 'Supported media', extensions: MEDIA_EXTENSIONS }] });
      if (typeof selected === 'string') {
        await mediaService.relinkAsset(relinkTarget.id, selected);
        setRelinkTarget(null);
        await refresh();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Relink failed');
    }
  }

  const visible = useMemo(() => assets.filter((a) =>
    (kindFilter === 'all' || a.media_type === kindFilter) &&
    (a.original_filename.toLowerCase().includes(query.toLowerCase()) || a.relative_path.toLowerCase().includes(query.toLowerCase())),
  ), [assets, kindFilter, query]);

  return (
    <div className="nx-native-bin nx-scroll">
      <div className="nx-bin-native-controls">
        <label className="nx-field-label" htmlFor="import-mode">Import mode</label>
        <select id="import-mode" className="nx-select nx-bin-mode" value={mode} onChange={(e) => setMode(e.target.value as 'copy' | 'reference')}>
          <option value="copy">Copy to Project</option>
          <option value="reference">Reference Original</option>
        </select>
        <Button size="sm" variant="secondary" icon={<Plus size={14} aria-hidden="true" />} disabled={busy || !projectId} onClick={onImport}>{busy ? 'Importing…' : 'Import'}</Button>
      </div>
      <p className="nx-field-hint">Native FFprobe + FFmpeg pipeline. Source files are never modified.</p>
      <div className="nx-bin-tools">
        <div className="nx-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" className="nx-input" aria-label="Search assets" placeholder="Search assets" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <select className="nx-select nx-bin-kind" aria-label="Filter by media type" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
          <option value="all">All</option>
          <option value="video">Video</option>
          <option value="audio">Audio</option>
          <option value="image">Image</option>
        </select>
      </div>

      {error && <div className="nx-bin-error" role="alert"><AlertTriangle size={14} aria-hidden="true" /><span>{error}</span><Button size="sm" variant="tertiary" iconOnly aria-label="Dismiss error" onClick={() => setError(null)} icon={<X size={14} aria-hidden="true" />} /></div>}

      {activeJobs.length > 0 && (
        <div className="nx-bin-jobs" aria-label="Media processing jobs">
          {activeJobs.slice(0, 4).map((job) => (
            <div key={job.id} className="nx-bin-job">
              <div className="nx-bin-job-head">
                <span className="nx-meta nx-tabular">{job.stage} · {Math.round(job.progress * 100)}%</span>
                <Button size="sm" variant="tertiary" iconOnly aria-label={`Cancel job ${job.id}`} onClick={() => mediaService.cancelJob(job.id).then(refresh).catch(() => {})} icon={<X size={13} aria-hidden="true" />} />
              </div>
              <div className="nx-progress-track" role="progressbar" aria-label={`${job.stage} progress`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)}>
                <span style={{ width: `${Math.round(job.progress * 100)}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="nx-bin-list nx-scroll">
        {visible.length === 0 ? (
          <EmptyState title="No media imported" description="Import local video, audio or images to probe and prepare proxies." actionLabel="Import media" onAction={onImport} />
        ) : visible.map((asset) => {
          const job = jobs.find((j) => j.asset_id === asset.id && ACTIVE_STATES.has(j.state));
          const thumb = thumbnails[asset.id];
          const peaks = waveforms[asset.id];
          return (
            <div key={asset.id} className="nx-bin-item nx-bin-item--native">
              <div className="nx-bin-thumb" data-kind={asset.media_type} aria-hidden="true">
                {thumb ? <img src={`data:image/jpeg;base64,${thumb}`} alt="" /> : asset.media_type === 'audio' ? <AlertTriangle size={14} /> : <Play size={14} />}
              </div>
              <div className="nx-bin-item-text">
                <strong title={asset.original_path}>{asset.original_filename}</strong>
                {peaks && peaks.length > 0 && (
                  <span className="nx-bin-peaks" aria-hidden="true">
                    {peaks.slice(0, 32).map((p, i) => <i key={i} style={{ height: `${Math.max(10, Math.round(p * 100))}%` }} />)}
                  </span>
                )}
                <span className="nx-meta nx-tabular">{asset.media_type} · {asset.width && asset.height ? `${asset.width}×${asset.height}` : asset.container_format ?? '—'} · {asset.file_size ? `${(asset.file_size / 1048576).toFixed(1)} MB` : '—'}</span>
                <div className="nx-bin-badges">
                  <StatusBadge tone={asset.missing ? 'danger' : asset.processing_status === 'completed' ? 'success' : asset.processing_status === 'failed' ? 'danger' : 'info'}
                    label={asset.missing ? 'Missing original' : asset.processing_status === 'failed' ? `Failed · ${asset.error_code ?? 'error'}` : job ? `${job.stage} ${Math.round(job.progress * 100)}%` : asset.processing_status} />
                  <StatusBadge tone="neutral" label={asset.import_mode === 'copy' ? 'Copy' : 'Reference'} />
                </div>
              </div>
              <div className="nx-bin-item-actions">
                {asset.missing && <Button size="sm" variant="secondary" iconOnly aria-label={`Relink ${asset.original_filename}`} title="Relink missing original" onClick={() => setRelinkTarget(asset)} icon={<Link2 size={14} aria-hidden="true" />} />}
                {asset.processing_status === 'failed' && <Button size="sm" variant="secondary" iconOnly aria-label={`Retry ${asset.original_filename}`} title="Retry processing" onClick={() => job && mediaService.retryJob(job.id).then(refresh).catch(() => {})} icon={<RefreshCw size={14} aria-hidden="true" />} />}
                <Button size="sm" variant="tertiary" iconOnly aria-label={`Remove ${asset.original_filename}`} title="Remove from project" onClick={() => setRemoveTarget(asset)} icon={<Trash2 size={14} aria-hidden="true" />} />
                <Button size="sm" variant="tertiary" iconOnly aria-label={`Add ${asset.original_filename} to timeline`} title="Add to timeline" disabled={asset.processing_status !== 'completed' || asset.missing} onClick={() => dispatch({ type: 'timeline/addAsset', assetId: asset.id })} icon={<Plus size={15} aria-hidden="true" />} />
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Remove asset"
        message={removeTarget ? `Remove '${removeTarget.original_filename}' from this project? Managed copies and generated caches will be deleted; referenced originals are untouched.` : ''}
        confirmLabel="Remove asset"
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => { if (removeTarget) mediaService.removeAsset(removeTarget.id).then(refresh).catch((e) => setError(String(e))); setRemoveTarget(null); }}
      />
      {relinkTarget && (
        <div className="nx-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setRelinkTarget(null); }}>
          <div className="nx-dialog" role="dialog" aria-modal="true" aria-label={`Relink ${relinkTarget.original_filename}`}>
            <h2 className="nx-dialog-title">Relink missing media</h2>
            <p className="nx-dialog-message">Choose a replacement file for &apos;{relinkTarget.original_filename}&apos;. The new file will be probed and checksummed.</p>
            <div className="nx-dialog-actions">
              <Button variant="secondary" onClick={() => setRelinkTarget(null)}>Cancel</Button>
              <Button variant="primary" onClick={onRelink}>Choose file</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
