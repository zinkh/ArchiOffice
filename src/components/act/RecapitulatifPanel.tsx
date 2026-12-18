import { useMemo, useState } from 'react';
import { IconFileSpreadsheet, IconFileTypePdf } from '@tabler/icons-react';
import {
  LIBELLES_STATUT_LOT, LIBELLES_STATUT_OFFRE, construireRecapitulatif,
  type EntreeRecapitulatif, type StatutLotRecap,
} from '../../lib/actRecapitulatif';
import { genererRecapitulatifExcel, genererRecapitulatifPDF } from '../../lib/actRecapitulatifExport';
import type { AgencySettings } from '../../lib/proposalExport';

interface Props {
  donnees: EntreeRecapitulatif;
  projectName: string;
  settings: AgencySettings;
}

const euros = (n: number | null | undefined) =>
  n == null ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n);
const pourcent = (n: number | null | undefined) => (n == null ? '—' : `${n > 0 ? '+' : ''}${n.toLocaleString('fr-FR')} %`);

// Statuts de lot : la couleur n'est utilisée que pour ce qui demande une action (donnée), le reste reste neutre.
const COULEUR_STATUT: Partial<Record<StatutLotRecap, string>> = {
  infructueux: 'text-red-700', a_relancer: 'text-amber-700', sans_offre_reguliere: 'text-red-700', sans_offre: 'text-amber-700',
};

/**
 * Récapitulatif du RAO : se recalcule à chaque rendu depuis la consultation en cours de saisie (même source que la route
 * serveur et les exports : `construireRecapitulatif`). Aucune saisie ici.
 */
export default function RecapitulatifPanel({ donnees, projectName, settings }: Props) {
  const r = useMemo(() => construireRecapitulatif(donnees), [donnees]);
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const exporter = async (f: () => Promise<void>) => {
    setErreur(null);
    try { await f(); } catch (e: any) { setErreur(e?.message || 'Export impossible.'); }
  };

  return (
    <section className="card p-4 space-y-3" aria-labelledby="recap-titre">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 id="recap-titre" className="text-sm font-bold">Récapitulatif du rapport d'analyse</h3>
          <p className="text-xs text-[var(--tblr-muted)]">
            {r.lotsAttribues} lot{r.lotsAttribues > 1 ? 's' : ''} attribué{r.lotsAttribues > 1 ? 's' : ''} sur {r.totalLots}. Se met à jour à chaque modification.
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn btn-sm" onClick={() => exporter(() => genererRecapitulatifPDF(r, projectName, settings))}>
            <IconFileTypePdf size={14} aria-hidden /> PDF
          </button>
          <button type="button" className="btn btn-sm" onClick={() => exporter(() => genererRecapitulatifExcel(r, projectName, settings))}>
            <IconFileSpreadsheet size={14} aria-hidden /> Excel
          </button>
        </div>
      </div>
      {erreur && <div role="alert" className="text-xs text-red-700">{erreur}</div>}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[var(--tblr-muted)]">
              <th className="py-1">Lot</th><th>Statut</th><th>Entreprise retenue</th>
              <th className="text-right">Estimation HT</th><th className="text-right">Retenu HT</th><th className="text-right">Écart</th><th />
            </tr>
          </thead>
          <tbody>
            {r.lignes.map(l => (
              <FragmentLot key={l.lotId} ligne={l} ouvert={ouvert === l.lotId} onToggle={() => setOuvert(ouvert === l.lotId ? null : l.lotId)} />
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t border-[var(--tblr-border)] font-bold">
              <td colSpan={3} className="py-1.5">Total retenu</td>
              <td className="text-right tabular-nums">{euros(r.totalEstimationAttribuesHT)}</td>
              <td className="text-right tabular-nums">{euros(r.totalRetenuHT)}</td>
              <td className="text-right tabular-nums">{r.ecartEstimationEuros == null ? '—' : `${euros(r.ecartEstimationEuros)} (${pourcent(r.ecartEstimationPct)})`}</td>
              <td />
            </tr>
            <tr className="text-[var(--tblr-muted)]">
              <td colSpan={4} className="text-right">TVA {r.tvaPct} %</td><td className="text-right tabular-nums">{euros(r.tva)}</td><td colSpan={2} />
            </tr>
            <tr className="font-bold">
              <td colSpan={4} className="text-right">Total retenu TTC</td><td className="text-right tabular-nums">{euros(r.totalRetenuTTC)}</td><td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
      {r.lotsInfructueux.length > 0 && (
        <p className="text-xs text-red-700">
          Lots sans attribution : {r.lotsInfructueux.map(l => `${l.lot} (${LIBELLES_STATUT_LOT[l.statut].toLowerCase()})`).join(' ; ')}.
        </p>
      )}
    </section>
  );
}

function FragmentLot({ ligne: l, ouvert, onToggle }: { ligne: ReturnType<typeof construireRecapitulatif>['lignes'][number]; ouvert: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="border-t border-[var(--tblr-border)]">
        <td className="py-1.5 font-medium">{l.lot}</td>
        <td className={COULEUR_STATUT[l.statut]}>{LIBELLES_STATUT_LOT[l.statut]}</td>
        <td>{l.retenue ? `${l.retenue.nom}${l.retenue.directe ? ' (sans offre)' : ''}` : '—'}</td>
        <td className="text-right tabular-nums">{euros(l.estimationHT)}</td>
        <td className="text-right tabular-nums">{euros(l.retenue?.montantHT)}</td>
        <td className="text-right tabular-nums">{l.ecartEstimationEuros == null ? '—' : `${euros(l.ecartEstimationEuros)} (${pourcent(l.ecartEstimationPct)})`}</td>
        <td className="text-right">
          {l.classement.length > 0 && (
            <button type="button" className="font-bold underline" aria-expanded={ouvert} onClick={onToggle}>
              {ouvert ? 'Masquer' : `Classement (${l.nbOffres})`}
            </button>
          )}
        </td>
      </tr>
      {ouvert && l.classement.map(c => (
        <tr key={c.entrepriseId} className="text-[var(--tblr-muted)]">
          <td className="pl-4 py-1">{c.rang ?? '—'}</td>
          <td className={c.statut === 'irreguliere' ? 'text-red-700 font-bold' : undefined}>{LIBELLES_STATUT_OFFRE[c.statut]}</td>
          <td>{c.nom}{c.motif ? ` : ${c.motif}` : ''}</td>
          <td />
          <td className="text-right tabular-nums">{euros(c.montantHT)}</td>
          <td colSpan={2} />
        </tr>
      ))}
    </>
  );
}
