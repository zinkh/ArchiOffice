// ── Titulaires d'un accord-cadre : listing et contrôle d'une offre (module ACT) ───────────────────────────
// Logique pure, partagée par l'écran et le serveur (testée dans __tests__/accordCadreTitulaires.test.ts).
//
// Le listing des attributaires d'un accord-cadre (entreprise, SIRET, lot, secteur géographique) sert à contrôler
// qu'une entreprise qui remet une offre dans le cadre d'un marché subséquent y a bien droit :
//  - rapprochement par SIRET d'abord (fiable), puis par nom normalisé ;
//  - verdict : titulaire, non titulaire du lot, hors secteur, entreprise inconnue du listing.
// Le contrôle ne décide jamais seul : il PRÉREMPLIT un signalement que l'architecte peut lever par écrit.
import { normaliserSiret as chiffresSiret } from './qualifications';

export interface TitulaireListing {
  id?: string;
  entreprise_nom: string;
  /** 14 chiffres, ou vide quand le listing ne le donne pas. */
  siret?: string | null;
  /** Lot normalisé (« 5 » pour « Lot 05 »). */
  lot: string;
  /** Secteur géographique normalisé (« LN10 »), vide = tous les secteurs. */
  secteur?: string | null;
  contact_id?: string | null;
}

// ── Normalisation ────────────────────────────────────────────────────────────────────────────────────────

const FORMES_JURIDIQUES = new Set([
  'sarl', 'sas', 'sasu', 'eurl', 'sa', 'snc', 'sci', 'scop', 'selarl', 'ets', 'etablissements', 'etablissement', 'ste', 'societe',
]);

const sansAccents = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Nom comparable : minuscules, sans accents, ponctuation ni forme juridique (« S.A.R.L. Dupont & Fils » = « dupont et fils »). */
export function normaliserNom(nom: string | null | undefined): string {
  const jetons = sansAccents(String(nom ?? '').toLowerCase())
    .replace(/&/g, ' et ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
  // « S.A.R.L. » devient trois jetons d'une lettre : on les recolle avant de retirer la forme juridique.
  const recolles: string[] = [];
  for (let i = 0; i < jetons.length; i++) {
    if (jetons[i].length === 1 && i + 1 < jetons.length && jetons[i + 1].length === 1) {
      let j = i;
      let s = '';
      while (j < jetons.length && jetons[j].length === 1) { s += jetons[j]; j++; }
      recolles.push(s);
      i = j - 1;
    } else recolles.push(jetons[i]);
  }
  const utiles = recolles.filter(j => !FORMES_JURIDIQUES.has(j));
  return (utiles.length ? utiles : recolles).join(' ');
}

/** SIRET à 14 chiffres, sinon chaîne vide (un SIREN seul ne distingue pas les établissements). */
export function siretExploitable(s: string | null | undefined): string {
  const chiffres = chiffresSiret(s);
  return chiffres.length === 14 ? chiffres : '';
}

/** « Lot 05 », « 5 », « 05 - Plâtrerie » donnent tous « 5 » ; un lot sans numéro garde son texte normalisé (« vrd »). */
export function normaliserLot(s: string | null | undefined): string {
  const texte = sansAccents(String(s ?? '').toLowerCase()).trim();
  const m = /\d+/.exec(texte);
  if (m) return String(parseInt(m[0], 10));
  return texte.replace(/^lot\s*/, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** « ln 10 », « LN-10 » donnent « LN10 ». */
export function normaliserSecteur(s: string | null | undefined): string {
  return sansAccents(String(s ?? '')).toUpperCase().replace(/[^A-Z0-9]+/g, '');
}

// ── Lecture d'un listing (CSV ou classeur déjà converti en tableau de lignes) ───────────────────────────

export interface LigneListingLue {
  entreprise_nom: string;
  siret: string;
  lot: string;
  secteur: string;
  /** Ligne du fichier (1 = première ligne), pour situer une anomalie. */
  ligne: number;
}

export interface ListingLu {
  titulaires: LigneListingLue[];
  /** Anomalies listées pour que l'aperçu les montre : rien n'est corrigé ni supprimé en silence. */
  anomalies: { ligne: number; message: string }[];
  /** Colonnes reconnues (libellé d'origine), pour confirmer la lecture à l'écran. */
  colonnes: { entreprise?: string; siret?: string; lot?: string; secteur?: string };
}

const ALIAS_ENTREPRISE = ['entreprise', 'raisonsociale', 'societe', 'attributaire', 'titulaire', 'nom', 'denomination'];
const ALIAS_SIRET = ['siret', 'nsiret', 'numerosiret', 'siren'];
const ALIAS_LOT = ['lot', 'lots', 'numerolot', 'nlot'];
const ALIAS_SECTEUR = ['secteur', 'secteurs', 'secteurgeographique', 'zone', 'zonegeographique'];

const cle = (s: unknown) => sansAccents(String(s ?? '').toLowerCase()).replace(/[^a-z0-9]/g, '');

/** Découpe une cellule qui porte plusieurs valeurs (« 1, 2 et 5 », « LN10 ; LN20 »). */
export function decouperValeurs(cellule: unknown): string[] {
  return String(cellule ?? '')
    .split(/[;,/\n]|\s+et\s+|\s+&\s+/i)
    .map(v => v.trim())
    .filter(Boolean);
}

/**
 * Lit un listing. `lignes` : tableau de lignes de cellules (une feuille de classeur ou un CSV déjà découpé).
 * L'en-tête est cherché dans les 15 premières lignes. Une ligne à plusieurs lots ou plusieurs secteurs devient une
 * ligne par couple (lot, secteur) ; un secteur vide veut dire « tous les secteurs ».
 */
export function lireListing(lignes: unknown[][]): ListingLu {
  let entete = -1;
  let index = { entreprise: -1, siret: -1, lot: -1, secteur: -1 };
  for (let i = 0; i < Math.min(lignes.length, 15); i++) {
    const cles = (lignes[i] ?? []).map(cle);
    const trouver = (alias: string[]) => cles.findIndex(c => alias.includes(c));
    const candidat = { entreprise: trouver(ALIAS_ENTREPRISE), siret: trouver(ALIAS_SIRET), lot: trouver(ALIAS_LOT), secteur: trouver(ALIAS_SECTEUR) };
    if (candidat.entreprise >= 0 && candidat.lot >= 0) { entete = i; index = candidat; break; }
  }
  if (entete < 0) {
    return {
      titulaires: [], colonnes: {},
      anomalies: [{ ligne: 1, message: 'En-tête introuvable : le fichier doit comporter au moins les colonnes « Entreprise » et « Lot ».' }],
    };
  }
  const libelle = (n: number) => (n >= 0 ? String(lignes[entete][n] ?? '').trim() : undefined);
  const resultat: ListingLu = {
    titulaires: [], anomalies: [],
    colonnes: { entreprise: libelle(index.entreprise), siret: libelle(index.siret), lot: libelle(index.lot), secteur: libelle(index.secteur) },
  };
  const vus = new Set<string>();
  for (let i = entete + 1; i < lignes.length; i++) {
    const cellules = lignes[i] ?? [];
    if (cellules.every(c => String(c ?? '').trim() === '')) continue;
    const nom = String(cellules[index.entreprise] ?? '').trim();
    const numeroLigne = i + 1;
    if (!nom) { resultat.anomalies.push({ ligne: numeroLigne, message: 'Entreprise manquante : ligne ignorée.' }); continue; }
    const brutSiret = index.siret >= 0 ? String(cellules[index.siret] ?? '') : '';
    const siret = siretExploitable(brutSiret);
    if (chiffresSiret(brutSiret) && !siret) {
      resultat.anomalies.push({ ligne: numeroLigne, message: `SIRET « ${brutSiret.trim()} » invalide (14 chiffres attendus) : rapprochement par le nom seulement.` });
    }
    const lots = decouperValeurs(cellules[index.lot]).map(normaliserLot).filter(Boolean);
    if (!lots.length) { resultat.anomalies.push({ ligne: numeroLigne, message: `Lot manquant pour « ${nom} » : ligne ignorée.` }); continue; }
    const secteurs = index.secteur >= 0 ? decouperValeurs(cellules[index.secteur]).map(normaliserSecteur).filter(Boolean) : [];
    for (const lot of lots) {
      for (const secteur of secteurs.length ? secteurs : ['']) {
        const empreinte = `${siret || normaliserNom(nom)}|${lot}|${secteur}`;
        if (vus.has(empreinte)) {
          resultat.anomalies.push({ ligne: numeroLigne, message: `Doublon (« ${nom} », lot ${lot}${secteur ? `, ${secteur}` : ''}) : ignoré.` });
          continue;
        }
        vus.add(empreinte);
        resultat.titulaires.push({ entreprise_nom: nom, siret, lot, secteur, ligne: numeroLigne });
      }
    }
  }
  return resultat;
}

// ── Contrôle d'une offre ─────────────────────────────────────────────────────────────────────────────────

export type VerdictTitulaire =
  | { statut: 'titulaire'; via: 'siret' | 'nom'; titulaire: TitulaireListing }
  | { statut: 'non_titulaire_lot'; via: 'siret' | 'nom'; lotsDeLEntreprise: string[] }
  | { statut: 'hors_secteur'; via: 'siret' | 'nom'; secteursDeLEntreprise: string[] }
  | { statut: 'entreprise_inconnue' }
  | { statut: 'sans_listing' };

export interface ContexteControle {
  listing: TitulaireListing[];
  entreprise: { nom: string; siret?: string | null };
  /** Lot de l'offre (numéro ou intitulé, normalisé ici). */
  lot: string;
  /** Secteur de la consultation (« LN10 »), vide : pas de contrôle de secteur. */
  secteur?: string | null;
}

/** Entrées du listing qui désignent l'entreprise : le SIRET l'emporte, le nom ne sert que sans SIRET décisif. */
function entreesEntreprise(listing: TitulaireListing[], nom: string, siret: string): { entrees: TitulaireListing[]; via: 'siret' | 'nom' } {
  if (siret) {
    const parSiret = listing.filter(t => siretExploitable(t.siret) === siret);
    if (parSiret.length) return { entrees: parSiret, via: 'siret' };
  }
  const n = normaliserNom(nom);
  if (!n) return { entrees: [], via: 'nom' };
  const parNom = listing.filter(t => {
    // Deux SIRET différents désignent deux établissements distincts : le nom ne les rapproche pas.
    const sirets = siretExploitable(t.siret);
    if (siret && sirets && sirets !== siret) return false;
    return normaliserNom(t.entreprise_nom) === n;
  });
  return { entrees: parNom, via: 'nom' };
}

export function controlerTitulaire(ctx: ContexteControle): VerdictTitulaire {
  if (!ctx.listing.length) return { statut: 'sans_listing' };
  const siret = siretExploitable(ctx.entreprise.siret);
  const { entrees, via } = entreesEntreprise(ctx.listing, ctx.entreprise.nom, siret);
  if (!entrees.length) return { statut: 'entreprise_inconnue' };
  const lot = normaliserLot(ctx.lot);
  const duLot = entrees.filter(t => normaliserLot(t.lot) === lot);
  if (!duLot.length) {
    const lots = [...new Set(entrees.map(t => normaliserLot(t.lot)))].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
    return { statut: 'non_titulaire_lot', via, lotsDeLEntreprise: lots };
  }
  const secteur = normaliserSecteur(ctx.secteur);
  if (secteur) {
    const dansLeSecteur = duLot.find(t => !normaliserSecteur(t.secteur) || normaliserSecteur(t.secteur) === secteur);
    if (!dansLeSecteur) {
      const secteurs = [...new Set(duLot.map(t => normaliserSecteur(t.secteur)).filter(Boolean))].sort();
      return { statut: 'hors_secteur', via, secteursDeLEntreprise: secteurs };
    }
    return { statut: 'titulaire', via, titulaire: dansLeSecteur };
  }
  return { statut: 'titulaire', via, titulaire: duLot[0] };
}

/** Motif prérempli d'un signalement (l'architecte peut le modifier avant de le lever ou de le garder). */
export function motifVerdict(v: VerdictTitulaire, ctx: { lotLibelle: string; secteur?: string | null; accordCadre?: string }): string | null {
  const ac = ctx.accordCadre ? ` de l'accord-cadre « ${ctx.accordCadre} »` : " de l'accord-cadre";
  switch (v.statut) {
    case 'titulaire':
    case 'sans_listing':
      return null;
    case 'non_titulaire_lot':
      return `Offre irrégulière, non titulaire : l'entreprise n'est pas titulaire du ${ctx.lotLibelle}${ac}`
        + (v.lotsDeLEntreprise.length ? ` (titulaire des lots ${v.lotsDeLEntreprise.join(', ')}).` : '.');
    case 'hors_secteur':
      return `Offre irrégulière, hors secteur : l'entreprise est titulaire du ${ctx.lotLibelle}${ac} mais hors du secteur ${normaliserSecteur(ctx.secteur)}`
        + (v.secteursDeLEntreprise.length ? ` (secteur${v.secteursDeLEntreprise.length > 1 ? 's' : ''} ${v.secteursDeLEntreprise.join(', ')}).` : '.');
    case 'entreprise_inconnue':
      return `Offre irrégulière, non titulaire : l'entreprise n'est pas titulaire${ac}.`;
  }
}

/** Code d'irrégularité correspondant à un verdict bloquant, ou null. */
export function codeVerdict(v: VerdictTitulaire): 'non_titulaire' | 'hors_secteur' | null {
  if (v.statut === 'non_titulaire_lot' || v.statut === 'entreprise_inconnue') return 'non_titulaire';
  if (v.statut === 'hors_secteur') return 'hors_secteur';
  return null;
}
