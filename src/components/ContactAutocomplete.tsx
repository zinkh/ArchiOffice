import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { IconSearch, IconUser, IconPlus } from '@tabler/icons-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Contact } from '../types';
import { cn } from '../lib/utils';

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

export function ContactAutocomplete({ contacts, value, onChange, onAddNew, placeholder, className, inputClassName, addNewLabel }: ContactAutocompleteProps) {
  const { t } = useTranslation();
  const addLabel = addNewLabel || (t('contactauto_add') as string);
  const [query, setQuery] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const [dropdownPos, setDropdownPos] = useState<{ top: number; left: number; width: number } | null>(null);

  // Find the selected contact to display its name
  const selectedContact = contacts.find(c => c.id === value);

  useEffect(() => {
    if (selectedContact) {
      setQuery(`${selectedContact.first_name} ${selectedContact.last_name}${selectedContact.company_name ? ` (${selectedContact.company_name})` : ''}`);
    } else if (!value) {
      setQuery('');
    }
  }, [value, selectedContact]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      // Ignore clicks inside the input wrapper OR inside the portal dropdown
      if (
        (wrapperRef.current && wrapperRef.current.contains(target)) ||
        (dropdownRef.current && dropdownRef.current.contains(target))
      ) return;
      setShowSuggestions(false);
      if (selectedContact) {
        setQuery(`${selectedContact.first_name} ${selectedContact.last_name}${selectedContact.company_name ? ` (${selectedContact.company_name})` : ''}`);
      } else {
        setQuery('');
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [wrapperRef, selectedContact]);

  // Recalculate dropdown position whenever it opens or the window scrolls/resizes
  useEffect(() => {
    if (!showSuggestions) { setDropdownPos(null); return; }
    function recalc() {
      if (!wrapperRef.current) return;
      const r = wrapperRef.current.getBoundingClientRect();
      setDropdownPos({ top: r.bottom + 4, left: r.left, width: r.width });
    }
    recalc();
    window.addEventListener('scroll', recalc, true);
    window.addEventListener('resize', recalc);
    return () => {
      window.removeEventListener('scroll', recalc, true);
      window.removeEventListener('resize', recalc);
    };
  }, [showSuggestions]);

  const filteredContacts = contacts.filter(c => {
    const firstName = (c.first_name || '').toLowerCase();
    const lastName = (c.last_name || '').toLowerCase();
    const fullName = `${firstName} ${lastName}`.toLowerCase();
    const company = (c.company_name || '').toLowerCase();
    const category = (c.category || '').toLowerCase();
    const search = query.toLowerCase();
    return fullName.includes(search) || company.includes(search) || category.includes(search) || firstName.includes(search) || lastName.includes(search);
  }).slice(0, 10);

  return (
    <div className={`relative ${className ?? ''}`} ref={wrapperRef}>
      <div className="relative">
        <input
          type="text"
          className={cn("tblr-input pl-8 pr-8", inputClassName)}
          value={query}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
            setQuery(e.target.value);
            setShowSuggestions(true);
            if (!e.target.value) onChange('');
          }}
          onFocus={() => setShowSuggestions(true)}
          placeholder={placeholder || (t('contactauto_search') as string)}
        />
        <IconSearch className="absolute left-2.5 top-1/2 -translate-y-1/2" style={{ color: 'var(--tblr-muted)' }} size={14} aria-hidden="true" />
        {onAddNew && (
          <button
            type="button"
            onClick={(e: React.MouseEvent) => {
              e.stopPropagation();
              onAddNew(query);
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded transition-colors hover:bg-[var(--tblr-primary-lt)]"
            style={{ color: 'var(--tblr-primary)' }}
            title={addLabel}
            aria-label={addLabel}
          >
            <IconPlus size={14} />
          </button>
        )}
      </div>

      {showSuggestions && dropdownPos && createPortal(
        <div
          ref={dropdownRef}
          style={{ position: 'fixed', top: dropdownPos.top, left: dropdownPos.left, width: dropdownPos.width, zIndex: 9999, background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)', color: 'var(--tblr-text)' }}
          className="rounded-lg max-h-60 overflow-y-auto"
        >
          {onAddNew && (
            <button
              type="button"
              onClick={() => { onAddNew(query); setShowSuggestions(false); }}
              className="w-full text-left px-3 py-2.5 text-sm hover:bg-[var(--tblr-primary-lt)] flex items-center gap-2 transition-colors font-semibold sticky top-0 z-10"
              style={{ color: 'var(--tblr-primary)', background: 'var(--tblr-surface)', borderBottom: '1px solid var(--tblr-border)' }}
            >
              <IconPlus size={14} aria-hidden="true" />
              {addLabel}
            </button>
          )}

          {filteredContacts.map((contact) => (
            <button
              key={contact.id}
              className="w-full text-left px-3 py-2 text-sm hover:bg-[var(--tblr-surface-2)] flex items-center gap-2 transition-colors"
              onClick={() => { onChange(contact.id); setShowSuggestions(false); }}
              type="button"
            >
              <IconUser className="shrink-0" style={{ color: 'var(--tblr-muted)' }} size={14} aria-hidden="true" />
              <div className="truncate text-left">
                <p className="font-medium truncate" style={{ color: 'var(--tblr-text)' }}>
                  {contact.first_name} {contact.last_name}
                </p>
                {contact.company_name && (
                  <p className="text-[0.6875rem] truncate" style={{ color: 'var(--tblr-muted)' }}>{contact.company_name}</p>
                )}
              </div>
            </button>
          ))}

          {filteredContacts.length === 0 && !onAddNew && (
            <div className="px-3 py-4 text-center text-xs italic" style={{ color: 'var(--tblr-muted)' }}>
              {t('contactauto_none')}
            </div>
          )}

          {!onAddNew && (
            <Link
              to="/contacts"
              className="w-full text-left px-3 py-2 text-sm hover:bg-[var(--tblr-primary-lt)] flex items-center gap-2 transition-colors font-medium sticky bottom-0"
              style={{ color: 'var(--tblr-primary)', background: 'var(--tblr-surface)', borderTop: '1px solid var(--tblr-border)' }}
            >
              <IconPlus size={14} aria-hidden="true" />
              {addLabel}
            </Link>
          )}
        </div>,
        document.body
      )}
    </div>
  );
}
