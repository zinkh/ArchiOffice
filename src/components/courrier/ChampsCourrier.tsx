import { useId, type ReactNode } from 'react';

export function CarteCourrier({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border p-5 space-y-4" style={{ background: 'var(--tblr-surface)', borderColor: 'var(--tblr-border)', color: 'var(--tblr-text)' }}>
      <h2 className="text-base font-bold">{titre}</h2>
      {children}
    </section>
  );
}

const Libelle = ({ id, children }: { id: string; children: ReactNode }) => (
  <label htmlFor={id} className="block text-xs font-medium mb-1" style={{ color: 'var(--tblr-muted)' }}>{children}</label>
);

export function ChampTexte({ label, value, onChange, type = 'text', required, autoFocus, lignes, inputMode }: {
  label: string; value: string; onChange: (v: string) => void; type?: 'text' | 'date'; required?: boolean; autoFocus?: boolean; lignes?: number; inputMode?: 'decimal';
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <Libelle id={id}>{label}{required ? ' *' : ''}</Libelle>
      {lignes
        ? <textarea id={id} rows={lignes} value={value} onChange={e => onChange(e.target.value)} className="tblr-input w-full" />
        : <input id={id} type={type} inputMode={inputMode} value={value} required={required} autoFocus={autoFocus} onChange={e => onChange(e.target.value)}
            className="tblr-input w-full min-w-0" style={type === 'date' ? { colorScheme: 'light dark' } : undefined} />}
    </div>
  );
}

export function ChampChoix({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  const id = useId();
  return (
    <div className="min-w-0">
      <Libelle id={id}>{label}</Libelle>
      <select id={id} value={value} onChange={e => onChange(e.target.value)} className="tblr-input w-full">
        {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}
