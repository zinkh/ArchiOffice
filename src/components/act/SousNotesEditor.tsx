import { bareme } from '../../lib/actNotation';
import {
  cleSousNote, detailCritere, mentionBonusVisite, pointsDepuisSousCriteres, type CritereAvecSousCriteres,
} from '../../lib/actSousCriteres';
import { demandeDepuisDetail } from '../../lib/actAppreciation';
import AppreciationAssistant from './AppreciationAssistant';

export interface OffreSousNotes {
  id: string;
  note_technique: number;
  notes_criteres?: Record<string, number>;
  notes_sous_criteres?: Record<string, number>;
  analyse_technique?: string;
}

interface Props {
  projectId: string;
  offre: OffreSousNotes;
  critere: CritereAvecSousCriteres;
  /** L'entreprise a-t-elle visité le site ? (bonus de visite, tracé comme élément extérieur au mémoire). */
  aVisite: boolean;
  entreprise: string;
  lot: string;
  onChange: (patch: Partial<OffreSousNotes>) => void;
}

const CHAMP = 'tblr-input text-sm';

/** Points du critère inscrits dans l'offre : `note_technique` (sur 100) pour la valeur technique, sinon `notes_criteres`. */
const patchPoints = (offre: OffreSousNotes, critere: CritereAvecSousCriteres, points: number): Partial<OffreSousNotes> =>
  critere.id === 'tech' ? { note_technique: points } : { notes_criteres: { ...(offre.notes_criteres ?? {}), [critere.id]: points } };
const pointsEnregistres = (offre: OffreSousNotes, critere: CritereAvecSousCriteres) =>
  critere.id === 'tech' ? offre.note_technique : offre.notes_criteres?.[critere.id];

/**
 * Notes d'une offre sur les sous-critères d'un critère. Les points du critère s'en déduisent (somme, bonus de visite plafonné
 * au barème du sous-critère) et sont inscrits dans les champs que lisent le classement et les rapports.
 */
export default function SousNotesEditor({ projectId, offre, critere, aVisite, entreprise, lot, onChange }: Props) {
  const detail = detailCritere(critere, offre.notes_sous_criteres, aVisite);
  const derives = pointsDepuisSousCriteres(critere, offre.notes_sous_criteres, aVisite);
  const enregistres = pointsEnregistres(offre, critere);
  // Le bonus dépend de la visite, qui peut changer après la saisie : l'écart est signalé, jamais corrigé en silence.
  const aRecalculer = derives !== null && Number(enregistres ?? 0) !== derives;

  const saisir = (sousId: string, texte: string) => {
    const suite = { ...(offre.notes_sous_criteres ?? {}) };
    const cle = cleSousNote(critere.id, sousId);
    const sous = critere.sous_criteres?.find(s => s.id === sousId);
    if (texte === '') delete suite[cle];
    else suite[cle] = Math.max(0, Math.min(sous?.points_max ?? 0, parseFloat(texte.replace(',', '.')) || 0));
    const points = pointsDepuisSousCriteres(critere, suite, aVisite);
    onChange({ notes_sous_criteres: suite, ...(points === null ? {} : patchPoints(offre, critere, points)) });
  };

  return (
    <div className="space-y-2">
      <p className="text-xs font-bold text-[var(--tblr-text)]">{critere.nom || 'Critère sans nom'} : détail par sous-critère</p>
      {detail.lignes.map(l => {
        const mention = mentionBonusVisite(l);
        return (
          <div key={l.sous.id} className="flex flex-wrap items-center gap-2 text-xs">
            <label htmlFor={`sn-${offre.id}-${critere.id}-${l.sous.id}`} className="min-w-[10rem] flex-1">{l.sous.nom || 'Sous-critère sans nom'}</label>
            <input id={`sn-${offre.id}-${critere.id}-${l.sous.id}`} type="number" min={0} max={l.sous.points_max} step={0.5}
              className={`${CHAMP} w-20 text-center`} value={l.nonNote ? '' : l.memoire} onChange={e => saisir(l.sous.id, e.target.value)} />
            <span className="text-[var(--tblr-muted)]">/ {l.sous.points_max} (mémoire)</span>
            {mention && <span className="basis-full text-[0.6875rem] text-[var(--tblr-muted)]">{mention} Total retenu : {l.total} / {l.sous.points_max}.</span>}
          </div>
        );
      })}
      <p className="text-xs">Points du critère : <strong>{derives ?? 0}</strong> / {bareme(critere)}</p>
      {aRecalculer && (
        <p role="status" className="text-xs text-amber-700">
          La note enregistrée ({enregistres ?? 0}) diffère du détail ({derives}), par exemple après un changement de visite.{' '}
          <button type="button" className="underline" onClick={() => onChange(patchPoints(offre, critere, derives as number))}>Recalculer</button>
        </p>
      )}
      <AppreciationAssistant projectId={projectId}
        demande={demandeDepuisDetail(entreprise, lot, { nom: critere.nom, points: derives ?? 0, points_max: bareme(critere) }, detail.lignes, '')}
        onInsert={texte => onChange({ analyse_technique: [offre.analyse_technique?.trim(), texte].filter(Boolean).join('\n\n') })} />
    </div>
  );
}
