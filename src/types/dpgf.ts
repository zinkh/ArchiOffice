// ── DPGF, et le découpage commun aux quatre documents ────────────────────────
// Le CCTP travaille sur cet arbre, et les types du BPU/DQE l'étendent : ce qui
// est défini ici vaut donc pour les quatre documents.

/** Bâtiment d'une opération qui en compte plusieurs. */
export interface Batiment {
  id: string;
  code: string;      // « A », « B1 »
  libelle: string;
  ordre: number;
}

/** Phase d'une opération menée en plusieurs temps. */
export interface PhaseOperation {
  id: string;
  code: string;      // « PH1 »
  libelle: string;
  ordre: number;
}

/**
 * Bâtiments et phases sont un REGISTRE au niveau du document plus un attribut
 * hérité vers le bas (lot > chapitre > article), et non deux niveaux d'arbre
 * supplémentaires — même parti que les tranches du BPU, et pour la même
 * raison : deux niveaux de plus obligeraient à toucher FlatRow, rowKey,
 * MAX_ARTICLE_DEPTH et la passe d'aplatissement, c'est-à-dire le code partagé
 * par les trois éditeurs en production.
 *
 * L'héritage règle aussi le cas réel : un lot entier appartient souvent au
 * bâtiment A, avec quelques articles au bâtiment B. On pose l'attribut haut et
 * on ne surcharge que les exceptions, au lieu de le répéter article par article.
 *
 * Tout est OPTIONNEL : des DPGF et des BPU sont déjà enregistrés sans ces
 * champs (le document est un blob JSON), et les relire ne doit pas planter.
 * `decoupageDe()` plus bas rend les valeurs sûres.
 */
export interface DecoupageDocument {
  /** Coché, l'opération compte plusieurs bâtiments : colonnes et sélecteurs apparaissent. */
  multiBatiments?: boolean;
  /** Idem pour les phases. */
  multiPhases?: boolean;
  batiments?: Batiment[];
  phases?: PhaseOperation[];
}

/** Attributs de découpage portés par un lot, un chapitre ou un article. */
export interface DecoupageNoeud {
  batimentId?: string;
  /**
   * Bâtiments d'un lot ou d'un chapitre SANS article (prescriptions générales) :
   * un article les porte par `quantitesBatiments`, un nœud vide n'a pas où le
   * faire. Absent ou vide : l'ancien `batimentId`, puis aucun (vaut pour tous).
   */
  batimentsIds?: string[];
  phaseId?: string;
}

/**
 * Une ligne du métré d'un article (« Façade Est », « Déduction baie vitrée »). La quantité de l'article
 * en est la somme. `expression` garde ce qui a été saisi (« 10 », « =4*5 ») pour que le calcul reste
 * visible ; `quantite` en est la valeur. Une ligne d'une ventilation d'avant n'a pas d'`expression` :
 * sa `quantite` fait foi. `batimentId`, `phaseId`, `niveau`, `local` et `note` viennent de cette
 * ventilation (par zone ou local) et ne sont jamais effacés.
 */
export interface QuantiteDetail {
  id: string;
  /** Libellé libre ; à défaut, niveau et local d'une ventilation d'avant. */
  libelle?: string;
  /** Valeur ou calcul saisi (« 10 », « =4*5 », « -2,4 ») ; la déduction est une valeur négative. */
  expression?: string;
  batimentId?: string;
  phaseId?: string;
  niveau?: string;
  local?: string;
  quantite: number;
  note?: string;
  /** Ligne reprise d'une mesure sur plan (src/lib/metreLiaison.ts) ; `valeur` est celle reprise. */
  mesure?: { posteId: string; pageId: string; valeur: number };
}

/**
 * Illustration d'un article de CCTP (photo de l'existant, détail, plan).
 * Le fichier est un document de l'affaire (catégorie « CCTP - illustrations ») :
 * l'article n'en garde que la référence, pas les octets.
 */
export interface FicheTechnique {
  id: string;
  /** documents.id, pour retrouver la pièce dans l'onglet Documents. */
  documentId?: string;
  /** Référence de stockage, ouverte par URL signée. */
  fileUrl: string;
  nom: string;
  /**
   * Marques à ne pas citer : l'IA décrit le produit par ses performances (« ou équivalent ») au lieu de
   * reprendre marque, fabricant ou référence commerciale de la fiche, et l'export ne donne pas son nom de fichier.
   */
  anonymiser?: boolean;
}

export interface ImageArticle {
  id: string;
  /** documents.id, pour retrouver la pièce dans l'onglet Documents. */
  documentId?: string;
  /** Référence de stockage, lue par URL signée (SignedImage). */
  fileUrl: string;
  legende: string;
}

/**
 * Nature d'un article au sens du règlement de la consultation. Une PSE
 * (prestation supplémentaire éventuelle), une option ou une variante n'entre
 * jamais dans le montant de l'offre de base : les totaux sont des réductions
 * filtrées sur ce champ, et non un arbre parallèle. Absent : 'base'.
 */
export type NatureArticle = 'base' | 'pse' | 'variante' | 'option';
/** Natures comptées à part du total de base. */
export type NatureHorsBase = Exclude<NatureArticle, 'base'>;
export const NATURES_HORS_BASE: NatureHorsBase[] = ['pse', 'option', 'variante'];

/**
 * État de rédaction d'un lot, d'un chapitre ou d'un article du CCTP, visible par
 * l'équipe et lu par les agents : `incomplet` (texte ou données à compléter) ou
 * `en_cours` (quelqu'un, ou un agent, est en train de l'éditer : on n'y touche
 * pas). Absent : rien à signaler. Jamais déduit, toujours posé par une personne
 * ou un agent, avec son auteur et sa date.
 */
export type StatutRedaction = 'incomplet' | 'en_cours';

export interface MarqueurRedaction {
  statut: StatutRedaction;
  /** Nom de la personne, ou « Agent IA » pour un agent. */
  par?: string;
  /** Date ISO de la pose. */
  le?: string;
  /** Précision libre : ce qui manque, ce qui est en cours. */
  note?: string;
}

export interface MarquableNoeud {
  marqueur?: MarqueurRedaction;
}

/**
 * Dernière modification du contenu d'un lot, d'un chapitre ou d'un article (texte, désignation, quantité,
 * prix...). Posée par `estamperModifications` (src/lib/modifications.ts) : le serveur fait foi, à l'enregistrement,
 * avec SA date et le nom de la personne connectée (« Agent IA » pour un agent). Jamais saisie ni exposée aux
 * confrères. Absente d'un élément jamais modifié depuis la mise en place : l'indicateur n'affiche alors rien.
 */
export interface ModifiableNoeud {
  /** Date ISO de la dernière modification. */
  modifieLe?: string;
  /** Nom de la personne (ou « Agent IA ») qui l'a faite. */
  modifiePar?: string;
}

export interface Ligne extends DecoupageNoeud, MarquableNoeud, ModifiableNoeud {
  /** Quantités propres à chaque bâtiment ; une table vide signifie sans affectation. */
  quantitesBatiments?: Record<string, number>;
  id: string;
  numero: string;
  designation: string;
  unite: string;
  quantite: number;
  prixUnitaire: number;
  prixTotal: number;
  articleCctpId?: string;
  /**
   * Provenance : articles_type.id, quand l'article vient de la bibliothèque
   * d'ouvrages. Porté ici et non sur le seul BPULigne parce que c'est ce fil
   * qui referme la boucle des prix : sans lui, un bordereau chiffré renvoyé
   * par une entreprise ne se rattache à aucun article de la bibliothèque et
   * son prix ne peut pas y remonter. Il sert aussi à signaler dans le DPGF et
   * le CCTP les articles issus du fonds du cabinet.
   */
  articleTypeId?: string;
  /**
   * Où l'ouvrage se situe : une pièce (« Chambre 2 »), un ouvrage (« Toiture
   * terrasse ») ou un niveau. Texte libre à dessein — la nomenclature des
   * locaux varie d'une opération à l'autre, et l'imposer par une liste fermée
   * ferait ressaisir chaque projet dans un vocabulaire qui n'est pas le sien.
   */
  localisation?: string;
  /** Illustrations du CCTP ; imprimées sous le texte de l'article. */
  images?: ImageArticle[];
  /** Fiches techniques du poste (documents de l'affaire) ; leurs noms sont rappelés dans l'export du CCTP. */
  fichesTechniques?: FicheTechnique[];
  /**
   * Moteur qui a proposé l'article (« Générer le CCTP » : IA de la plateforme
   * ou Nomic). Repère de provenance comme `articleTypeId` : un texte rédigé
   * par une IA reste signalé tant que personne ne l'a relu et assumé.
   */
  genereParIa?: 'llm' | 'nomic';
  /** Quand elle existe, la quantité de la ligne est la somme de ces postes (le métré). */
  quantiteDetails?: QuantiteDetail[];
  /**
   * Quantité suivie : l'article reprend la quantité d'un autre (`sourceId`, un `Ligne.id`) multipliée par le
   * `coefficient` (1 si absent). Sa quantité ne se saisit plus, `propagerLiens` (src/lib/quantitesLiees.ts) la
   * recalcule à chaque enregistrement. Un seul sens : la source ne porte rien.
   */
  quantiteLiee?: { sourceId: string; coefficient?: number };
  /**
   * Formule tapée dans la case quantité (« =10+20 »), gardée pour la réafficher à la modification.
   * Elle ne vaut que tant qu'elle donne encore `quantite` (voir `formuleCourante`, src/lib/quantites.ts).
   */
  quantiteFormule?: string;
  /**
   * « PM » (pour mémoire) : l'article est décrit mais son prix n'est pas
   * compté. Se saisit en tapant « PM » dans le prix ; prix unitaire et total
   * restent à 0.
   */
  pourMemoire?: boolean;
  /**
   * Taux de marge de l'article, en % du prix de base (`prixUnitaire`, `prixTotal`) : le prix final est
   * `prix x (1 + taux / 100)`. Les prix enregistrés restent toujours HORS marge ; la marge n'existe que
   * dans l'affichage et les exports, par `appliquerMarge` (src/lib/marge.ts). Absent : pas de marge.
   * Jamais partagé avec les confrères (absent de la liste blanche de `documentView.ts`).
   */
  tauxMarge?: number;
  /**
   * Nature de la prestation. Absent ou 'base' : comptée au total. `pse`,
   * `option` et `variante` sont chiffrées mais comptées à part, jamais dans le
   * total de base. Portée par un article à sous-articles, elle vaut pour tout
   * son contenu.
   */
  nature?: NatureArticle;
  /**
   * Taux de TVA propre à ce poste, en % (travaux de rénovation à 10 %, 5,5 %...).
   * Absent : le poste suit le taux général du document (`DPGF.TVA`). Seuls les
   * postes qui portent un taux dédié alimentent la colonne « TVA » des exports.
   */
  tva?: number;
  type: 'ouvrage' | 'sous-total' | 'titre' | 'commentaire';
  children?: Ligne[];
  cctpOnly?: boolean;
  cctpDescription?: string;
}

export interface Chapitre extends DecoupageNoeud, MarquableNoeud, ModifiableNoeud {
  id: string;
  numero: string;
  titre: string;
  lignes: Ligne[];
  cctpOnly?: boolean;
  cctpDescription?: string;
}

export interface Lot extends DecoupageNoeud, MarquableNoeud, ModifiableNoeud {
  id: string;
  numero: string;
  titre: string;
  lotCctpId?: string;
  /**
   * Rattachement à project_lots.id. Posé ici, sur le type de base, et non
   * plus seulement sur BPULot : un DPGF verse maintenant lui aussi ses offres
   * au comparatif ACT (voir OffreDocument et lib/documentToAct.ts plus bas),
   * et cette même clé de rattachement lui sert exactement de la même façon.
   */
  projectLotId?: string;
  chapitres: Chapitre[];
  sousTotal: number;
}

export interface DPGF extends DecoupageDocument {
  id: string;
  projectId: string;
  cctpId?: string;
  titre: string;
  version: string;
  dateCreation: string;
  statut: 'draft' | 'final';
  lots: Lot[];
  totalHT: number;
  TVA: number;
  totalTTC: number;
  /** L'estimation affiche (et exporte) les prix finaux, marge comprise. Absent : prix de base. */
  estimationAvecMarge?: boolean;
  /** Idem pour le DPGF avec prix. Choix distinct : l'estimation est interne, le DPGF peut partir chez le client. */
  dpgfAvecMarge?: boolean;
}

// ── Helpers de découpage ─────────────────────────────────────────────────────

/** Registres sûrs, y compris pour un document enregistré avant ces champs. */
export function decoupageDe(doc: DecoupageDocument | null | undefined) {
  return {
    multiBatiments: !!doc?.multiBatiments,
    multiPhases: !!doc?.multiPhases,
    batiments: doc?.batiments ?? [],
    phases: doc?.phases ?? [],
  };
}

/** Bâtiment effectif d'un article : article > chapitre > lot. */
export function batimentEffectif(
  lot: DecoupageNoeud, chap?: DecoupageNoeud, ligne?: DecoupageNoeud,
): string | undefined {
  return ligne?.batimentId ?? chap?.batimentId ?? lot.batimentId;
}

/** Phase effective, même cascade. */
export function phaseEffective(
  lot: DecoupageNoeud, chap?: DecoupageNoeud, ligne?: DecoupageNoeud,
): string | undefined {
  return ligne?.phaseId ?? chap?.phaseId ?? lot.phaseId;
}

/**
 * Critère de regroupement du DPGF. « lot » est l'arbre éditable habituel ; les
 * autres sont des vues de lecture qui réordonnent les mêmes articles.
 */
export type GroupementDpgf = 'lot' | 'batiment' | 'phase' | 'batiment-phase';

export const LIBELLES_GROUPEMENT: Record<GroupementDpgf, string> = {
  lot: 'Par lot',
  batiment: 'Par bâtiment',
  phase: 'Par phase',
  'batiment-phase': 'Par bâtiment et phase',
};

// ── Offres reçues des entreprises ────────────────────────────────────────────
// Un DPGF (avec quantités) et un BPU/DQE (sans, ou estimatives) partagent le
// même arbre lots > chapitres > articles — c'est toute la prémisse du module
// BPU (« le DQE est une vue »). Une offre importée s'y rapporte donc de la
// même façon dans les deux cas, d'où UN SEUL type au lieu d'un par document :
// avant cette PR, seul le BPU en avait un (OffreBPU, resté en alias dans
// types/bpu.ts pour ne pas casser les imports existants).
export interface OffreAnomalie {
  articleId?: string;
  rowIndex?: number;
  code:
    | 'pu_manquant'
    | 'pu_zero'
    | 'pu_aberrant'
    | 'unite_differente'
    | 'designation_modifiee'
    | 'quantite_modifiee'
    | 'ligne_ajoutee'
    | 'ligne_supprimee';
  message: string;
}

/**
 * Poste chiffré par une entreprise alors qu'il n'était pas prévu au marché.
 * Il vit dans l'OFFRE et non dans le document : le DPGF/BPU de référence reste
 * celui que toutes les entreprises ont chiffré, et le comparatif ACT montre
 * ces postes à part, marqués « ajouté par l'entreprise ».
 */
export interface PosteAjoute {
  id: string;
  numero: string;
  designation: string;
  unite: string;
  /** Quantité annoncée par l'entreprise ; absente pour un poste sans quantité. */
  quantite: number | null;
  prixUnitaire: number | null;
  /** Lot du document (Lot.id) auquel le poste est rattaché, déduit de son numéro. */
  lotId?: string;
  /**
   * Article du document (Ligne.id) que ce poste chiffre : la proposition de l'entreprise répond à ce poste du DPGF
   * (forfait, variante...). Absent : poste réellement hors marché. Un identifiant qui ne désigne plus un article du
   * lot est ignoré à la lecture (`articleRattache`). Le montant reste dans le total du lot, le poste ne fait que
   * changer de place dans le comparatif.
   */
  articleId?: string;
}

/**
 * Offre reçue d'une entreprise, issue du réimport de son bordereau chiffré.
 * Stockée dans une colonne SÉPARÉE du document (`bpu_data.offres`,
 * `dpgfs.offres`) : l'autosauvegarde débouncée de l'éditeur réécrit le
 * document entier, et une offre logée dans le même blob serait effacée par
 * la première sauvegarde suivant son import.
 */
export interface OffreDocument {
  id: string;
  /** Renvoie vers act_data.consultation.entreprises[].id quand elle existe. */
  entrepriseId?: string;
  entrepriseNom: string;
  lotIds?: string[];
  dateReception: string;
  fichierNom: string;
  importedAt: string;
  importedBy?: string;
  /** Version du DPGF ou du BPU au moment de l'import, pour détecter un décalage. */
  documentVersion: string;
  /**
   * articleId -> P.U. HT remis. `null` signifie « non chiffré » ou « pour
   * mémoire » : surtout pas 0, qui est un prix et changerait le classement.
   * Table plate et non tableau : la comparaison lit en O(1) et survit à une
   * réorganisation de l'arbre après l'import.
   */
  prix: Record<string, number | null>;
  anomalies: OffreAnomalie[];
  /** Postes que l'entreprise a ajoutés au bordereau (absent : aucun). */
  postesAjoutes?: PosteAjoute[];
  /**
   * articleId -> quantité proposée par l'entreprise, SEULEMENT quand elle diffère de celle du document
   * (absent : même quantité). Le document n'est jamais modifié (voir src/lib/quantitesEntreprise.ts).
   */
  quantites?: Record<string, number>;
  /** Articles dont l'architecte a accepté la quantité de l'entreprise : elle compte alors dans l'offre. */
  quantitesAcceptees?: string[];
  /**
   * articleId -> total de ligne tel que l'entreprise l'a écrit dans son devis. Sert à repérer les erreurs de calcul
   * de l'entreprise (écart avec P.U. x quantité) ; jamais lu pour le total de l'offre.
   */
  totauxSaisis?: Record<string, number>;
  /** Mis en cache pour la liste des offres. */
  totalOffreHT?: number;
  statut: 'brouillon' | 'validee' | 'ecartee';
  motifEcart?: string;
}
