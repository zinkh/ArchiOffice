import { useState } from 'react';
import { IconPlus, IconTrash } from '@tabler/icons-react';
import { bareme } from '../../lib/actNotation';
import { controleSousCriteres, type CritereAvecSousCriteres, type SousCritere } from '../../lib/actSousCriteres';

interface Props {
  critere: CritereAvecSousCriteres;
  onChange: (sousCriteres: SousCritere[] | undefined) => void;
}

const CHAMP = 'tblr-input text-sm';

/**
 * Sous-critères d'un critère, réglés PAR CONSULTATION (jamais codés en dur) : nom, barème en points et, au choix, un bonus de
 * visite de site (accordé aux entreprises qui ont visité, plafonné au barème du sous-critère).
 */
export default function SousCriteresEditor({ critere, onChange }: Props) {
  const sous = critere.sous_criteres ?? [];
  const [ouvert, setOuvert] = useState(sous.length > 0);
  const erreurs = controleSousCriteres(critere);
  const maj = (i: number, patch: Partial<SousCritere>) => onChange(sous.map((s, k) => (k === i ? { ...s, ...patch } : s)));

  return (
    <div className="mt-2 ml-2 pl-3 border-l border-[var(--tblr-border)]">
      <button type="button" aria-expanded={ouvert} onClick={() => setOuvert(o => !o)} className="text-xs font-bold text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]">
        Sous-critères ({sous.length}) {ouvert ? '▾' : '▸'}
      </button>
      {ouvert && (
        <div className="space-y-2 mt-2">
          {sous.map((s, i) => (
            <div key={s.id} className="flex flex-wrap items-center gap-2">
              <input className={`${CHAMP} flex-1 min-w-[10rem]`} aria-label="Nom du sous-critère" placeholder="Ex. 2.1 Compréhension du site"
                value={s.nom} onChange={e => maj(i, { nom: e.target.value })} />
              <label className="flex items-center gap-1 text-xs text-[var(--tblr-muted)]">
                <input type="number" min={0.5} step={0.5} className={`${CHAMP} w-16 text-center`} aria-label={`Barème en points de ${s.nom || 'ce sous-critère'}`}
                  value={s.points_max} onChange={e => maj(i, { points_max: parseFloat(e.target.value) || 0 })} /> pts
              </label>
              <label className="flex items-center gap-1 text-xs text-[var(--tblr-muted)]" title="Points ajoutés si l'entreprise a visité le site, dans la limite du barème">
                bonus visite +
                <input type="number" min={0} step={0.5} className={`${CHAMP} w-16 text-center`} aria-label={`Bonus de visite de ${s.nom || 'ce sous-critère'}`}
                  value={s.bonus_visite ?? ''} onChange={e => maj(i, { bonus_visite: e.target.value === '' ? undefined : Math.max(0, parseFloat(e.target.value) || 0) })} />
              </label>
              <button type="button" className="p-1 text-[var(--tblr-muted)] hover:text-red-700" aria-label={`Retirer ${s.nom || 'le sous-critère'}`}
                onClick={() => { const reste = sous.filter((_, k) => k !== i); onChange(reste.length ? reste : undefined); }}>
                <IconTrash size={13} aria-hidden />
              </button>
            </div>
          ))}
          <button type="button" className="btn btn-sm"
            onClick={() => onChange([...sous, { id: crypto.randomUUID(), nom: '', points_max: sous.length ? 1 : bareme(critere) }])}>
            <IconPlus size={13} aria-hidden /> Ajouter un sous-critère
          </button>
          {erreurs.map(e => <p key={e} role="alert" className="text-xs text-amber-700">{e}</p>)}
        </div>
      )}
    </div>
  );
}
