import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { IconPlus, IconSearch, IconUser } from '@tabler/icons-react';
import type { Contact } from '../types';
import { cn } from '../lib/utils';
import { Combobox, type ComboboxOption } from './ui/Combobox';

interface ContactAutocompleteProps {
  contacts: Contact[];
  value: string; // contact_id
  onChange: (contactId: string) => void;
  /** Reçoit le texte déjà tapé, pour préremplir la fiche du nouveau contact. */
  onAddNew?: (query: string) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  addNewLabel?: string;
}

const MAX_RESULTS = 10;
const CREATE_ID = '__create__';

const contactLabel = (c: Contact | undefined) =>
  c ? `${c.first_name} ${c.last_name}${c.company_name ? ` (${c.company_name})` : ''}` : '';

function matches(c: Contact, search: string): boolean {
  const fullName = `${c.first_name || ''} ${c.last_name || ''}`;
  return [fullName, c.company_name, c.category].some(field => (field || '').toLowerCase().includes(search));
}

export function ContactAutocomplete({ contacts, value, onChange, onAddNew, placeholder, className, inputClassName, addNewLabel }: ContactAutocompleteProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const selectedLabel = contactLabel(contacts.find(c => c.id === value));
  const [query, setQuery] = useState(selectedLabel);

  useEffect(() => {
    if (selectedLabel || !value) setQuery(selectedLabel);
  }, [value, selectedLabel]);

  // Le nom du contact retenu n'est pas une recherche : la liste s'ouvre alors en entier.
  const search = query === selectedLabel ? '' : query.trim().toLowerCase();
  const createLabel = addNewLabel || t('contact_search_add');
  const createContact = () => { if (onAddNew) onAddNew(search ? query : ''); else navigate('/contacts'); };

  const options: ComboboxOption[] = [
    {
      id: CREATE_ID,
      isAction: true,
      onSelect: createContact,
      content: <><IconPlus size={14} aria-hidden className="shrink-0" /><span className="truncate">{createLabel}</span></>,
    },
    ...contacts.filter(c => matches(c, search)).slice(0, MAX_RESULTS).map(c => ({
      id: c.id,
      onSelect: () => { setQuery(contactLabel(c)); onChange(c.id); },
      content: (
        <>
          <IconUser size={14} aria-hidden className="shrink-0" style={{ color: 'var(--tblr-muted)' }} />
          <span className="min-w-0">
            <span className="block truncate font-medium">{c.first_name} {c.last_name}</span>
            {c.company_name && <span className="block truncate text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{c.company_name}</span>}
          </span>
        </>
      ),
    })),
  ];

  return (
    <Combobox
      className={className}
      text={query}
      onTextChange={text => { setQuery(text); if (!text) onChange(''); }}
      options={options}
      selectedId={value || undefined}
      onLeave={() => setQuery(selectedLabel)}
      emptyText={t('contact_search_empty')}
      placeholder={placeholder || t('contact_search_placeholder')}
      inputClassName={cn('tblr-input', inputClassName, '!pl-8', onAddNew && '!pr-9')}
    >
      <IconSearch aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--tblr-muted)' }} size={14} />
      {onAddNew && (
        <button
          type="button"
          // Le champ garde le focus, donc le texte tapé, qui préremplit la fiche.
          onMouseDown={e => e.preventDefault()}
          onClick={e => { e.stopPropagation(); createContact(); }}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--tblr-primary)] outline-none transition-colors hover:bg-[var(--tblr-primary-lt)] focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]"
          title={createLabel}
          aria-label={createLabel}
        >
          <IconPlus size={14} aria-hidden />
        </button>
      )}
    </Combobox>
  );
}
