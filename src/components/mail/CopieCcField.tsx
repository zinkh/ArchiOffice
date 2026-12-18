// Champ « Copie (Cc) » des envois groupés (DCE, convocations, diffusion des comptes-rendus et des
// réserves) : adresses prises dans les contacts de l'agence ou saisies à la main, création d'un
// contact sans quitter l'écran, et adresses invalides signalées. L'écran appelant bloque l'envoi
// tant que `adressesInvalides(valeur)` n'est pas vide.
import { useMemo, useState } from 'react';
import { IconAlertTriangle, IconUserPlus } from '@tabler/icons-react';
import { ContactModal } from '../ContactModal';
import { RecipientField, useContactOptions } from './RecipientField';
import { adressesInvalides, sameAddress, splitAddresses } from '../../lib/mailAdresses';

export function CopieCcField({ value, onChange, disabled, aide, className }: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  /** Phrase d'aide propre à l'écran (qui reçoit la copie, et combien de fois). */
  aide: string;
  className?: string;
}) {
  const contacts = useContactOptions();
  const [creer, setCreer] = useState(false);
  const invalides = useMemo(() => adressesInvalides(value), [value]);
  const ajouter = (email: string) => {
    if (splitAddresses(value).some(a => sameAddress(a, email))) return;
    onChange(value.trim() ? `${value.trim().replace(/[,;]\s*$/, '')}, ${email}` : email);
  };
  return (
    <div className={`text-xs font-semibold ${className ?? ''}`}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span>Copie (Cc)</span>
        <button type="button" onClick={() => setCreer(true)} disabled={disabled}
          className="inline-flex items-center gap-1 font-normal text-[var(--tblr-primary)] hover:underline disabled:opacity-40">
          <IconUserPlus size={13} /> Créer un nouveau contact
        </button>
      </div>
      <RecipientField label="Copie (Cc)" value={value} onChange={onChange} disabled={disabled} contacts={contacts} />
      <p className="font-normal text-[var(--tblr-muted)] mt-1">{aide}</p>
      {invalides.length > 0 && (
        <p role="alert" className="font-normal text-[var(--tblr-danger)] mt-1">
          <IconAlertTriangle size={13} className="inline mr-1" />
          Adresse non valide, à corriger avant l'envoi : {invalides.join(', ')}
        </p>
      )}
      {/* Hors portail : sans cet arrêt, un clic dans la fiche contact fermerait la fenêtre d'envoi. */}
      <div onClick={e => e.stopPropagation()}>
        <ContactModal
          isOpen={creer}
          onClose={() => setCreer(false)}
          onSuccess={c => { setCreer(false); const email = c.email?.trim(); if (email) ajouter(email); }}
        />
      </div>
    </div>
  );
}
