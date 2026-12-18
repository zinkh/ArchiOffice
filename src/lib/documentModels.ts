// ── Modèles de documents par cabinet (Paramètres > Modèles) ─────────────────
// À la manière des « Modèles » de Zoho Invoice : un cabinet garde plusieurs
// modèles par type de document, l'un marqué par défaut, chacun parti d'une base
// de la galerie (classique, moderne, compact) et réglé ensuite (titre, colonnes,
// blocs, textes, accent).
//
// Le modèle décrit la STRUCTURE d'un type de document. L'identité du cabinet
// (police, logo, couleur, pied de page) reste dans le thème (documentTheme.ts) :
// un modèle ne peut que surcharger la couleur d'accent et le style du tableau.
// L'en-tête (logo sur la première page seulement), le pied de page et la
// pagination « P1|2 » en bas à droite ne sont jamais réglables, ni les mentions
// légales d'une facture.
//
// Module pur (aucun accès au DOM) : le serveur l'importe pour normaliser une
// configuration avant de l'enregistrer, il n'enregistre jamais que sa sortie.
import type { DocumentTheme, StyleTableau } from './documentTheme';

// ── Types et bases ───────────────────────────────────────────────────────────

/** Types de document qui ont des modèles. Les CR de chantier et de réunion viendront ensuite. */
export type TypeModele = 'facture';
export const TYPES_MODELE: readonly TypeModele[] = ['facture'];

export const LIBELLES_TYPE_MODELE: Record<TypeModele, string> = {
  facture: 'Factures',
};

export type BaseModele = 'classique' | 'moderne' | 'compact';
export const BASES_MODELE: readonly BaseModele[] = ['classique', 'moderne', 'compact'];

export const LIBELLES_BASE_MODELE: Record<BaseModele, string> = {
  classique: 'Classique',
  moderne: 'Moderne',
  compact: 'Compact',
};

export const DESCRIPTIONS_BASE_MODELE: Record<BaseModele, string> = {
  classique: 'Entête de tableau gris, destinataire à droite, tous les blocs.',
  moderne: 'Tableau à filets, destinataire à gauche, lignes numérotées, taux de TVA et total en lettres.',
  compact: 'Texte resserré pour tenir sur une page, sans bloc émetteur répété.',
};

export const estTypeModele = (v: unknown): v is TypeModele => TYPES_MODELE.includes(v as TypeModele);
export const estBaseModele = (v: unknown): v is BaseModele => BASES_MODELE.includes(v as BaseModele);

// ── Configuration d'un modèle de facture ─────────────────────────────────────

export type ColonneFactureId = 'numero' | 'designation' | 'quantite' | 'prix_unitaire' | 'tva' | 'total_ht';

/** Colonnes exigées sur une facture (désignation, quantité, prix unitaire HT, total HT) : toujours imprimées. */
export const COLONNES_FACTURE_OBLIGATOIRES: readonly ColonneFactureId[] = ['designation', 'quantite', 'prix_unitaire', 'total_ht'];

export const LIBELLES_COLONNE_FACTURE: Record<ColonneFactureId, string> = {
  numero: 'N°',
  designation: 'Désignation',
  quantite: 'Qté',
  prix_unitaire: 'Prix unitaire HT',
  tva: 'TVA',
  total_ht: 'Total HT',
};

const ORDRE_COLONNES: readonly ColonneFactureId[] = ['numero', 'designation', 'quantite', 'prix_unitaire', 'tva', 'total_ht'];

export interface ColonneFacture {
  id: ColonneFactureId;
  /** Intitulé imprimé ; vide = intitulé par défaut. */
  libelle: string;
  visible: boolean;
}

export type StyleTableauModele = 'theme' | StyleTableau;
export type Densite = 'normale' | 'compacte';

export interface BlocsFacture {
  /** Bloc « Émetteur » sous l'en-tête (identité, adresse, SIRET, TVA du cabinet). */
  emetteur: boolean;
  /** Référence de l'affaire (« 26014-ACO-02 ») à côté du numéro légal. */
  referenceAffaire: boolean;
  /** Avancement par phase d'une facture d'acompte. */
  avancementPhases: boolean;
  /** IBAN et BIC du cabinet. */
  coordonneesBancaires: boolean;
  /** Total TTC écrit en toutes lettres. */
  totalEnLettres: boolean;
}

export interface ConfigFacture {
  /** Titre d'une facture standard. */
  titre: string;
  /** Titre d'une facture d'acompte. */
  titreAcompte: string;
  /** « theme » : le style de tableau choisi dans l'apparence des documents. */
  styleTableau: StyleTableauModele;
  /** Couleur d'accent « #RRGGBB » propre au modèle ; null = celle du thème du cabinet. */
  couleurAccent: string | null;
  densite: Densite;
  /** Côté du bloc destinataire. */
  destinataire: 'gauche' | 'droite';
  /** Colonnes du tableau, dans l'ordre d'impression. */
  colonnes: ColonneFacture[];
  blocs: BlocsFacture;
  /** Texte libre imprimé sous les totaux (« Merci de votre confiance. »). */
  notes: string;
  /** Conditions de paiement : jamais vides, la mention des pénalités de retard est obligatoire. */
  conditions: string;
  /** Pied de page propre au modèle ; vide = celui du cabinet. */
  piedDePageTexte: string;
}

export const TITRE_MAX = 60;
export const LIBELLE_COLONNE_MAX = 30;
export const TEXTE_MAX = 1000;
export const PIED_MAX = 300;
export const NOM_MODELE_MAX = 80;

/** Mentions obligatoires d'une facture entre professionnels (art. L441-9 et L441-10 du Code de commerce). */
export const CONDITIONS_PAR_DEFAUT =
  "En cas de retard de paiement, des pénalités au taux de trois fois le taux d'intérêt légal sont exigibles, " +
  "ainsi qu'une indemnité forfaitaire pour frais de recouvrement de 40 € (art. L441-10 du Code de commerce). " +
  "Pas d'escompte pour paiement anticipé.";

const colonnes = (visibles: readonly ColonneFactureId[]): ColonneFacture[] =>
  ORDRE_COLONNES.map(id => ({ id, libelle: LIBELLES_COLONNE_FACTURE[id], visible: visibles.includes(id) }));

const BASES_FACTURE: Record<BaseModele, ConfigFacture> = {
  classique: {
    titre: 'Facture',
    titreAcompte: "Facture d'acompte",
    styleTableau: 'theme',
    couleurAccent: null,
    densite: 'normale',
    destinataire: 'droite',
    colonnes: colonnes(['designation', 'quantite', 'prix_unitaire', 'total_ht']),
    blocs: { emetteur: true, referenceAffaire: true, avancementPhases: true, coordonneesBancaires: true, totalEnLettres: false },
    notes: '',
    conditions: CONDITIONS_PAR_DEFAUT,
    piedDePageTexte: '',
  },
  moderne: {
    titre: 'Facture',
    titreAcompte: "Facture d'acompte",
    styleTableau: 'filets',
    couleurAccent: null,
    densite: 'normale',
    destinataire: 'gauche',
    colonnes: colonnes(['numero', 'designation', 'quantite', 'prix_unitaire', 'tva', 'total_ht']),
    blocs: { emetteur: false, referenceAffaire: true, avancementPhases: true, coordonneesBancaires: true, totalEnLettres: true },
    notes: 'Merci de votre confiance.',
    conditions: CONDITIONS_PAR_DEFAUT,
    piedDePageTexte: '',
  },
  compact: {
    titre: 'Facture',
    titreAcompte: "Facture d'acompte",
    styleTableau: 'gris',
    couleurAccent: null,
    densite: 'compacte',
    destinataire: 'droite',
    colonnes: colonnes(['designation', 'quantite', 'prix_unitaire', 'total_ht']),
    blocs: { emetteur: false, referenceAffaire: true, avancementPhases: true, coordonneesBancaires: true, totalEnLettres: false },
    notes: '',
    conditions: CONDITIONS_PAR_DEFAUT,
    piedDePageTexte: '',
  },
};

/** Configuration d'une base de la galerie (copie : la modifier ne touche pas la base). */
export function configParDefaut(_type: TypeModele, base: BaseModele = 'classique'): ConfigFacture {
  const b = BASES_FACTURE[base];
  return { ...b, colonnes: b.colonnes.map(c => ({ ...c })), blocs: { ...b.blocs } };
}

// ── Normalisation ────────────────────────────────────────────────────────────

const HEX = /^#[0-9a-fA-F]{6}$/;
const STYLES: readonly StyleTableauModele[] = ['theme', 'gris', 'filets', 'accent'];

/** Texte sur une ligne, sans caractère de contrôle, borné. */
const ligne = (v: unknown, max: number): string | null =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : null;

/** Texte sur plusieurs lignes : retours à la ligne gardés, autres caractères de contrôle retirés, borné. */
const paragraphe = (v: unknown, max: number): string | null =>
  typeof v === 'string'
    ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max)
    : null;

function normaliserColonnes(brut: unknown, repli: ColonneFacture[]): ColonneFacture[] {
  const liste = Array.isArray(brut) ? brut : [];
  const vues = new Set<ColonneFactureId>();
  const resultat: ColonneFacture[] = [];
  for (const item of liste) {
    if (!item || typeof item !== 'object') continue;
    const src = item as Record<string, unknown>;
    const id = src.id as ColonneFactureId;
    if (!ORDRE_COLONNES.includes(id) || vues.has(id)) continue;
    vues.add(id);
    const defaut = repli.find(c => c.id === id)!;
    resultat.push({
      id,
      libelle: ligne(src.libelle, LIBELLE_COLONNE_MAX) || LIBELLES_COLONNE_FACTURE[id],
      visible: COLONNES_FACTURE_OBLIGATOIRES.includes(id) ? true : (typeof src.visible === 'boolean' ? src.visible : defaut.visible),
    });
  }
  // Une colonne absente de la liste reçue garde sa place de repli, à la fin.
  for (const c of repli) if (!vues.has(c.id)) resultat.push({ ...c, visible: COLONNES_FACTURE_OBLIGATOIRES.includes(c.id) || c.visible });
  return resultat;
}

/**
 * Rend une configuration complète et sûre à partir de n'importe quelle valeur :
 * champs absents ou invalides remplacés par ceux de la base, textes bornés,
 * colonnes obligatoires toujours visibles, conditions de paiement jamais vides.
 * Ne lève jamais.
 */
export function normaliserConfig(type: TypeModele, base: BaseModele, brut: unknown): ConfigFacture {
  const d = configParDefaut(type, base);
  const src = (brut && typeof brut === 'object' && !Array.isArray(brut) ? brut : {}) as Record<string, unknown>;
  const blocsSrc = (src.blocs && typeof src.blocs === 'object' ? src.blocs : {}) as Record<string, unknown>;
  const bool = (v: unknown, repli: boolean) => (typeof v === 'boolean' ? v : repli);
  return {
    titre: ligne(src.titre, TITRE_MAX) || d.titre,
    titreAcompte: ligne(src.titreAcompte, TITRE_MAX) || d.titreAcompte,
    styleTableau: STYLES.includes(src.styleTableau as StyleTableauModele) ? (src.styleTableau as StyleTableauModele) : d.styleTableau,
    couleurAccent: typeof src.couleurAccent === 'string' && HEX.test(src.couleurAccent) ? src.couleurAccent.toUpperCase() : null,
    densite: src.densite === 'compacte' || src.densite === 'normale' ? src.densite : d.densite,
    destinataire: src.destinataire === 'gauche' || src.destinataire === 'droite' ? src.destinataire : d.destinataire,
    colonnes: normaliserColonnes(src.colonnes, d.colonnes),
    blocs: {
      emetteur: bool(blocsSrc.emetteur, d.blocs.emetteur),
      referenceAffaire: bool(blocsSrc.referenceAffaire, d.blocs.referenceAffaire),
      avancementPhases: bool(blocsSrc.avancementPhases, d.blocs.avancementPhases),
      coordonneesBancaires: bool(blocsSrc.coordonneesBancaires, d.blocs.coordonneesBancaires),
      totalEnLettres: bool(blocsSrc.totalEnLettres, d.blocs.totalEnLettres),
    },
    notes: paragraphe(src.notes, TEXTE_MAX) ?? d.notes,
    conditions: paragraphe(src.conditions, TEXTE_MAX) || CONDITIONS_PAR_DEFAUT,
    piedDePageTexte: ligne(src.piedDePageTexte, PIED_MAX) ?? d.piedDePageTexte,
  };
}

/** Nom d'un modèle : une ligne, bornée ; null s'il est vide. */
export function normaliserNomModele(brut: unknown): string | null {
  return ligne(brut, NOM_MODELE_MAX) || null;
}

// ── Modèles enregistrés et choix du modèle d'un document ─────────────────────

export interface DocumentModel {
  id: string;
  type: TypeModele;
  nom: string;
  base: BaseModele;
  config: ConfigFacture;
  est_defaut: boolean;
  revision: number;
  created_at?: string;
  updated_at?: string;
}

/** Modèle intégré au code, utilisé quand le cabinet n'a désigné aucun modèle par défaut. */
export const NOM_MODELE_STANDARD = 'Standard';

/**
 * Configuration à appliquer à un document : le modèle qu'il retient s'il existe
 * encore, à défaut le modèle par défaut du cabinet, à défaut le modèle standard.
 */
export function choisirModele(
  modeles: readonly DocumentModel[], type: TypeModele, id?: string | null,
): { modele: DocumentModel | null; config: ConfigFacture } {
  const duType = modeles.filter(m => m.type === type);
  const modele = (id ? duType.find(m => m.id === id) : undefined) ?? duType.find(m => m.est_defaut) ?? null;
  return { modele, config: modele ? normaliserConfig(type, modele.base, modele.config) : configParDefaut(type) };
}

/** Thème du cabinet surchargé par le modèle (couleur d'accent, style du tableau). */
export function themeAvecModele(theme: DocumentTheme, config: Pick<ConfigFacture, 'couleurAccent' | 'styleTableau'>): DocumentTheme {
  return {
    ...theme,
    couleurAccent: config.couleurAccent ?? theme.couleurAccent,
    styleTableau: config.styleTableau === 'theme' ? theme.styleTableau : config.styleTableau,
  };
}

/** Colonnes imprimées, dans l'ordre, avec leur intitulé. */
export function colonnesImprimees(config: ConfigFacture): ColonneFacture[] {
  return config.colonnes.filter(c => c.visible || COLONNES_FACTURE_OBLIGATOIRES.includes(c.id));
}
