import { useState } from 'react';
import { Copy, Grid2x2, List, Pencil, Play, Search, X } from 'lucide-react';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ModuleHeader } from '../components/ModuleHeader';
import { Panel } from '../components/Panel';
import { SectionHeader } from '../components/SectionHeader';
import { StatusBadge } from '../components/StatusBadge';
import { useStore } from '../state/store';

export function TemplateStudio() {
  const { state, dispatch } = useStore();
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [preview, setPreview] = useState(false);
  const [editing, setEditing] = useState(false);
  const [headline, setHeadline] = useState('');
  const [cta, setCta] = useState('');

  const categories = ['All', ...Array.from(new Set(state.templates.map((t) => t.category)))];
  const filtered = state.templates.filter((t) =>
    (category === 'All' || t.category === category) &&
    (t.name.toLowerCase().includes(query.toLowerCase()) || t.category.toLowerCase().includes(query.toLowerCase())),
  );
  const selected = state.templates.find((t) => t.id === state.selectedTemplateId) ?? state.templates[0];

  return (
    <div className="nx-module">
      <ModuleHeader
        title="Template Studio"
        subtitle="Versioned scene and track structures with replaceable slots"
        actions={<StatusBadge tone="info" label={`${state.templates.length} templates`} />}
      />
      <div className="nx-template-toolbar">
        <label className="nx-field-label" htmlFor="template-category">Category</label>
        <select id="template-category" className="nx-select nx-filter-select" value={category} onChange={(e) => setCategory(e.target.value)}>
          {categories.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <div className="nx-search nx-template-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" className="nx-input" aria-label="Search templates" placeholder="Search templates" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="nx-view-toggle" role="group" aria-label="Catalog view">
          <Button size="sm" variant={view === 'grid' ? 'secondary' : 'tertiary'} iconOnly aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')} icon={<Grid2x2 size={15} aria-hidden="true" />} />
          <Button size="sm" variant={view === 'list' ? 'secondary' : 'tertiary'} iconOnly aria-label="List view" aria-pressed={view === 'list'} onClick={() => setView('list')} icon={<List size={15} aria-hidden="true" />} />
        </div>
      </div>

      <div className="nx-template-layout">
        <Panel title="Template catalog">
          <SectionHeader title="Template catalog" subtitle="Structured templates, not presets only" />
          {filtered.length === 0 ? (
            <EmptyState title="No templates match" description="Clear the filter or search for another category." actionLabel="Clear filters" onAction={() => { setCategory('All'); setQuery(''); }} />
          ) : (
            <div className={`nx-template-catalog nx-template-catalog--${view}`}>
              {filtered.map((t) => (
                <div key={t.id} className={`nx-template-card${selected?.id === t.id ? ' is-selected' : ''}`}>
                  <div className="nx-template-preview" data-aspect={t.aspectRatio} aria-hidden="true">
                    <span>{t.aspectRatio}</span>
                    <small>{t.scenes.length} scenes</small>
                  </div>
                  <div className="nx-template-card-body">
                    <div className="nx-template-card-head">
                      <strong>{t.name}</strong>
                      <StatusBadge tone={t.source === 'bundled' ? 'teal' : 'warning'} label={t.source === 'bundled' ? 'Bundled' : 'Third-party'} />
                    </div>
                    <div className="nx-meta nx-tabular">{t.category} · {t.durationSec}s · {t.aspectRatio} · {t.slotCount} editable slots</div>
                    <Button size="sm" variant="secondary" aria-label={`View details ${t.name}`} onClick={() => dispatch({ type: 'templates/select', templateId: t.id })}>View details</Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Template details">
          {selected ? (
            <div className="nx-template-detail">
              <SectionHeader title={selected.name} subtitle={`v${selected.version} · ${selected.category} · ${selected.license}`} />
              <p className="nx-detail-desc">{selected.description}</p>
              {selected.source === 'third-party' && <StatusBadge tone="warning" label="Third-party license restrictions apply" />}
              <div className="nx-detail-metrics nx-tabular">
                <span>{selected.durationSec}s</span>
                <span>{selected.aspectRatio}</span>
                <span>{selected.slotCount} slots</span>
                <span>{selected.scenes.length} scenes</span>
              </div>
              <h3 className="nx-subsection-title">Scene / track structure</h3>
              <ol className="nx-scene-list">
                {selected.scenes.map((scene, i) => <li key={scene}><span className="nx-tabular">{String(i + 1).padStart(2, '0')}</span> {scene}</li>)}
              </ol>
              <h3 className="nx-subsection-title">Required assets / slots</h3>
              <div className="nx-chip-list">
                {selected.requiredSlots.map((slot) => <span key={slot} className="nx-chip nx-tabular">{slot}</span>)}
              </div>
              <h3 className="nx-subsection-title">Output presets</h3>
              <div className="nx-chip-list">
                {selected.outputPresets.map((preset) => <span key={preset} className="nx-chip">{preset}</span>)}
              </div>
              <div className="nx-detail-actions">
                <Button variant="secondary" icon={<Play size={15} aria-hidden="true" />} onClick={() => setPreview(true)}>Preview template</Button>
                <Button variant="primary" onClick={() => dispatch({ type: 'templates/use', templateId: selected.id })}>Use Template</Button>
                <Button variant="secondary" icon={<Copy size={15} aria-hidden="true" />} onClick={() => dispatch({ type: 'templates/duplicate', templateId: selected.id })}>Duplicate</Button>
                <Button variant="secondary" icon={<Pencil size={15} aria-hidden="true" />} onClick={() => { setHeadline(''); setCta(''); setEditing(true); }}>Edit</Button>
              </div>
            </div>
          ) : (
            <EmptyState title="No template selected" description="Select a template from the catalog." />
          )}
        </Panel>
      </div>

      {preview && selected && (
        <div className="nx-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setPreview(false); }}>
          <div className="nx-dialog nx-preview-dialog" role="dialog" aria-modal="true" aria-label={`Template preview: ${selected.name}`}>
            <div className="nx-dialog-head">
              <h2 className="nx-dialog-title">Template preview — {selected.name}</h2>
              <Button size="sm" variant="tertiary" iconOnly aria-label="Dismiss preview" onClick={() => setPreview(false)} icon={<X size={16} aria-hidden="true" />} />
            </div>
            <p className="nx-dialog-message">{selected.durationSec}s · {selected.aspectRatio} · {selected.version}</p>
            <div className="nx-preview-scenes">
              {selected.scenes.map((scene, i) => (
                <div key={scene} className="nx-preview-scene">
                  <span className="nx-tabular">{String(i + 1).padStart(2, '0')}</span>
                  <strong>{scene}</strong>
                </div>
              ))}
            </div>
            <div className="nx-dialog-actions">
              <Button variant="secondary" onClick={() => setPreview(false)}>Close preview</Button>
              <Button variant="primary" onClick={() => { setPreview(false); dispatch({ type: 'templates/use', templateId: selected.id }); }}>Use Template</Button>
            </div>
          </div>
        </div>
      )}

      {editing && selected && (
        <div className="nx-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setEditing(false); }}>
          <div className="nx-dialog" role="dialog" aria-modal="true" aria-label={`Edit template slots: ${selected.name}`}>
            <h2 className="nx-dialog-title">Edit slot bindings — {selected.name}</h2>
            <div className="nx-dialog-fields">
              <div className="nx-field">
                <label className="nx-field-label" htmlFor="slot-headline">Headline slot</label>
                <input id="slot-headline" className="nx-input" value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder="Default headline" />
              </div>
              <div className="nx-field">
                <label className="nx-field-label" htmlFor="slot-cta">CTA slot</label>
                <input id="slot-cta" className="nx-input" value={cta} onChange={(e) => setCta(e.target.value)} placeholder="Shop now" />
              </div>
            </div>
            <div className="nx-dialog-actions">
              <Button variant="secondary" onClick={() => setEditing(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => { dispatch({ type: 'templates/saveEdit', templateId: selected.id, headline: headline || '(default)', cta: cta || '(default)' }); setEditing(false); }}>Save bindings</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
