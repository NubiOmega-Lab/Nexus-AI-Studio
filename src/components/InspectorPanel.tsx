export function InspectorPanel({ title, children, className = '' }: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <aside className={`nx-inspector ${className}`.trim()} aria-label={title}>
      <div className="nx-inspector-header">{title}</div>
      <div className="nx-inspector-body nx-scroll">{children}</div>
    </aside>
  );
}
