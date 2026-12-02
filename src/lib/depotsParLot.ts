// Classement automatique des pièces reçues (remises du portail ou offres hors plateforme) par lot, pour la vue compacte.
// Ordre de confiance : le lot déclaré à la remise, puis celui que le nom du fichier annonce (« Lot 08 », « 08-REVETEMENTS... »,
// titre du lot), puis l'unique lot de l'entreprise. Sans indice, la pièce reste dans « Lot non précisé ».
export interface LotClassable { id: string; lot_number: string; lot_title: string }

export interface PieceClassable {
  /** Lot déclaré (remise du portail). */
  lot_id?: string | null;
  /** Lots visés par l'entreprise ou la pièce (invitation, offre hors plateforme). */
  lots_ids?: string[];
  /** Nom du fichier, chemin éventuel compris. */
  nom?: string | null;
}

export type OrigineLot = 'declare' | 'nom_fichier' | 'entreprise' | 'aucune';

const sansAccent = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const numero = (n: string): number | null => { const m = /\d+/.exec(n); return m ? parseInt(m[0], 10) : null; };

/** Lot annoncé par le nom du fichier, ou null (aussi quand il en annonce plusieurs : mieux vaut ne pas deviner). */
export function lotDuNomDeFichier(nom: string, lots: readonly LotClassable[]): LotClassable | null {
  const n = sansAccent(nom);
  const trouves = new Set<LotClassable>();
  // « Lot 08 », « lot_8 », « lot-08 »
  for (const m of n.matchAll(/\blot[\s_.-]*0*(\d{1,3})(?!\d)/g)) {
    const l = lots.filter(x => numero(x.lot_number) === parseInt(m[1], 10));
    if (l.length === 1) trouves.add(l[0]);
  }
  // « 2419_DPGF_08-REVETEMENTS... » : numéro de lot isolé entre séparateurs, suivi du titre
  if (!trouves.size) {
    for (const l of lots) {
      const num = numero(l.lot_number);
      if (num === null) continue;
      const re = new RegExp(`(?:^|[\\s_.-])0*${num}(?=[\\s_.-][a-z])`);
      const titre = sansAccent(l.lot_title).replace(/[^a-z0-9]+/g, '-').slice(0, 12);
      if (re.test(n) && titre.length >= 5 && n.replace(/[^a-z0-9]+/g, '-').includes(titre)) trouves.add(l);
    }
  }
  // Titre du lot en toutes lettres (au moins 6 caractères significatifs)
  if (!trouves.size) {
    const plat = n.replace(/[^a-z0-9]+/g, ' ');
    for (const l of lots) {
      const titre = sansAccent(l.lot_title).replace(/[^a-z0-9]+/g, ' ').trim();
      if (titre.length >= 6 && plat.includes(titre)) trouves.add(l);
    }
  }
  return trouves.size === 1 ? [...trouves][0] : null;
}

export function lotDeLaPiece(p: PieceClassable, lots: readonly LotClassable[]): { lotId: string | null; origine: OrigineLot } {
  if (p.lot_id && lots.some(l => l.id === p.lot_id)) return { lotId: p.lot_id, origine: 'declare' };
  const parNom = p.nom ? lotDuNomDeFichier(p.nom, lots) : null;
  if (parNom) return { lotId: parNom.id, origine: 'nom_fichier' };
  const visees = (p.lots_ids ?? []).filter(id => lots.some(l => l.id === id));
  if (visees.length === 1) return { lotId: visees[0], origine: 'entreprise' };
  return { lotId: null, origine: 'aucune' };
}

export interface GroupeLot<T> { lotId: string | null; lot: LotClassable | null; lignes: { piece: T; origine: OrigineLot }[] }

/** Pièces rangées lot par lot, dans l'ordre des lots du projet ; « Lot non précisé » en dernier, jamais un groupe vide. */
export function grouperParLot<T>(pieces: readonly T[], lots: readonly LotClassable[], enPiece: (p: T) => PieceClassable): GroupeLot<T>[] {
  const groupes = new Map<string | null, GroupeLot<T>>();
  for (const piece of pieces) {
    const { lotId, origine } = lotDeLaPiece(enPiece(piece), lots);
    if (!groupes.has(lotId)) groupes.set(lotId, { lotId, lot: lots.find(l => l.id === lotId) ?? null, lignes: [] });
    groupes.get(lotId)!.lignes.push({ piece, origine });
  }
  const ordre = new Map(lots.map((l, i) => [l.id, i]));
  return [...groupes.values()].sort((a, b) => (a.lotId === null ? 1 : b.lotId === null ? -1 : (ordre.get(a.lotId) ?? 0) - (ordre.get(b.lotId) ?? 0)));
}
