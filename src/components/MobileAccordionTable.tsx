import { useState } from 'react';
import { IconPlus, IconMinus } from '@tabler/icons-react';

export interface AccordionColumn {
  label: string;
  render: (row: any) => React.ReactNode;
  primary?: boolean;
}

interface Props {
  columns: AccordionColumn[];
  data: any[];
  keyField: string;
  emptyText?: string;
  actions?: (row: any) => React.ReactNode;
  actionsWhenCollapsed?: boolean;
}

export function MobileAccordionTable({ columns, data, keyField, emptyText = 'Aucune donnée', actions, actionsWhenCollapsed = true }: Props) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const primaryCol = columns.find(c => c.primary) ?? columns[0];
  const restCols = columns.filter(c => !c.primary);

  const toggle = (key: string) =>
    setExpanded(prev => {
      const next = new Set(prev);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });

  if (data.length === 0) {
    return (
      <div className="py-10 text-center text-sm" style={{ color: 'var(--tblr-muted)' }}>
        {emptyText}
      </div>
    );
  }

  return (
    <div>
      {data.map(row => {
        const key = String(row[keyField]);
        const isOpen = expanded.has(key);
        return (
          <div key={key} style={{ borderBottom: '1px solid var(--tblr-border)' }}>
            {/* Row header — always visible */}
            <div className="flex items-center" style={{ background: isOpen ? 'var(--tblr-surface-2)' : undefined }}>
              <button
                type="button"
                aria-expanded={isOpen}
                className="flex-1 min-w-0 flex items-center gap-3 px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
                onClick={() => toggle(key)}
              >
                <span aria-hidden="true"
                  className="w-5 h-5 rounded flex items-center justify-center shrink-0"
                  style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}
                >
                  {isOpen ? <IconMinus size={11} /> : <IconPlus size={11} />}
                </span>
                <span className="flex-1 min-w-0 text-sm font-medium [overflow-wrap:anywhere]" style={{ color: 'var(--tblr-text)' }}>
                  {primaryCol.render(row)}
                </span>
              </button>
              {actions && actionsWhenCollapsed && !isOpen && (
                <div className="shrink-0 pr-4">
                  {actions(row)}
                </div>
              )}
            </div>

            {/* Expanded detail */}
            {isOpen && (
              <div className="px-4 pb-3" style={{ background: 'var(--tblr-surface-2)' }}>
                {restCols.map((col, i) => (
                  <div
                    key={i}
                    className="flex items-start justify-between gap-4 py-2"
                    style={{ borderBottom: i < restCols.length - 1 ? '1px solid var(--tblr-border)' : undefined }}
                  >
                    <span className="text-[0.6875rem] font-semibold uppercase tracking-wide shrink-0" style={{ color: 'var(--tblr-muted)' }}>
                      {col.label}
                    </span>
                    <span className="text-xs text-right" style={{ color: 'var(--tblr-text)' }}>
                      {col.render(row)}
                    </span>
                  </div>
                ))}
                {actions && (
                  <div className="flex justify-end gap-2 pt-3">
                    {actions(row)}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
