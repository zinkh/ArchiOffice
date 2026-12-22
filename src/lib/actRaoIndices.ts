// Indices du rapport d'analyse des offres (ACT, F5) : numérotation A, B, C... et comparaison de deux indices.
//
// Règle : le RAO de travail est UN SEUL, modifié en place. Un nouvel indice n'existe qu'à la DIFFUSION : le serveur fige alors
// le récapitulatif (`construireRecapitulatif`, source unique) dans `act_rao_indices`, en ajout seul. La comparaison est une
// lecture seule de deux instantanés (ou d'un instantané et du RAO de travail), jamais une écriture.
import {
  LIBELLES_STATUT_LOT, LIBELLES_STATUT_OFFRE, type LigneClassementRecap, type LigneRecapitulatif, type Recapitulatif,
} from './actRecapitulatif';

export const INDICES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Indice suivant : le plus élevé déjà diffusé + 1 (A pour le premier). Null si l'alphabet est épuisé. */
export function prochainIndice(existants: string[]): string | null {
  const rangs = existants.map(i => INDICES.indexOf(String(i).toUpperCase())).filter(n => n >= 0);
  const suivant = (rangs.length ? Math.max(...rangs) : -1) + 1;
  return suivant < INDICES.length ? INDICES[suivant] : null;
}

export interface ChangementRao {
  portee: 'lot' | 'offre' | 'total';
  lotId?: string;
  lot?: string;
  entreprise?: string;
  champ: string;
  avant: string;
  apres: string;
}

export interface ComparaisonRao {
  identique: boolean;
  changements: ChangementRao[];
}

const euros = (n: number | null | undefined) =>
  n == null ? 'aucun' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n).replace(/[\u202f\u00a0]/g, '\u00a0');
const rang = (r: number | null) => (r == null ? 'hors classement' : r === 1 ? '1er' : `${r}e`);

function retenue(l: LigneRecapitulatif): string {
  return l.retenue ? `${l.retenue.nom}, ${euros(l.retenue.montantHT)}` : 'aucune';
}

function comparerOffre(
  l: LigneRecapitulatif, a: LigneClassementRecap | undefined, b: LigneClassementRecap | undefined, sortie: ChangementRao[],
) {
  const base = { portee: 'offre' as const, lotId: l.lotId, lot: l.lot, entreprise: (b ?? a)!.nom };
  if (!a) { sortie.push({ ...base, champ: 'Offre', avant: 'absente', apres: `présente, ${euros(b!.montantHT)}` }); return; }
  if (!b) { sortie.push({ ...base, champ: 'Offre', avant: `présente, ${euros(a.montantHT)}`, apres: 'absente' }); return; }
  if (a.montantHT !== b.montantHT) sortie.push({ ...base, champ: 'Montant HT', avant: euros(a.montantHT), apres: euros(b.montantHT) });
  if (a.statut !== b.statut) sortie.push({ ...base, champ: 'Statut', avant: LIBELLES_STATUT_OFFRE[a.statut], apres: LIBELLES_STATUT_OFFRE[b.statut] });
  if (a.rang !== b.rang) sortie.push({ ...base, champ: 'Rang', avant: rang(a.rang), apres: rang(b.rang) });
  if ((a.motif ?? '') !== (b.motif ?? '')) sortie.push({ ...base, champ: 'Motif', avant: a.motif || 'aucun', apres: b.motif || 'aucun' });
}

/** Différences entre deux récapitulatifs (lecture seule). `avant` est l'indice le plus ancien. */
export function comparerRecapitulatifs(avant: Recapitulatif, apres: Recapitulatif): ComparaisonRao {
  const changements: ChangementRao[] = [];
  const lotsAvant = new Map(avant.lignes.map(l => [l.lotId, l]));
  const lotsApres = new Map(apres.lignes.map(l => [l.lotId, l]));

  for (const [id, b] of lotsApres) {
    const a = lotsAvant.get(id);
    const base = { portee: 'lot' as const, lotId: id, lot: b.lot };
    if (!a) { changements.push({ ...base, champ: 'Lot', avant: 'absent', apres: 'présent' }); continue; }
    if (a.statut !== b.statut) changements.push({ ...base, champ: 'Statut du lot', avant: LIBELLES_STATUT_LOT[a.statut], apres: LIBELLES_STATUT_LOT[b.statut] });
    if (retenue(a) !== retenue(b)) changements.push({ ...base, champ: 'Offre retenue', avant: retenue(a), apres: retenue(b) });
    if (a.estimationHT !== b.estimationHT) changements.push({ ...base, champ: 'Estimation HT', avant: euros(a.estimationHT), apres: euros(b.estimationHT) });
    const classA = new Map(a.classement.map(c => [c.entrepriseId, c]));
    const classB = new Map(b.classement.map(c => [c.entrepriseId, c]));
    for (const idEntreprise of new Set([...classA.keys(), ...classB.keys()])) {
      comparerOffre(b, classA.get(idEntreprise), classB.get(idEntreprise), changements);
    }
  }
  for (const [id, a] of lotsAvant) {
    if (!lotsApres.has(id)) changements.push({ portee: 'lot', lotId: id, lot: a.lot, champ: 'Lot', avant: 'présent', apres: 'absent' });
  }

  if (avant.lotsAttribues !== apres.lotsAttribues) {
    changements.push({ portee: 'total', champ: 'Lots attribués', avant: String(avant.lotsAttribues), apres: String(apres.lotsAttribues) });
  }
  if (avant.totalRetenuHT !== apres.totalRetenuHT) {
    changements.push({ portee: 'total', champ: 'Total retenu HT', avant: euros(avant.totalRetenuHT), apres: euros(apres.totalRetenuHT) });
  }
  if (avant.totalRetenuTTC !== apres.totalRetenuTTC) {
    changements.push({ portee: 'total', champ: 'Total retenu TTC', avant: euros(avant.totalRetenuTTC), apres: euros(apres.totalRetenuTTC) });
  }
  return { identique: changements.length === 0, changements };
}
