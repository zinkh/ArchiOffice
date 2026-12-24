// Conventions annexées au contrat de maîtrise d'œuvre : une convention de cotraitance pour le
// groupement, une convention de sous-traitance par sous-traitant. Logique pure (texte et
// tableaux), dessinée par conventionsPdf.ts. Ce sont des modèles à relire avant signature :
// une donnée absente du contrat s'imprime « à compléter », jamais inventée.
//
// Références : loi n° 75-1334 du 31 décembre 1975 (acceptation et agrément art. 3, paiement
// direct art. 5 et 6, action directe art. 12, caution ou délégation art. 14) ; code de
// déontologie des architectes (décret n° 80-217 du 20 mars 1980), art. 21 et 37.
import type { ContratCotraitant, ContratMOE, ContratSousTraitant, FormeGroupement } from '../types';
import type { AgencySettings } from './proposalExport';
import { partAgenceMission, partCotraitantMission } from './repartitionContrat';

export const A_COMPLETER = 'à compléter';

export const FORMES_GROUPEMENT: Record<FormeGroupement, string> = {
  conjoint: 'Groupement conjoint',
  conjoint_mandataire_solidaire: 'Groupement conjoint avec mandataire solidaire',
  solidaire: 'Groupement solidaire',
};

export const formeDuGroupement = (c: Pick<ContratMOE, 'conventions'>): FormeGroupement => c.conventions?.forme ?? 'conjoint';

/** Ce qu'une convention imprime d'une partie signataire. */
export interface PartieConvention {
  nom: string;
  qualite: string;
  representant?: string;
  adresse?: string;
  siret?: string;
}

export interface ArticleConvention {
  titre: string;
  paragraphes: string[];
  tableau?: { entete: string[]; lignes: string[][]; total?: string[] };
}

export interface Convention {
  type: 'cotraitance' | 'sous_traitance';
  titre: string;
  objet: string;
  parties: PartieConvention[];
  articles: ArticleConvention[];
}

export interface IdentitePartie { titre: string; sousTitre?: string; adresse?: string; siret?: string }

interface Contexte {
  settings: AgencySettings;
  /** Identités lues sur les fiches contact, par identifiant. */
  identites: Map<string, IdentitePartie>;
}

const espaces = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ');
const euros = (n: number) => espaces(new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n));
const pourcent = (n: number) => `${espaces(new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n))} %`;

export const cotraitanceAnnexee = (c: ContratMOE): boolean =>
  !!c.cotraitants?.length && c.conventions?.cotraitance !== false;
export const sousTraitanceAnnexee = (c: ContratMOE): boolean =>
  !!c.sous_traitants?.length && c.conventions?.sous_traitance !== false;

const nomMembre = (m: { contact_name?: string; specialty?: string }) => m.contact_name || m.specialty || A_COMPLETER;

export function honorairesDuContrat(c: Pick<ContratMOE, 'mode_honoraires' | 'budget_previsionnel' | 'taux_honoraires' | 'montant_honoraires'>): number {
  return c.mode_honoraires === 'pourcentage'
    ? (c.budget_previsionnel || 0) * (c.taux_honoraires || 0) / 100
    : (c.montant_honoraires || 0);
}

function partieAgence(settings: AgencySettings, qualite: string): PartieConvention {
  const oa = settings.oaNumber ? `, n° d'ordre ${settings.oaNumber}` : '';
  return {
    nom: settings.agencyName || A_COMPLETER, qualite: `${qualite}${oa}`,
    representant: settings.architectName, adresse: settings.address, siret: settings.siret,
  };
}

function partieMembre(m: ContratCotraitant | ContratSousTraitant, qualite: string, ctx: Contexte): PartieConvention {
  const id = m.contact_id ? ctx.identites.get(m.contact_id) : undefined;
  return {
    nom: id?.titre || nomMembre(m), qualite: m.specialty ? `${qualite}, ${m.specialty}` : qualite,
    representant: id?.sousTitre, adresse: id?.adresse, siret: id?.siret,
  };
}

const objetOperation = (c: ContratMOE): string => {
  const lieu = c.adresse_travaux ? `, ${c.adresse_travaux}` : '';
  return `${c.intitule_projet || A_COMPLETER}${lieu}`;
};

const phraseMoa = (c: ContratMOE): string => `Maître d'ouvrage : ${c.client_name || A_COMPLETER}.`;

/** Une part n'est connue que si le contrat en porte une : sinon on ne laisse pas croire à 0 %. */
const partRenseignee = (ct: ContratCotraitant): boolean =>
  (ct.fee_pct || 0) > 0 || Object.values(ct.parts_missions ?? {}).some(v => v > 0);

function tableauRepartition(c: ContratMOE, agence: string): ArticleConvention['tableau'] {
  const cotraitants = c.cotraitants ?? [];
  const missions = (c.missions_list ?? []).filter(m => m.incluse);
  const toutConnu = cotraitants.every(partRenseignee);
  const total = honorairesDuContrat(c);
  const montants = cotraitants.map(ct => ct.montant_honoraires || 0);
  const cellule = (ct: ContratCotraitant, missionId: string) =>
    partRenseignee(ct) ? pourcent(partCotraitantMission(ct, missionId)) : A_COMPLETER;
  return {
    entete: ['Mission', agence, ...cotraitants.map(nomMembre)],
    lignes: missions.map(m => [
      m.name, toutConnu ? pourcent(partAgenceMission(c, m.id)) : A_COMPLETER, ...cotraitants.map(ct => cellule(ct, m.id)),
    ]),
    total: [
      'Montant HT',
      toutConnu && total > 0 ? euros(Math.max(0, total - montants.reduce((a, b) => a + b, 0))) : A_COMPLETER,
      ...cotraitants.map((ct, i) => (partRenseignee(ct) && total > 0 ? euros(montants[i]) : A_COMPLETER)),
    ],
  };
}

function responsabilites(forme: FormeGroupement): string {
  if (forme === 'solidaire') {
    return "Le groupement est solidaire : chaque membre est engagé financièrement pour la totalité du contrat et doit pallier une éventuelle défaillance de ses partenaires. Dans leurs rapports entre eux, la charge finale se répartit selon les fautes de chacun et, à défaut, selon les parts d'honoraires.";
  }
  if (forme === 'conjoint_mandataire_solidaire') {
    return "Le groupement est conjoint : chaque membre n'est engagé que pour les prestations qui lui sont attribuées. Le mandataire est toutefois solidaire, à l'égard du maître d'ouvrage, des obligations contractuelles de chacun des membres. Il dispose d'un recours contre le membre défaillant.";
  }
  return "Le groupement est conjoint, sans solidarité : chaque membre n'est engagé, à l'égard du maître d'ouvrage et des autres membres, que pour les prestations qui lui sont attribuées.";
}

function litiges(avecArchitecte: boolean): string {
  const ordre = avecArchitecte
    ? " Un différend entre architectes est soumis, avant toute action en justice, à la conciliation du conseil régional de l'Ordre des architectes."
    : '';
  return `Les parties recherchent une solution amiable, au besoin par une médiation, avant de saisir le tribunal compétent.${ordre}`;
}

export function conventionCotraitance(c: ContratMOE, ctx: Contexte): Convention {
  const cotraitants = c.cotraitants ?? [];
  const mandataire = cotraitants.find(ct => ct.mandataire);
  const agence = ctx.settings.agencyName || "L'agence";
  const nomMandataire = mandataire ? nomMembre(mandataire) : agence;
  const forme = formeDuGroupement(c);
  return {
    type: 'cotraitance',
    titre: "Convention de cotraitance de maîtrise d'œuvre",
    objet: objetOperation(c),
    parties: [
      partieAgence(ctx.settings, mandataire ? 'Architecte, cotraitant' : 'Architecte, mandataire du groupement'),
      ...cotraitants.map(ct => partieMembre(ct, ct.mandataire ? 'Mandataire du groupement' : 'Cotraitant', ctx)),
    ],
    articles: [
      { titre: 'Objet', paragraphes: [
        `Les parties se groupent pour exécuter le contrat de maîtrise d'œuvre relatif à l'opération suivante : ${objetOperation(c)}.`,
        `${phraseMoa(c)} La présente convention règle les rapports des membres entre eux. Elle ne crée pas de société et reste annexée au contrat, qui prévaut à l'égard du maître d'ouvrage.`,
      ] },
      { titre: 'Forme du groupement et responsabilités', paragraphes: [`${FORMES_GROUPEMENT[forme]}.`, responsabilites(forme)] },
      { titre: 'Mandataire', paragraphes: [
        `${nomMandataire} est mandataire du groupement. Le mandataire représente les membres auprès du maître d'ouvrage, coordonne leurs prestations, transmet les documents et tient chacun informé des décisions qui le concernent.`,
        "Le mandataire ne peut modifier ni la mission, ni la rémunération, ni les délais d'un membre sans son accord écrit.",
      ] },
      { titre: 'Répartition des missions et des honoraires', paragraphes: [
        "Chaque membre exécute les prestations relevant de sa spécialité. Les honoraires se répartissent ainsi, part de chaque membre par mission :",
      ], tableau: tableauRepartition(c, agence) },
      { titre: 'Paiement', paragraphes: [
        "Chaque membre facture ses honoraires au maître d'ouvrage pour la part qui lui revient, à l'avancement des missions, sous couvert du mandataire. Le mandataire ne répond pas des retards de paiement du maître d'ouvrage.",
        'Toute modification du programme, du coût ou des délais donnant lieu à un avenant est répercutée sur la répartition, par accord écrit des membres.',
      ] },
      { titre: 'Obligations de chaque membre', paragraphes: [
        "Chaque membre remet ses documents dans les délais du calendrier commun, participe aux réunions qui le concernent, signale sans délai toute difficulté et respecte la confidentialité du projet.",
        "Chaque membre reste titulaire des droits de propriété intellectuelle sur ses propres études et les met à disposition du groupement pour les besoins de l'opération.",
      ] },
      { titre: 'Assurances', paragraphes: [
        "Chaque membre justifie, avant le début de sa mission, d'une assurance de responsabilité civile professionnelle et, lorsqu'elle est obligatoire, d'une assurance de responsabilité décennale, adaptées aux prestations qui lui sont confiées. Il transmet chaque année son attestation au mandataire.",
      ] },
      { titre: "Défaillance ou retrait d'un membre", paragraphes: [
        "Un membre qui n'exécute pas ses obligations est mis en demeure par le mandataire, par lettre recommandée avec avis de réception. Sans effet dans les quinze jours, les autres membres peuvent, avec l'accord du maître d'ouvrage, confier ses prestations à un tiers. Les prestations déjà exécutées et acceptées lui sont réglées.",
        'Si le mandataire est défaillant, les autres membres désignent son remplaçant et en informent le maître d\'ouvrage.',
      ] },
      { titre: 'Durée', paragraphes: [
        "La convention prend effet à sa signature et s'achève avec l'exécution complète du contrat de maîtrise d'œuvre et le règlement des comptes entre les membres. Elle devient sans objet si le contrat n'est pas conclu.",
      ] },
      { titre: 'Litiges', paragraphes: [litiges(true)] },
    ],
  };
}

function paiementSousTraitant(c: ContratMOE, st: ContratSousTraitant): string[] {
  if (c.type_moa === 'public') {
    return ["Marché public : le sous-traitant accepté, dont les conditions de paiement sont agréées, est payé directement par le maître d'ouvrage lorsque le montant de la sous-traitance atteint 600 € TTC (loi du 31 décembre 1975, articles 5 et 6). Le donneur d'ordre remet au maître d'ouvrage la déclaration de sous-traitance (formulaire DC4 ou équivalent)."];
  }
  const payeurMoa = (st.payeur ?? (st.paiement_direct_moa ? 'moa' : 'agence')) === 'moa';
  const garantie = payeurMoa
    ? "Le donneur d'ordre délègue le maître d'ouvrage au sous-traitant pour le paiement de ces sommes, dans les conditions de l'article 1338 du code civil. Cette délégation, acceptée par le maître d'ouvrage, tient lieu de la garantie prévue à l'article 14 de la loi du 31 décembre 1975."
    : "À peine de nullité du sous-traité, le donneur d'ordre garantit ces paiements par une caution personnelle et solidaire d'un établissement agréé, sauf s'il délègue le maître d'ouvrage au sous-traitant pour le paiement (loi du 31 décembre 1975, article 14). Garantie retenue : à compléter.";
  return [
    payeurMoa
      ? "Le sous-traitant adresse ses factures à l'avancement au donneur d'ordre, qui les vise et les transmet au maître d'ouvrage pour règlement."
      : "Le sous-traitant facture ses prestations au donneur d'ordre à l'avancement. Le règlement intervient à trente jours à compter de la réception de la facture.",
    garantie,
    "À défaut de paiement un mois après mise en demeure du donneur d'ordre, dont copie est adressée au maître d'ouvrage, le sous-traitant accepté dispose d'une action directe contre le maître d'ouvrage (article 12 de la même loi).",
  ];
}

function donneurOrdre(c: ContratMOE, st: ContratSousTraitant, ctx: Contexte): { partie: PartieConvention; agence: boolean } {
  const ct = (c.cotraitants ?? []).find(x => x.id === st.payeur);
  return ct
    ? { partie: partieMembre(ct, "Donneur d'ordre", ctx), agence: false }
    : { partie: partieAgence(ctx.settings, "Architecte, donneur d'ordre"), agence: true };
}

export function conventionSousTraitance(c: ContratMOE, st: ContratSousTraitant, ctx: Contexte): Convention {
  const { partie, agence } = donneurOrdre(c, st, ctx);
  const montant = st.montant ? `${euros(st.montant)} HT` : `${A_COMPLETER} (montant HT)`;
  const tva = st.tva_applicable === false ? 'sans TVA (sous-traitant non assujetti)' : `TVA au taux de ${pourcent(st.tva_rate ?? 20)} en sus`;
  return {
    type: 'sous_traitance',
    titre: 'Convention de sous-traitance',
    objet: objetOperation(c),
    parties: [partie, partieMembre(st, 'Sous-traitant', ctx)],
    articles: [
      { titre: 'Objet', paragraphes: [
        `Le donneur d'ordre confie au sous-traitant, sous sa responsabilité, les prestations suivantes : ${st.specialty || A_COMPLETER}.`,
        `Elles se rattachent au contrat de maîtrise d'œuvre de l'opération : ${objetOperation(c)}. ${phraseMoa(c)} Le sous-traitant déclare avoir pris connaissance des clauses de ce contrat qui concernent ses prestations.`,
        ...(agence ? ["La mission relative au projet architectural, définie à l'article 3 de la loi n° 77-2 du 3 janvier 1977 sur l'architecture, est exclue de la sous-traitance (code de déontologie des architectes, article 37)."] : []),
      ] },
      { titre: "Acceptation par le maître d'ouvrage", paragraphes: [
        "Le donneur d'ordre fait accepter le sous-traitant et agréer ses conditions de paiement par le maître d'ouvrage avant le début des prestations (loi n° 75-1334 du 31 décembre 1975, article 3). La convention ne prend effet qu'après cette acceptation.",
      ] },
      { titre: 'Prix', paragraphes: [
        `Le prix des prestations est de ${montant}, ${tva}. Il est ferme pour la mission décrite. Toute prestation supplémentaire fait l'objet d'un accord écrit préalable.`,
      ] },
      { titre: 'Paiement et garantie', paragraphes: paiementSousTraitant(c, st) },
      { titre: 'Délais', paragraphes: [
        "Le sous-traitant remet ses documents selon le calendrier de l'opération communiqué par le donneur d'ordre. Il signale par écrit, sans délai, toute cause de retard.",
      ] },
      { titre: 'Obligations du sous-traitant', paragraphes: [
        "Le sous-traitant est tenu, à l'égard du donneur d'ordre, d'exécuter ses prestations dans les règles de l'art. Il ne peut les sous-traiter à son tour sans l'accord écrit du donneur d'ordre et l'acceptation du maître d'ouvrage. Il respecte la confidentialité du projet.",
        "Il remet au donneur d'ordre, à la signature puis tous les six mois, son attestation de vigilance et la preuve de son immatriculation (code du travail, articles L. 8222-1 et D. 8222-5).",
      ] },
      { titre: 'Assurances', paragraphes: [
        "Le sous-traitant justifie, avant de commencer, d'une assurance de responsabilité civile professionnelle couvrant les prestations confiées. Assureur et numéro de police : à compléter.",
      ] },
      { titre: 'Propriété intellectuelle', paragraphes: [
        "Le prix comprend la cession au donneur d'ordre, pour les besoins de l'opération, des droits d'exploitation sur les études remises. Toute publication mentionne le nom du sous-traitant et les prestations qu'il a exécutées.",
      ] },
      { titre: 'Résiliation', paragraphes: [
        "En cas de manquement, la convention est résiliée quinze jours après une mise en demeure restée sans effet, adressée par lettre recommandée avec avis de réception. Elle l'est de plein droit si le contrat de maîtrise d'œuvre prend fin ; les prestations exécutées sont alors réglées.",
      ] },
      { titre: 'Litiges', paragraphes: [litiges(false)] },
    ],
  };
}

/** Les conventions à annexer au contrat, dans l'ordre d'impression. */
export function conventionsDuContrat(c: ContratMOE, ctx: Contexte): Convention[] {
  return [
    ...(cotraitanceAnnexee(c) ? [conventionCotraitance(c, ctx)] : []),
    ...(sousTraitanceAnnexee(c) ? (c.sous_traitants ?? []).map(st => conventionSousTraitance(c, st, ctx)) : []),
  ];
}
