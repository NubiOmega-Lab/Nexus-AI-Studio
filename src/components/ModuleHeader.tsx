export function ModuleHeader({ title, subtitle, actions, badge }: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  badge?: React.ReactNode;
}) {
  return (
    <div className="nx-module-header">
      <div className="nx-module-header-text">
        <div className="nx-module-title-row">
          <h1>{title}</h1>
          {badge}
        </div>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="nx-module-actions">{actions}</div>}
    </div>
  );
}
