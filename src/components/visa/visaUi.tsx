// Briques communes des écrans du suivi VISA. La couleur ne sert qu'à signaler un état (DESIGN.md) :
// jetons --tblr-* uniquement, texte de 11 px minimum en rem.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { ETAT_COURTS, VISA_ETATS, type VisaEtat } from '../../lib/visaSuivi';

const COULEUR_ETAT: Record<VisaEtat, string> = {
  en_attente: 'var(--tblr-muted)',
  V: 'var(--tblr-success)',
  VO: 'var(--tblr-warning)',
  R: 'var(--tblr-danger)',
  SO: 'var(--tblr-muted)',
};

export function EtatBadge({ etat, titre }: { etat: VisaEtat; titre?: string }) {
  const c = COULEUR_ETAT[etat];
  return (
    <span
      title={titre}
      className="inline-flex items-center justify-center px-2 py-0.5 text-[0.6875rem] font-bold whitespace-nowrap"
      style={{ borderRadius: 4, color: c, border: `1px solid ${c}`, background: `color-mix(in srgb, ${c} 12%, transparent)` }}
    >
      {ETAT_COURTS[etat]}
    </span>
  );
}

export function EtatSelect({ value, onChange, label, vide }: { value: VisaEtat | ''; onChange: (e: VisaEtat | '') => void; label: string; vide?: string }) {
  return (
    <select aria-label={label} className="tblr-input text-xs" value={value} onChange={e => onChange(e.target.value as VisaEtat | '')}>
      {vide !== undefined && <option value="">{vide}</option>}
      {VISA_ETATS.map(e => <option key={e} value={e}>{ETAT_COURTS[e]}</option>)}
    </select>
  );
}

export const libelleLot = (lot: { lot_number: string; lot_title: string } | undefined, sans: string) =>
  lot ? `${lot.lot_number} ${lot.lot_title}`.trim() : sans;

/** Fenêtre modale sobre : fond voilé, un seul rayon de 8 px, fermeture par clic extérieur. */
export function Fenetre({ titre, onClose, large, children }: { titre: string; onClose: () => void; large?: boolean; children: React.ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        role="dialog" aria-modal="true" aria-label={titre}
        className={`w-full ${large ? 'max-w-6xl' : 'max-w-xl'} max-h-[90vh] overflow-y-auto`}
        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', borderRadius: 8 }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          <h4 className="text-base font-bold text-[var(--tblr-text)]">{titre}</h4>
          <button type="button" className="btn btn-ghost" aria-label={t('visasuivi_fermer')} onClick={onClose}>×</button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
