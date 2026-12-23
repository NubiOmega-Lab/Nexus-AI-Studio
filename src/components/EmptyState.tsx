import { Inbox } from 'lucide-react';

export interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
}

export function EmptyState({ title, description, actionLabel, onAction, icon }: EmptyStateProps) {
  return (
    <div className="nx-empty" role="status">
      <span className="nx-empty-icon" aria-hidden="true">{icon ?? <Inbox size={24} />}</span>
      <h3 className="nx-empty-title">{title}</h3>
      <p className="nx-empty-desc">{description}</p>
      {actionLabel && onAction && (
        <button type="button" className="nx-btn nx-btn--primary nx-btn--md" onClick={onAction}>{actionLabel}</button>
      )}
    </div>
  );
}
