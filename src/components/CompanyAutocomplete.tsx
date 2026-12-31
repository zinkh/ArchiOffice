import React, { useState, useEffect, useRef } from 'react';
import { IconSearch, IconBuilding } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { normaliserOrganisme } from '../lib/organismes';

/** Fiche déjà présente dans les contacts du cabinet, proposée avant la base SIRENE. */
export interface FicheProposee { id: string; name: string; detail?: string }

interface CompanyAutocompleteProps {
  label?: string;
  id?: string;
  value: string;
  onChange: (value: string, details?: any) => void;
  placeholder?: string;
  required?: boolean;
  /** Style du champ, pour s'aligner sur le formulaire hôte (variables Tabler). */
  inputStyle?: React.CSSProperties;
  fiches?: FicheProposee[];
  onSelectFiche?: (id: string) => void;
}

const MAX_FICHES = 6;

export function CompanyAutocomplete({ label, id, value, onChange, placeholder, required, inputStyle, fiches = [], onSelectFiche }: CompanyAutocompleteProps) {
  const { t } = useTranslation();
  const generatedId = React.useId();
  const inputId = id ?? generatedId;
  const [query, setQuery] = useState(value || '');
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Une réponse qui arrive après une saisie plus récente ne doit pas l'écraser.
  const lastRequest = useRef(0);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => {
    setQuery(value || '');
  }, [value]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setShowSuggestions(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [wrapperRef]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmedQuery = query.trim();
      if (trimmedQuery && trimmedQuery.length >= 3 && showSuggestions) {
        fetchCompanies(trimmedQuery);
      } else if (!trimmedQuery) {
        setSuggestions([]);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [query, showSuggestions]);

  const fetchCompanies = async (searchQuery: string) => {
    controller.current?.abort();
    const ctrl = new AbortController();
    controller.current = ctrl;
    const id = ++lastRequest.current;
    // Un appel qui ne répond jamais (réseau instable sur tablette) ne doit pas bloquer les recherches suivantes.
    const timeout = setTimeout(() => ctrl.abort(), 10000);
    setIsLoading(true);
    try {
      const response = await fetch(`https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(searchQuery)}&per_page=5`, { signal: ctrl.signal });
      if (id !== lastRequest.current) return;
      if (response.ok) {
        const data = await response.json();
        if (id !== lastRequest.current) return;
        setSuggestions(data.results || []);
      } else {
        setSuggestions([]);
      }
    } catch (error) {
      if (id !== lastRequest.current) return;
      setSuggestions([]);
      if ((error as any)?.name !== 'AbortError') console.error("Error fetching companies:", error);
    } finally {
      clearTimeout(timeout);
      if (id === lastRequest.current) setIsLoading(false);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setQuery(newValue);
    onChange(newValue);
    setShowSuggestions(true);
  };

  const handleSelectCompany = (company: any) => {
    const name = company.nom_complet || company.nom_raison_sociale;
    setQuery(name);
    setSuggestions([]);
    setShowSuggestions(false);
    
    onChange(name, {
      siren: company.siren,
      siret: company.siege?.siret,
      address: company.siege?.adresse,
      zipcode: company.siege?.code_postal,
      city: company.siege?.libelle_commune,
      activite: company.activite_principale,
      dirigeants: company.dirigeants
    });
  };

  const recherche = normaliserOrganisme(query);
  const fichesTrouvees = recherche ? fiches.filter(f => normaliserOrganisme(f.name).includes(recherche)).slice(0, MAX_FICHES) : [];
  const choisirFiche = (fiche: FicheProposee) => {
    setQuery(fiche.name);
    setSuggestions([]);
    setShowSuggestions(false);
    onSelectFiche?.(fiche.id);
  };
  const titreGroupe = 'px-4 pt-2 pb-1 text-[0.6875rem] font-semibold';

  return (
    <div className="relative" ref={wrapperRef}>
      {label && (
        <label htmlFor={inputId} className="block text-[0.6875rem] font-bold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider mb-1">
          {label}
        </label>
      )}
      <div className="relative">
        <input
          id={inputId}
          type="text"
          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm text-zinc-900 dark:text-white pl-9"
          style={inputStyle}
          value={query || ''}
          onChange={handleInputChange}
          onFocus={() => setShowSuggestions(true)}
          placeholder={placeholder || "Search company..."}
          required={required}
        />
        <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
        
        {isLoading && (
          <div className="absolute right-3 top-1/2 -translate-y-1/2">
            <div className="w-4 h-4 border-2 border-blue-500 border-t-transparent rounded-full animate-spin"></div>
          </div>
        )}
      </div>

      {showSuggestions && (suggestions.length > 0 || fichesTrouvees.length > 0) && (
        <div className="absolute z-50 w-full mt-1 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg shadow-lg max-h-60 overflow-y-auto">
          {fichesTrouvees.length > 0 && <p className={titreGroupe} style={{ color: 'var(--tblr-muted)' }}>{t('contacts_company_group_contacts')}</p>}
          {fichesTrouvees.map(f => (
            <button key={f.id} type="button" onClick={() => choisirFiche(f)}
              className="w-full text-left px-4 py-2 text-sm hover:bg-[var(--tblr-primary-lt)] flex items-start gap-2 pointer-coarse:min-h-11">
              <IconBuilding className="shrink-0 mt-0.5" size={16} style={{ color: 'var(--tblr-primary)' }} />
              <span className="min-w-0">
                <span className="block font-medium" style={{ color: 'var(--tblr-text)' }}>{f.name}</span>
                {f.detail && <span className="block text-xs" style={{ color: 'var(--tblr-muted)' }}>{f.detail}</span>}
              </span>
            </button>
          ))}
          {fichesTrouvees.length > 0 && suggestions.length > 0 && <p className={titreGroupe} style={{ color: 'var(--tblr-muted)' }}>{t('contacts_company_group_sirene')}</p>}
          {suggestions.map((company) => (
            <button
              key={company.siren}
              className="w-full text-left px-4 py-2 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-700 flex items-start gap-2 transition-colors"
              onClick={() => handleSelectCompany(company)}
              type="button"
            >
              <IconBuilding className="shrink-0 mt-0.5 text-zinc-400" size={16} />
              <div>
                <p className="font-medium text-zinc-900 dark:text-white">{company.nom_complet || company.nom_raison_sociale}</p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {company.siege?.code_postal} {company.siege?.libelle_commune} - SIREN: {company.siren}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
