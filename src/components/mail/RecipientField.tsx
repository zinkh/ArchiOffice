// Champ de destinataires (« À », « Cc ») avec suggestions prises dans les contacts de l'agence :
// on tape un nom, une société ou une adresse, on choisit, et les adresses s'enchaînent séparées
// par des virgules. Une adresse hors contacts reste saisissable à la main.
import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { splitAddresses } from '../../lib/mailAdresses';

export interface ContactOption { id: string; label: string; email: string }

/** Contacts de l'agence qui ont une adresse, prêts pour les suggestions (500 au plus). */
export function useContactOptions(): ContactOption[] {
  const [contacts, setContacts] = useState<ContactOption[]>([]);
  useEffect(() => {
    let annule = false;
    apiFetch<any[]>('/api/contacts')
      .then(rows => { if (!annule) setContacts((Array.isArray(rows) ? rows : []).flatMap((c): ContactOption[] => {
        const email = c.email || c.email_work;
        if (!email) return [];
        const person = [c.first_name, c.last_name].filter(Boolean).join(' ');
        const name = c.company_name ? `${c.company_name}${person ? ` (${person})` : ''}` : person;
        return [{ id: c.id, email, label: `${name || email} <${email}>` }];
      }).slice(0, 500)); })
      .catch(() => {});
    return () => { annule = true; };
  }, []);
  return contacts;
}

const MAX_SUGGESTIONS = 6;

const normalise = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Dernier fragment saisi (après la dernière virgule ou point-virgule) : celui qu'on complète. */
function currentToken(value: string): string {
  return value.split(/[,;]/).pop()?.trim() ?? '';
}

/** Contacts de l'agence correspondant au fragment saisi (nom, société ou adresse), hors adresses déjà présentes. */
function suggestContacts(contacts: ContactOption[], value: string): ContactOption[] {
  const token = normalise(currentToken(value));
  if (token.length < 1) return [];
  const present = splitAddresses(value).slice(0, -1).map(a => (a.match(/<([^>]+)>/)?.[1] || a).trim().toLowerCase());
  return contacts
    .filter(c => !present.includes(c.email.toLowerCase()) && normalise(c.label).includes(token))
    .slice(0, MAX_SUGGESTIONS);
}

/** Remplace le fragment en cours de saisie par l'adresse du contact choisi. */
function applyContact(value: string, email: string): string {
  const head = value.split(/[,;]/).slice(0, -1).map(s => s.trim()).filter(Boolean);
  return [...head, email].join(', ');
}

export function RecipientField({ label, value, onChange, disabled, required, contacts }: {
  label: string; value: string; onChange: (v: string) => void; disabled?: boolean; required?: boolean; contacts: ContactOption[];
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const suggestions = useMemo(() => (open && !disabled ? suggestContacts(contacts, value) : []), [open, disabled, contacts, value]);
  const listId = `mail-suggest-${label.replace(/\W+/g, '-')}`;
  const choose = (c: ContactOption) => { onChange(applyContact(value, c.email)); setOpen(false); setActive(0); };
  return (
    <div className="relative">
      <input
        required={required}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={suggestions.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder={label}
        value={value}
        onChange={e => { onChange(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={e => {
          if (suggestions.length === 0) return;
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(i => (i + 1) % suggestions.length); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => (i - 1 + suggestions.length) % suggestions.length); }
          else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(suggestions[active] ?? suggestions[0]); }
          else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
        }}
        disabled={disabled}
        className="w-full p-2 rounded-lg text-sm disabled:opacity-60"
        style={{ background: 'var(--tblr-bg)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
      />
      {suggestions.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 z-10 mt-1 rounded-lg shadow-lg overflow-hidden"
          style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
        >
          {suggestions.map((c, i) => (
            <li
              key={c.id}
              role="option"
              aria-selected={i === active}
              // mousedown (et non click) : le champ perdrait le focus, donc la liste, avant le clic.
              onMouseDown={e => { e.preventDefault(); choose(c); }}
              onMouseEnter={() => setActive(i)}
              className="px-3 py-1.5 text-sm cursor-pointer truncate"
              style={i === active ? { background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' } : { color: 'var(--tblr-text)' }}
            >
              {c.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
