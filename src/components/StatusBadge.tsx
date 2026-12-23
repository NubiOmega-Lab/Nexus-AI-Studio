import { AlertTriangle, CheckCircle2, Circle, Info, ShieldAlert, XCircle } from 'lucide-react';

export type BadgeTone = 'neutral' | 'info' | 'teal' | 'success' | 'warning' | 'danger';

const icons = {
  neutral: Circle,
  info: Info,
  teal: CheckCircle2,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
};

export function StatusBadge({ tone = 'neutral', label, icon }: { tone?: BadgeTone; label: string; icon?: React.ReactNode }) {
  const Icon = icons[tone];
  return (
    <span className={`nx-badge nx-badge--${tone}`} data-tone={tone}>
      {icon ?? <Icon size={12} aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}

export function SecurityBadge({ state }: { state: 'blocked' | 'pending' | 'approved' }) {
  const tone: BadgeTone = state === 'approved' ? 'success' : state === 'pending' ? 'warning' : 'danger';
  const label = state === 'approved' ? 'Audited & approved' : state === 'pending' ? 'Pending review — cannot execute' : 'Blocked — cannot execute';
  return <StatusBadge tone={tone} label={label} icon={state === 'approved' ? undefined : <ShieldAlert size={12} aria-hidden="true" />} />;
}
