// Chapitres de marché subséquent du DQE (`BPUChapitre.msCode`, « Ms1 », « Ms2 »...) reliés à l'émission d'un
// marché subséquent et au plafond de l'accord-cadre (onglet RDT). Fonctions pures, sans écran ni réseau.
//
// Le DQE dit CE QUE le maître d'œuvre prévoit de commander sous chaque code ; l'accord-cadre dit à quels PRIX
// (l'offre figée) et jusqu'à quel plafond. On propose donc des lignes de commande aux prix du bordereau, et
// jamais au prix du DQE : un subséquent ne peut pas dépasser le prix du bordereau (`validerLignesCommande`).
import type { Lot } from '../types/dpgf';
import type { BPULot } from '../types/bpu';
import { lotDuMarche, totalLignes, type ArticleBordereau, type LigneCommande } from './accordCadre';

/** Une ligne chiffrable du DQE rangée sous un code de marché subséquent. */
export interface LigneDqe {
  id: string;
  numero: string;
  designation: string;
  unite: string;
  quantite: number;
  prixUnitaire: number;
}

/** « Ms 1 », « ms1 » et « MS1 » désignent le même marché. */
export const normaliserCodeMs = (code: string | null | undefined): string => (code ?? '').replace(/\s+/g, '').toLowerCase();

const normaliserTexte = (s: string | null | undefined): string =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const normaliserNumero = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, '').toLowerCase();

/** Les lots du DQE concernés : celui du marché, ou tous quand le marché n'a pas de numéro de lot. */
function lotsConcernes(lots: BPULot[] | undefined, lotNumero?: string | null): BPULot[] {
  if (!lots?.length) return [];
  if (!lotNumero) return lots;
  const lot = lotDuMarche(lots as unknown as Lot[], lotNumero) as BPULot | undefined;
  return lot ? [lot] : [];
}

type LignesBpu = BPULot['chapitres'][number]['lignes'];

/** Les feuilles chiffrables d'un chapitre (un article à sous-articles porte la somme des siens : on prend les enfants). */
function feuilles(lignes: LignesBpu): LigneDqe[] {
  const sortie: LigneDqe[] = [];
  const parcourir = (liste: LignesBpu) => {
    for (const l of liste) {
      if (l.children?.length) { parcourir(l.children); continue; }
      if (l.type === 'titre' || l.pourMemoire) continue;
      const quantite = Number(l.quantite);
      if (!Number.isFinite(quantite) || quantite <= 0) continue;
      sortie.push({
        id: l.id, numero: l.numero ?? '', designation: l.designation ?? '', unite: l.unite ?? '',
        quantite, prixUnitaire: Number(l.prixUnitaire) || 0,
      });
    }
  };
  parcourir(lignes);
  return sortie;
}

export interface CodeMsDuDqe {
  /** Le code tel qu'écrit dans le DQE (« Ms1 »). */
  code: string;
  lignes: LigneDqe[];
}

/**
 * Les marchés subséquents prévus au DQE : un groupe par code, dans l'ordre d'apparition, les chapitres d'un même
 * code (dans plusieurs lots) réunis. Un chapitre sans code relève de l'accord-cadre et n'est jamais listé.
 */
export function codesMsDuDqe(lots: BPULot[] | undefined, lotNumero?: string | null): CodeMsDuDqe[] {
  const parCle = new Map<string, CodeMsDuDqe>();
  for (const lot of lotsConcernes(lots, lotNumero)) {
    for (const chapitre of lot.chapitres) {
      const cle = normaliserCodeMs(chapitre.msCode);
      if (!cle || chapitre.cctpOnly) continue;
      const groupe = parCle.get(cle) ?? { code: (chapitre.msCode ?? '').trim(), lignes: [] };
      groupe.lignes.push(...feuilles(chapitre.lignes));
      parCle.set(cle, groupe);
    }
  }
  return [...parCle.values()];
}

export interface PropositionMs {
  /** Lignes de commande prêtes pour le dialogue, aux prix du bordereau, quantités d'un même article additionnées. */
  lignes: LigneCommande[];
  /** Lignes du DQE qu'aucun article du bordereau ne reçoit (écartées quand le bordereau est figé). */
  nonRapprochees: LigneDqe[];
  /** Lignes dont le prix du DQE diffère du prix du bordereau : c'est le bordereau qui est retenu. */
  prixDifferents: Array<{ ligne: LigneDqe; prixBordereau: number }>;
  totalHT: number;
}

/**
 * Compose les lignes d'un marché subséquent depuis ses lignes de DQE. Rapprochement article par article :
 * même identifiant, puis même numéro, puis même désignation. Sans bordereau figé (`libre`), une ligne sans
 * article garde son prix du DQE ; avec, elle est écartée et signalée.
 */
export function proposerLignesMs(
  articles: readonly ArticleBordereau[], lignesDqe: readonly LigneDqe[], options: { libre: boolean },
): PropositionMs {
  const parId = new Map(articles.map(a => [a.articleId, a]));
  const parNumero = new Map<string, ArticleBordereau>();
  const parDesignation = new Map<string, ArticleBordereau>();
  for (const a of articles) {
    const n = normaliserNumero(a.numero);
    if (n && !parNumero.has(n)) parNumero.set(n, a);
    const d = normaliserTexte(a.designation);
    if (d && !parDesignation.has(d)) parDesignation.set(d, a);
  }

  const lignes = new Map<string, LigneCommande>();
  const nonRapprochees: LigneDqe[] = [];
  const prixDifferents: PropositionMs['prixDifferents'] = [];
  let libres = 0;

  for (const l of lignesDqe) {
    const article = parId.get(l.id) ?? parNumero.get(normaliserNumero(l.numero)) ?? parDesignation.get(normaliserTexte(l.designation));
    if (article) {
      const existante = lignes.get(article.articleId);
      if (existante) existante.quantite = Math.round((existante.quantite + l.quantite) * 100) / 100;
      else lignes.set(article.articleId, {
        articleId: article.articleId, refBpu: article.numero, designation: article.designation, unite: article.unite,
        quantite: l.quantite, prixUnitaire: article.prixUnitaire,
      });
      if (l.prixUnitaire && Math.abs(l.prixUnitaire - article.prixUnitaire) > 0.005) prixDifferents.push({ ligne: l, prixBordereau: article.prixUnitaire });
    } else if (options.libre) {
      lignes.set(`libre-${libres++}`, { designation: l.designation, unite: l.unite, quantite: l.quantite, prixUnitaire: l.prixUnitaire });
    } else {
      nonRapprochees.push(l);
    }
  }

  const resultat = [...lignes.values()];
  return { lignes: resultat, nonRapprochees, prixDifferents, totalHT: totalLignes(resultat) };
}

export type PositionPlafond = 'sans_plafond' | 'dans_le_reste' | 'depasse_le_reste';

/** Le total prévu au DQE pour un code, face au reste disponible sous le maximum de l'accord-cadre. */
export function positionPlafond(totalHT: number, resteMaxiHT: number | null): PositionPlafond {
  if (resteMaxiHT === null) return 'sans_plafond';
  return totalHT > resteMaxiHT + 0.005 ? 'depasse_le_reste' : 'dans_le_reste';
}
