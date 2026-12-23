export function SectionHeader({ title, subtitle, action, level = 2 }: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  level?: 2 | 3;
}) {
  const Heading = level === 2 ? 'h2' : 'h3';
  return (
    <div className="nx-section-header">
      <div className="nx-section-header-text">
        <Heading className={level === 2 ? 'nx-section-title' : 'nx-subsection-title'}>{title}</Heading>
        {subtitle && <p className="nx-section-subtitle">{subtitle}</p>}
      </div>
      {action && <div className="nx-section-action">{action}</div>}
    </div>
  );
}
