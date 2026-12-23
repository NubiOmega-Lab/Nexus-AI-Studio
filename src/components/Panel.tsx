export function Panel({ title, children, className = '', as: Tag = 'section' }: {
  title?: string;
  children: React.ReactNode;
  className?: string;
  as?: 'section' | 'div';
}) {
  return (
    <Tag className={`nx-panel ${className}`.trim()} aria-label={title} role={title ? 'region' : undefined}>
      {children}
    </Tag>
  );
}
