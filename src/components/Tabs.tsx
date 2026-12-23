import { useRef, type KeyboardEvent } from 'react';

export interface TabItem { id: string; label: string; icon?: React.ReactNode; badge?: string }

export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  label: string;
  variant?: 'underline' | 'surface';
}

export function Tabs({ items, value, onChange, label, variant = 'underline' }: TabsProps) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  function onKeyDown(event: KeyboardEvent<HTMLElement>, index: number) {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % items.length;
    if (event.key === 'ArrowLeft') next = (index - 1 + items.length) % items.length;
    if (event.key === 'Home') next = 0;
    if (event.key === 'End') next = items.length - 1;
    onChange(items[next]!.id);
    refs.current[next]?.focus();
  }

  return (
    <div className={`nx-tabs nx-tabs--${variant}`} role="tablist" aria-label={label}>
      {items.map((item, index) => (
        <button
          key={item.id}
          ref={(el) => { refs.current[index] = el; }}
          type="button"
          role="tab"
          id={`tab-${label.replace(/\s+/g, '-')}-${item.id}`}
          aria-selected={item.id === value}
          tabIndex={item.id === value ? 0 : -1}
          className="nx-tab"
          onClick={() => onChange(item.id)}
          onKeyDown={(event) => onKeyDown(event, index)}
        >
          {item.icon}
          <span>{item.label}</span>
          {item.badge && <span className="nx-tab-badge nx-tabular">{item.badge}</span>}
        </button>
      ))}
    </div>
  );
}
