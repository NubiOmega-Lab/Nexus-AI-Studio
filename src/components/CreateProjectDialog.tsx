import { useEffect, useState } from 'react';
import { Button } from './Button';

export function CreateProjectDialog({ open, onCreate, onCancel }: {
  open: boolean;
  onCreate: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');

  useEffect(() => {
    if (open) setName('');
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;
  return (
    <div className="nx-dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <div className="nx-dialog" role="dialog" aria-modal="true" aria-label="Create project">
        <h2 className="nx-dialog-title">Create project</h2>
        <div className="nx-field">
          <label className="nx-field-label" htmlFor="new-project-name">Project name</label>
          <input id="new-project-name" className="nx-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Spring Campaign" autoFocus onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) onCreate(name); }} />
          <span className="nx-field-hint">Stored locally in your workspace. No media is uploaded.</span>
        </div>
        <div className="nx-dialog-actions">
          <Button variant="secondary" onClick={onCancel}>Cancel</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={() => onCreate(name)}>Create project</Button>
        </div>
      </div>
    </div>
  );
}
