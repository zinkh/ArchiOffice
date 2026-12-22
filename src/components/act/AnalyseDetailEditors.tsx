// Saisie de l'analyse détaillée (phase « Attribution » de l'ACT) : notes par critère et commentaires de chaque offre,
// négociations et propositions de chaque lot. Elle nourrit la version DÉTAILLÉE du RAO ; la version synthétique n'en a pas besoin.
import { bareme, coefficient, estPrix } from '../../lib/actNotation';
import { aDesSousCriteres, type CritereAvecSousCriteres } from '../../lib/actSousCriteres';
import SousNotesEditor from './SousNotesEditor';
import {
  CHAMPS_ANALYSE_OFFRE, PROPOSITIONS_MOE, type AnalyseLot, type AnalyseOffre, type PropositionMoe,
} from '../../lib/actAnalyseDetail';

const CHAMP = 'tblr-input w-full text-sm';
const LIBELLE = 'block text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)] mb-1';
const AIDE = 'text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5';

export interface OffreDetail extends AnalyseOffre {
  id: string;
  note_technique: number;
  notes_criteres?: Record<string, number>;
  notes_sous_criteres?: Record<string, number>;
}

/** Notes par critère (points, de 0 à leur barème) puis commentaires d'une offre. */
export function AnalyseOffreDetail({ offre, criteres, onChange, projectId, entreprise, lot, aVisite }: {
  offre: OffreDetail;
  criteres: CritereAvecSousCriteres[];
  onChange: (patch: Partial<OffreDetail>) => void;
  projectId: string;
  entreprise: string;
  lot: string;
  /** L'entreprise a visité le site : le bonus de visite des sous-critères s'applique. */
  aVisite: boolean;
}) {
  const notes = criteres.filter(c => !estPrix(c));
  const valeur = (c: CritereAvecSousCriteres) => (c.id === 'tech' ? offre.note_technique : offre.notes_criteres?.[c.id]);
  const saisir = (c: CritereAvecSousCriteres, texte: string) => {
    const v = texte === '' ? undefined : Math.max(0, Math.min(bareme(c), parseFloat(texte.replace(',', '.')) || 0));
    if (c.id === 'tech') { onChange({ note_technique: v ?? 0 }); return; }
    const suite = { ...(offre.notes_criteres ?? {}) };
    if (v === undefined) delete suite[c.id]; else suite[c.id] = v;
    onChange({ notes_criteres: suite });
  };

  return (
    <div className="space-y-4 p-4" style={{ background: 'var(--tblr-surface-2)' }}>
      {notes.length > 0 && (
        <fieldset>
          <legend className={LIBELLE}>Notes par critère</legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {notes.filter(aDesSousCriteres).map(c => (
              <div key={c.id} className="sm:col-span-2 lg:col-span-3">
                <SousNotesEditor projectId={projectId} offre={offre} critere={c} aVisite={aVisite} entreprise={entreprise} lot={lot} onChange={onChange} />
              </div>
            ))}
            {notes.filter(c => !aDesSousCriteres(c)).map(c => (
              <div key={c.id}>
                <label htmlFor={`note-${offre.id}-${c.id}`} className="block text-xs font-medium text-[var(--tblr-text)]">
                  {c.nom || 'Critère sans nom'} <span className="text-[var(--tblr-muted)]">({c.poids} %)</span>
                </label>
                <div className="flex items-center gap-1.5 mt-1">
                  <input id={`note-${offre.id}-${c.id}`} type="number" min={0} max={bareme(c)} step={c.id === 'tech' ? 1 : 0.5}
                    className={`${CHAMP} w-24 text-center`} value={valeur(c) ?? ''}
                    onChange={e => saisir(c, e.target.value)} />
                  <span className="text-xs text-[var(--tblr-muted)]">/ {bareme(c)} points, coefficient {Math.round(coefficient(c) * 100) / 100}</span>
                </div>
              </div>
            ))}
          </div>
        </fieldset>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {CHAMPS_ANALYSE_OFFRE.map(({ cle, libelle, aide }) => (
          <div key={cle}>
            <label htmlFor={`${cle}-${offre.id}`} className={LIBELLE}>{libelle}</label>
            <textarea id={`${cle}-${offre.id}`} rows={3} className={CHAMP} value={offre[cle] ?? ''}
              onChange={e => onChange({ [cle]: e.target.value })} />
            <p className={AIDE}>{aide}</p>
          </div>
        ))}
      </div>
      <p className={AIDE}>Une ligne qui commence par « - » devient une puce dans le rapport détaillé.</p>
    </div>
  );
}

/** Négociations à mener et propositions de la maîtrise d'œuvre et de la commission pour un lot. */
export function AnalyseLotDetail({ lotId, analyse, onChange }: {
  /** Distingue les champs des lots affichés ensemble (identifiants uniques). */
  lotId: string;
  analyse?: AnalyseLot;
  onChange: (patch: Partial<AnalyseLot>) => void;
}) {
  const a = analyse ?? {};
  return (
    <div className="space-y-3 p-4" style={{ background: 'var(--tblr-surface-2)' }}>
      <div>
        <label htmlFor={`analyse-negociations-${lotId}`} className={LIBELLE}>Négociations</label>
        <textarea id={`analyse-negociations-${lotId}`} rows={3} className={CHAMP} value={a.negociations ?? ''}
          onChange={e => onChange({ negociations: e.target.value })} />
        <p className={AIDE}>Prix élevés à confirmer, fiches techniques à compléter, postes à négocier.</p>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div>
          <label htmlFor={`analyse-proposition-moe-${lotId}`} className={LIBELLE}>Proposition de la maîtrise d'œuvre</label>
          <select id={`analyse-proposition-moe-${lotId}`} className={CHAMP} value={a.proposition_moe ?? ''}
            onChange={e => onChange({ proposition_moe: (e.target.value || undefined) as PropositionMoe | undefined })}>
            <option value="">Non renseignée</option>
            {(Object.keys(PROPOSITIONS_MOE) as PropositionMoe[]).map(k => <option key={k} value={k}>{PROPOSITIONS_MOE[k]}</option>)}
          </select>
          <textarea aria-label="Précisions sur la proposition de la maîtrise d'œuvre" rows={3} className={`${CHAMP} mt-2`}
            value={a.proposition_moe_texte ?? ''} onChange={e => onChange({ proposition_moe_texte: e.target.value })} />
        </div>
        <div>
          <label htmlFor={`analyse-commission-${lotId}`} className={LIBELLE}>Proposition de la commission d'attribution</label>
          <textarea id={`analyse-commission-${lotId}`} rows={5} className={CHAMP} value={a.proposition_commission ?? ''}
            onChange={e => onChange({ proposition_commission: e.target.value })} />
          <p className={AIDE}>À remplir une fois la commission réunie ; laissé vide, le rapport garde un espace pour la saisie.</p>
        </div>
      </div>
    </div>
  );
}
