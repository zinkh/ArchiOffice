// Texte du contrat de maîtrise d'œuvre, article par article. Mêmes rubriques, dans le même ordre, que le
// contrat d'architecte de l'Ordre (parties, projet, pièces, budget, missions, délais, approbation,
// rémunération, règlement, obligations, assurances, propriété intellectuelle, suspension, litiges,
// résiliation). Logique pure : dessinée par contratPdf.ts.
//
// C'est un modèle à relire avant signature. Une donnée absente s'imprime « à compléter », jamais inventée ;
// une condition facultative sans valeur (taux horaire, pénalités...) n'est pas imprimée.
import type { ContratDetails, ContratMOE, ContratMOEMission } from '../types';
import { conditionsDuContrat, dateDepuis, dureeTotale, finDePeriode, type ConditionsEffectives } from './contratDetails';
import { decrireMissions, groupeDeMission, phasesDeMission, type GroupePhase } from './contratPhases';
import {
  A_COMPLETER, conventionsDuContrat, FORMES_GROUPEMENT, formeDuGroupement, honorairesDuContrat, type IdentitePartie,
} from './conventionsMoe';
import { tauxTvaMembre } from './invoiceTotals';
import type { AgencySettings } from './proposalExport';

export interface TableauContrat {
  entete: string[];
  lignes: string[][];
  total?: string[];
  /** Colonnes alignées à droite (montants, parts). */
  droite?: number[];
}

export type BlocContrat =
  | { type: 'titre'; texte: string }
  | { type: 'intertitre'; texte: string }
  | { type: 'p'; texte: string }
  | { type: 'liste'; elements: string[] }
  | { type: 'champs'; champs: [string, string][] }
  | { type: 'tableau'; tableau: TableauContrat };

export interface ArticleContrat { titre: string; blocs: BlocContrat[] }

export interface IdentiteContrat extends IdentitePartie { telephone?: string; email?: string }

export interface ContexteContrat {
  settings: AgencySettings;
  /** Identités lues sur les fiches contact (client, cotraitants, sous-traitants), par identifiant. */
  identites: Map<string, IdentiteContrat>;
}

const titre = (texte: string): BlocContrat => ({ type: 'titre', texte });
const intertitre = (texte: string): BlocContrat => ({ type: 'intertitre', texte });
const p = (texte: string): BlocContrat => ({ type: 'p', texte });
const liste = (...elements: string[]): BlocContrat => ({ type: 'liste', elements });
const champs = (...l: [string, string | undefined | false | null][]): BlocContrat[] => {
  const pleins = l.filter((c): c is [string, string] => !!c[1]);
  return pleins.length > 0 ? [{ type: 'champs', champs: pleins }] : [];
};

const nombreFr = (n: number): string =>
  new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n).replace(/\u202f/g, '\u00a0');
const euros = (n: number): string =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n).replace(/\u202f/g, '\u00a0');
const pourcent = (n: number): string => `${nombreFr(n)}\u00a0%`;
const m2 = (n: number | undefined): string | undefined => (n ? `${nombreFr(n)}\u00a0m²` : undefined);
export const dateFr = (iso: string | null | undefined): string | undefined => {
  const m = (iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : undefined;
};
const jours = (n: number): string => `${n} jour${n > 1 ? 's' : ''}`;
const cents = (n: number): number => Math.round(n * 100) / 100;

const missionsIncluses = (c: ContratMOE): ContratMOEMission[] => (c.missions_list ?? []).filter(m => m.incluse);

/** Un particulier est un consommateur : rétractation, médiateur de la consommation, taux légal simple. */
export function estConsommateur(c: ContratMOE, ctx: ContexteContrat): boolean {
  if (c.type_moa !== 'prive') return false;
  const mo = c.details?.maitre_ouvrage;
  if (mo?.type) return mo.type === 'particulier';
  if (mo?.societe || mo?.rcs) return false;
  return !(c.client_id && ctx.identites.get(c.client_id)?.siret);
}

// ─── Montants ────────────────────────────────────────────────────────────────

export interface LigneHonoraires { mission: ContratMOEMission; part: number; ht: number }

/** Montant de chaque mission : sa part du total, l'écart d'arrondi porté par la plus grosse ligne. */
export function lignesHonoraires(c: ContratMOE): LigneHonoraires[] {
  const total = honorairesDuContrat(c);
  const lignes = missionsIncluses(c).map(mission => ({ mission, part: mission.pct || 0, ht: cents(total * (mission.pct || 0) / 100) }));
  const somme = cents(lignes.reduce((s, l) => s + l.ht, 0));
  const parts = lignes.reduce((s, l) => s + l.part, 0);
  // Des parts qui ne font pas 100 % sont une erreur de saisie : elle doit rester visible, pas être absorbée.
  if (lignes.length === 0 || Math.abs(parts - 100) > 0.05) return lignes;
  const plusGrosse = lignes.reduce((a, b) => (b.ht > a.ht ? b : a));
  return lignes.map(l => (l === plusGrosse ? { ...l, ht: cents(l.ht + total - somme) } : l));
}

const JOURS_PAR_MOIS = 30;

function tableauHonoraires(c: ContratMOE, tva: number): BlocContrat[] {
  const lignes = lignesHonoraires(c);
  if (lignes.length === 0) return [];
  const tranches = lignes.some(l => l.mission.tranche);
  const ht = cents(lignes.reduce((s, l) => s + l.ht, 0));
  const chiffre = honorairesDuContrat(c) > 0;
  const montant = (n: number) => (chiffre ? euros(n) : A_COMPLETER);
  return [{ type: 'tableau', tableau: {
    entete: ['Élément de mission', ...(tranches ? ['Tranche'] : []), 'Part', 'Montant HT', 'Montant TTC'],
    lignes: lignes.map(l => [
      l.mission.name, ...(tranches ? [l.mission.tranche ?? ''] : []),
      l.part > 0 ? pourcent(l.part) : A_COMPLETER, montant(l.ht), montant(cents(l.ht * (1 + tva / 100))),
    ]),
    total: [
      'Total', ...(tranches ? [''] : []), pourcent(cents(lignes.reduce((s, l) => s + l.part, 0))),
      montant(ht), montant(cents(ht * (1 + tva / 100))),
    ],
    droite: tranches ? [2, 3, 4] : [1, 2, 3],
  } }];
}

/** Répartition entre le cabinet et ses cotraitants : le cabinet a le solde, jamais imprimé si une part manque. */
function tableauGroupement(c: ContratMOE, ctx: ContexteContrat, tva: number): BlocContrat[] {
  const cotraitants = c.cotraitants ?? [];
  if (cotraitants.length === 0) return [];
  const total = honorairesDuContrat(c);
  const connus = total > 0 && cotraitants.every(ct => (ct.montant_honoraires || 0) > 0);
  const agence = total - cotraitants.reduce((s, ct) => s + (ct.montant_honoraires || 0), 0);
  const ligne = (nom: string, role: string, ht: number, taux: number, connu: boolean): string[] => [
    nom, role, connu ? euros(cents(ht)) : A_COMPLETER, pourcent(taux), connu ? euros(cents(ht * (1 + taux / 100))) : A_COMPLETER,
  ];
  return [
    p('Les honoraires se répartissent ainsi entre les membres du groupement :'),
    { type: 'tableau', tableau: {
      entete: ['Membre', 'Rôle', 'Montant HT', 'TVA', 'Montant TTC'],
      lignes: [
        ligne(ctx.settings.agencyName || A_COMPLETER, 'Architecte', agence, tva, connus),
        ...cotraitants.map(ct => ligne(ct.contact_name || A_COMPLETER, ct.specialty || 'Cotraitant',
          ct.montant_honoraires || 0, tauxTvaMembre(ct), (ct.montant_honoraires || 0) > 0)),
      ],
      droite: [2, 3, 4],
    } },
  ];
}

// ─── Articles ────────────────────────────────────────────────────────────────

/** Nom du client tel qu'il signe. */
export const nomClient = (c: ContratMOE): string => c.details?.maitre_ouvrage?.societe || c.client_name || A_COMPLETER;

function parties(c: ContratMOE, ctx: ContexteContrat): ArticleContrat {
  const s = ctx.settings;
  const mo = c.details?.maitre_ouvrage ?? {};
  const fiche = c.client_id ? ctx.identites.get(c.client_id) : undefined;
  const particulier = estConsommateur(c, ctx);
  const representant = [mo.representant || (particulier ? '' : fiche?.sousTitre), mo.qualite].filter(Boolean).join(', ');
  const cotraitants = c.cotraitants ?? [];
  const mandataire = cotraitants.find(ct => ct.mandataire);
  return { titre: 'Parties contractantes', blocs: [
    titre('Le client'),
    ...champs(
      [particulier ? 'Nom' : 'Dénomination', nomClient(c)],
      ['RCS / SIRET', particulier ? undefined : mo.rcs || fiche?.siret || A_COMPLETER],
      ['Représenté par', particulier ? mo.representant : representant || A_COMPLETER],
      ['Adresse', mo.adresse || fiche?.adresse || A_COMPLETER],
      ['Téléphone', mo.telephone || fiche?.telephone || A_COMPLETER],
      ['Courriel', mo.email || fiche?.email || A_COMPLETER],
    ),
    p(`Ci-après désigné « le client »${c.type_moa === 'public' ? ", maître d'ouvrage public" : c.type_moa === 'copropriete' ? ', syndicat des copropriétaires représenté par son syndic' : ''}.`),
    titre(cotraitants.length > 0 ? 'Les maîtres d\'œuvre' : "L'architecte"),
    ...champs(
      ['Dénomination', s.agencyName || A_COMPLETER],
      ['Représenté par', s.architectName || A_COMPLETER],
      ["N° d'inscription à l'Ordre", s.oaNumber || A_COMPLETER],
      ['SIRET', s.siret || A_COMPLETER],
      ['TVA', s.vatNumber],
      ['Adresse', s.address || A_COMPLETER],
      ['Téléphone', s.phone],
      ['Courriel', s.email],
    ),
    ...cotraitants.flatMap(ct => {
      const id = ct.contact_id ? ctx.identites.get(ct.contact_id) : undefined;
      return [
        intertitre(`${ct.mandataire ? 'Mandataire' : 'Cotraitant'}${ct.specialty ? `, ${ct.specialty}` : ''}`),
        ...champs(
          ['Dénomination', id?.titre || ct.contact_name || A_COMPLETER], ['Représenté par', id?.sousTitre],
          ['SIRET', id?.siret || A_COMPLETER], ['Adresse', id?.adresse || A_COMPLETER],
          ['Téléphone', id?.telephone], ['Courriel', id?.email],
        ),
      ];
    }),
    ...(cotraitants.length > 0 ? [p(
      `Les maîtres d'œuvre forment un ${FORMES_GROUPEMENT[formeDuGroupement(c)].toLowerCase()}, dont ${mandataire?.contact_name || s.agencyName || A_COMPLETER} est le mandataire. Ils sont ci-après désignés ensemble « l'architecte ».`,
    )] : [p("Ci-après désigné « l'architecte ».")]),
    p("Conformément au code de déontologie des architectes, qui impose une convention écrite préalable à tout engagement professionnel, il est convenu ce qui suit."),
  ] };
}

function projet(c: ContratMOE, missionComplete: boolean): ArticleContrat {
  const d: ContratDetails = c.details ?? {};
  const e = d.erp;
  const reference = d.proposition_reference
    ? `${d.proposition_reference}${d.proposition_indice ? `, indice ${d.proposition_indice}` : ''}` : undefined;
  return { titre: 'Informations concernant le projet', blocs: [
    ...champs(
      ['Opération', c.intitule_projet || A_COMPLETER],
      ['Nature du projet', d.objet],
      ['Type et catégorie', [d.type_projet, d.categorie_projet].filter(Boolean).join(', ')],
      ['Adresse des travaux', c.adresse_travaux || A_COMPLETER],
      ['Références cadastrales', d.ref_cadastrale],
      ['Surface du terrain', m2(d.surface_terrain)],
      ['Zone du PLU', d.zone_plu],
      ['Surface existante', m2(d.surface_existante)],
      ['Surface réhabilitée', m2(d.surface_rehabilitee)],
      ["Surface d'extension", m2(d.surface_extension)],
      ['Surface de plancher', m2(c.surface_plancher) || A_COMPLETER],
      ['Proposition acceptée', reference],
    ),
    ...(e ? [intertitre('Établissement recevant du public'), ...champs(
      ['Établissement', e.etablissement], ['Type et catégorie', e.type_categorie],
      ['Avant travaux', e.avant_travaux], ['Après travaux', e.apres_travaux],
      ['Surface ERP', m2(e.surface_erp)], ['Surface hors ERP', m2(e.surface_ert)],
      ['Effectif du public', e.effectif_public ? String(e.effectif_public) : undefined],
      ['Effectif du personnel', e.effectif_personnel ? String(e.effectif_personnel) : undefined],
    )] : []),
    ...(d.programme ? [intertitre("Description de l'opération"), ...d.programme.split('\n').map(l => l.trim()).filter(Boolean).map(p)] : []),
    titre('Programme et contraintes'),
    p("Le client s'oblige à fournir à l'architecte :"),
    liste(
      'son programme, qui définit ses attentes et ses besoins ;',
      "les données juridiques : titres de propriété, servitudes, certificat d'urbanisme, limites séparatives, règlement de copropriété ou de lotissement ;",
      "les études antérieures et, le cas échéant, leur appréciation par l'administration ;",
      'les données techniques : relevés de géomètre, plan de bornage, études de sol, diagnostics.',
    ),
    p("Le client effectue la déclaration de projet de travaux (DT) auprès des exploitants des réseaux situés à proximité, au moyen du téléservice « Réseaux et canalisations »."),
    titre("Mission confiée à l'architecte"),
    p(missionComplete
      ? "Le client confie à l'architecte une mission complète : conception du projet architectural, sélection des entreprises et organisation du chantier, direction des travaux et assistance aux opérations de réception."
      : `Le client confie à l'architecte une mission partielle, limitée aux éléments suivants : ${missionsIncluses(c).map(m => m.name).join(', ') || A_COMPLETER}. Toute autre prestation fait l'objet d'un avenant.`),
  ] };
}

function pieces(c: ContratMOE, annexes: string[]): ArticleContrat {
  const ref = c.details?.proposition_reference;
  return { titre: 'Pièces contractuelles', blocs: [
    p("Les pièces constitutives du contrat sont, par ordre de priorité :"),
    liste(
      'le présent contrat ;',
      ...(ref ? [`la proposition d'honoraires ${ref} acceptée par le client, dont les informations sont reprises ici ;`] : []),
      'les éléments de programme du client ;',
      `l'attestation d'assurance professionnelle de l'architecte${annexes.length > 0 ? ' ;' : '.'}`,
      ...annexes.map((a, i) => `l'annexe ${i + 1} : ${a}${i < annexes.length - 1 ? ' ;' : '.'}`),
    ),
    p('Ces pièces sont complémentaires et indissociables.'),
  ] };
}

/** Un bloc par groupe de lignes ; une première ligne sans montant (« Taxes et participations ») en est l'intitulé. */
function fraisAnnexes(texte: string | undefined): BlocContrat[] {
  const groupes = (texte ?? '').split(/\n\s*\n/).map(g => g.split('\n').map(l => l.trim()).filter(Boolean)).filter(g => g.length > 0);
  if (groupes.length === 0) return [];
  return [
    intertitre('Frais à la charge du client, non compris dans les honoraires (montants indicatifs)'),
    ...groupes.flatMap(([premiere, ...reste]) => (reste.length > 0 && !premiere.includes(':')
      ? [p(`${premiere} :`), liste(...reste)] : [liste(premiere, ...reste)])),
  ];
}

function budget(c: ContratMOE, k: ConditionsEffectives): ArticleContrat {
  const ht = honorairesDuContrat(c);
  const d = c.details ?? {};
  const ttc = cents(ht * (1 + k.tva_rate / 100));
  const montant = ht > 0 ? `${euros(ht)} HT, soit ${euros(ttc)} TTC (TVA ${pourcent(k.tva_rate)})` : A_COMPLETER;
  return { titre: 'Budget des travaux et montant de la rémunération', blocs: [
    titre('Budget des travaux'),
    p(`Au jour de la signature, le client déclare disposer pour les travaux d'un budget de ${c.budget_previsionnel ? `${euros(c.budget_previsionnel)} HT` : A_COMPLETER}.`),
    p("Il est informé que s'y ajoutent les honoraires de l'architecte et d'autres dépenses à sa charge : taxe d'aménagement, raccordement aux réseaux, bureaux d'études et techniciens indépendants, diagnostics, étude de sol, relevé de géomètre, assurances, contrôle technique, coordination SPS."),
    ...fraisAnnexes(d.couts_annexes),
    p("Le client reconnaît avoir été informé du risque de travaux supplémentaires, nécessaires et non prévus, découverts en cours de réalisation, et s'engage à les prendre en charge. L'architecte l'assiste dans la recherche d'adaptations financières."),
    titre("Montant de la rémunération de l'architecte"),
    p(c.mode_honoraires === 'pourcentage'
      ? `La rémunération de l'architecte est fixée à ${c.taux_honoraires ? pourcent(c.taux_honoraires) : A_COMPLETER} du montant hors taxes des travaux. Sur la base du budget ci-dessus, elle est provisoirement de ${montant}. Elle est arrêtée sur le montant des contrats de travaux signés.`
      : `Le montant forfaitaire de la rémunération de l'architecte est de ${montant}.`),
    ...(d.remise && d.honoraires_brut ? [p(`Ce montant tient compte d'une remise de ${euros(d.remise)} HT sur des honoraires de ${euros(d.honoraires_brut)} HT.`)] : []),
    p("La décomposition par élément de mission et les conditions d'évolution de la rémunération figurent à l'article 8. Les frais d'assurance de l'architecte sont inclus."),
  ] };
}

const TITRES_GROUPES: Record<GroupePhase, string> = {
  conception: 'Conception du projet architectural',
  selection: 'Sélection des entreprises et organisation du chantier',
  travaux: 'Travaux et réception',
  autres: 'Autres prestations',
};
const ORDRE_GROUPES: GroupePhase[] = ['conception', 'selection', 'travaux', 'autres'];

function missions(c: ContratMOE, k: ConditionsEffectives): ArticleContrat {
  const decrites = decrireMissions(missionsIncluses(c), {
    contrat: c, devolution: k.devolution,
    reunionSupplementaire: k.reunion_supplementaire_ht
      ? `Toute réunion supplémentaire demandée par le client est rémunérée ${euros(k.reunion_supplementaire_ht)} HT, comprenant sa direction, la rédaction et la diffusion du compte rendu.`
      : undefined,
  });
  const prestations = (c.details?.prestations ?? '').split('\n').map(l => l.trim()).filter(Boolean);
  const sousTraitants = c.sous_traitants ?? [];
  return { titre: 'Contenu des éléments de mission', blocs: [
    p("La mission se décompose en éléments dont le contenu est défini ci-après. L'architecte peut se faire assister par les collaborateurs de son choix et s'adjoindre des spécialistes, cotraitants ou sous-traitants."),
    ...(sousTraitants.length > 0 ? [p(`Sous-traitants présentés à l'acceptation du client : ${sousTraitants.map(st => [st.contact_name || A_COMPLETER, st.specialty].filter(Boolean).join(', ')).join(' ; ')}.`)] : []),
    p('Les documents graphiques et les livrables sont transmis sur support numérique, au format PDF.'),
    ...ORDRE_GROUPES.filter(g => decrites[g].length > 0).flatMap(g => [
      titre(TITRES_GROUPES[g]),
      ...decrites[g].flatMap(m => [intertitre(m.titre), ...m.paragraphes.map(p)]),
    ]),
    ...(prestations.length > 0 ? [titre('Prestations décrites dans la proposition'), liste(...prestations)] : []),
  ] };
}

function periode(c: ContratMOE, debut: number, duree: number): string {
  const du = dateFr(dateDepuis(c.date_debut, debut));
  const au = dateFr(finDePeriode(c.date_debut, debut, duree));
  if (duree === 0) return du ?? `J+${debut}`;
  return du && au ? `du ${du} au ${au}` : `de J+${debut} à J+${debut + duree}`;
}

function delais(c: ContratMOE, k: ConditionsEffectives, complete: boolean): ArticleContrat {
  const incluses = missionsIncluses(c);
  const jalons = c.details?.jalons ?? [];
  const total = c.delai_execution || dureeTotale(incluses, jalons);
  const approbation = (m: ContratMOEMission) => (['conception', 'selection'].includes(groupeDeMission(m)) ? jours(k.delai_approbation_jours) : 'Sans objet');
  return { titre: "Durée de la mission et délais d'exécution", blocs: [
    titre('Durée du contrat'),
    ...champs(
      ['Date de début prévisionnelle', dateFr(c.date_debut) || A_COMPLETER],
      ['Date de fin prévisionnelle', dateFr(c.date_fin) || A_COMPLETER],
      ['Durée prévisionnelle', total > 0 ? `${total} jours calendaires` : A_COMPLETER],
    ),
    p(complete
      ? "La mission prend fin à l'issue des opérations de réception si celle-ci est prononcée sans réserve, ou à la levée des réserves formulées, et au plus tard un an après la réception."
      : "La mission prend fin à l'achèvement du dernier élément de mission confié à l'architecte."),
    titre("Délais d'exécution et d'approbation des éléments de mission"),
    ...(incluses.length > 0 ? [{ type: 'tableau', tableau: {
      entete: ['Élément de mission', "Délai d'exécution", 'Période prévisionnelle', "Délai d'approbation du client"],
      lignes: [
        ...incluses.map(m => [m.name, m.duree_jours ? jours(m.duree_jours) : A_COMPLETER,
          m.duree_jours ? periode(c, m.debut_jours ?? 0, m.duree_jours) : A_COMPLETER, approbation(m)]),
        ...jalons.map(j => [j.nom, j.duree_jours > 0 ? jours(j.duree_jours) : 'Jalon', periode(c, j.debut_jours, j.duree_jours), 'Sans objet']),
      ],
    } } satisfies BlocContrat] : []),
    p("Les délais s'entendent en jours calendaires. Les périodes sont prévisionnelles : elles supposent la remise des données par le client et des approbations sans retard, et ne comprennent pas les délais d'instruction administrative qui ne figurent pas au tableau."),
    p("Le délai du premier élément de mission court de la date de début prévue ou, si elle est postérieure, de la réception par l'architecte du contrat signé et des données dues par le client. Pour les éléments suivants, il court de la réception des documents approuvés par le client."),
  ] };
}

function approbation(): ArticleContrat {
  return { titre: 'Approbation des livrables et des éléments de mission', blocs: [
    titre('Format des livrables'),
    p('Les prestations sont remises de façon dématérialisée, par tout moyen permettant d\'en attester la date, au format PDF non modifiable. Tout exemplaire papier supplémentaire demandé par le client est à sa charge.'),
    titre("Forme de l'approbation"),
    p("Le client examine les documents remis à chaque élément de mission et les approuve par écrit dans les délais fixés à l'article 6. S'il refuse son approbation, il en précise les motifs par écrit avant l'expiration de ces délais ; les parties déterminent alors ensemble la suite à donner à la mission."),
    p("Le silence du client à l'issue du délai d'approbation vaut approbation tacite des documents. L'architecte peut toutefois attendre un écrit avant d'engager l'élément suivant ; les délais sont alors prolongés d'autant."),
    titre("Effet de l'approbation"),
    p("L'approbation d'un élément de mission, ou le paiement des honoraires correspondants, vaut accord du client pour poursuivre la mission."),
  ] };
}

function remuneration(c: ContratMOE, k: ConditionsEffectives, ctx: ContexteContrat): ArticleContrat {
  const penalite = c.penalites_retard;
  return { titre: 'Modalités de rémunération', blocs: [
    p("L'architecte est rémunéré exclusivement par le client, sous forme d'honoraires fonction du contenu du programme, de l'étendue de la mission et de la complexité de l'opération. Ils se décomposent ainsi :"),
    ...tableauHonoraires(c, k.tva_rate),
    ...tableauGroupement(c, ctx, k.tva_rate),
    ...(k.taux_horaire_ht ? [p(`Le taux horaire de l'architecte, applicable aux prestations supplémentaires, est de ${euros(k.taux_horaire_ht)} HT, soit ${euros(cents(k.taux_horaire_ht * (1 + k.tva_rate / 100)))} TTC.`)] : []),
    p(`Les honoraires sont facturés au taux de TVA en vigueur à la date de facturation, soit ${pourcent(k.tva_rate)} au jour de la signature. Ils comprennent les frais directs liés à la mission (déplacements, reproduction courante).`),
    p(`Révision : les honoraires sont révisés chaque année, à la date anniversaire du contrat, par application de l'indice ${c.indice_revision || 'BT01'}, l'indice de référence étant le dernier publié à la date de signature.`),
    p("En cas d'interruption définitive de la mission, le solde dû est calculé selon la valeur des éléments de mission ci-dessus et leur avancement. Il est complété par l'indemnité prévue à l'article 15 en cas de résiliation sans faute de l'architecte."),
    titre('Prestations supplémentaires'),
    p("Toute augmentation de la mission, toute remise en cause du programme, du calendrier ou de documents approuvés, tout changement du mode de dévolution, tout permis modificatif demandé par le client ou imposé par un tiers, et toute prestation due à la défaillance d'une entreprise ou à un aléa imprévisible donnent lieu à un avenant qui fixe les honoraires correspondants."),
    p("Le dépassement de la durée des travaux qui n'est pas imputable à l'architecte donne lieu à des honoraires supplémentaires au titre du temps de présence prolongé sur le chantier. Le client peut en répercuter le montant à l'entreprise responsable si le contrat de travaux le prévoit."),
    titre("Pénalités applicables à l'architecte"),
    ...(penalite ? [
      p(`En cas de retard qui lui est imputable, l'architecte encourt une pénalité de ${euros(penalite)} par jour de retard, à compter du lendemain de l'expiration du délai d'exécution, dans la limite de ${pourcent(k.penalite_plafond_pct)} des honoraires de l'élément de mission en retard. Ces pénalités sont libératoires.`),
      p("Aucune pénalité n'est due si le retard est imputable au client ou à un cas de force majeure, c'est-à-dire à un événement échappant au contrôle de la partie qui le subit, imprévisible à la signature et dont les effets ne peuvent être évités."),
    ] : [p("Les parties ne prévoient pas de pénalité forfaitaire de retard à la charge de l'architecte.")]),
  ] };
}

function reglement(c: ContratMOE, k: ConditionsEffectives, consommateur: boolean): ArticleContrat {
  const det = lignesHonoraires(c).filter(l => phasesDeMission(l.mission).includes('det') && l.mission.duree_jours && l.ht > 0);
  const interets = consommateur
    ? 'des intérêts moratoires au taux légal sont dus, sans mise en demeure préalable'
    : c.type_moa === 'public'
      ? "des intérêts moratoires sont dus de plein droit au taux de refinancement de la Banque centrale européenne majoré de huit points, ainsi qu'une indemnité forfaitaire de 40 euros pour frais de recouvrement"
      : "des intérêts moratoires sont dus de plein droit à trois fois le taux d'intérêt légal, ainsi qu'une indemnité forfaitaire de 40 euros pour frais de recouvrement";
  return { titre: 'Modalités de règlement', blocs: [
    titre('Échelonnement des paiements'),
    p("Les honoraires sont payables à l'avancement de la mission. La rémunération de chaque élément de mission est due à la remise de la prestation au client. Un élément en cours peut donner lieu à un acompte proportionnel à son avancement."),
    ...det.map(l => {
      const mois = Math.max(1, Math.round((l.mission.duree_jours ?? 0) / JOURS_PAR_MOIS));
      const ttc = cents(l.ht * (1 + k.tva_rate / 100));
      return p(`Par exception, l'élément « ${l.mission.name} »${l.mission.tranche ? ` (${l.mission.tranche})` : ''} est réglé par acomptes mensuels sur la durée du chantier, soit, pour la durée prévisionnelle, ${mois > 1 ? `${mois} acomptes d'environ ${euros(cents(ttc / mois))} TTC` : `un acompte de ${euros(ttc)} TTC`}.`);
    }),
    p("Les honoraires fixés par avenant sont payés à l'avancement des prestations concernées."),
    titre('Délai de paiement'),
    p(`Le client règle les sommes dues dans un délai de ${jours(k.delai_paiement_jours)} à compter de la réception de la facture. Passé ce délai, ${interets}.`),
  ] };
}

function obligations(c: ContratMOE, consommateur: boolean, complete: boolean): ArticleContrat {
  const publicMoa = c.type_moa === 'public';
  return { titre: 'Droits et obligations des parties', blocs: [
    p("Outre les stipulations du présent contrat, les parties respectent les lois et règlements en vigueur, notamment :"),
    liste(
      "la loi n° 77-2 du 3 janvier 1977 sur l'architecture et ses décrets d'application, en particulier le code de déontologie des architectes ;",
      "la loi n° 78-12 du 4 janvier 1978 relative à la responsabilité et à l'assurance dans le domaine de la construction (articles 1792 et suivants du code civil, L. 241-1 et suivants du code des assurances) ;",
      publicMoa ? 'le code de la commande publique.' : "la loi n° 75-1334 du 31 décembre 1975 relative à la sous-traitance.",
    ),
    titre('Droits et obligations du client'),
    intertitre('Sécurité et protection de la santé'),
    p("Une coordination en matière de sécurité et de protection de la santé est organisée pour tout chantier où interviennent plusieurs entreprises ou travailleurs indépendants, sous-traitants inclus (articles L. 4532-2 et suivants du code du travail), au cours de la conception comme de la réalisation. Le client désigne et rémunère le coordonnateur SPS, dont la mission n'est pas comprise dans le présent contrat."),
    intertitre('Études complémentaires'),
    p("Le client fait réaliser et remet à l'architecte, dans des délais compatibles avec sa mission, les études de sol, les études thermiques et les diagnostics nécessaires qui ne figurent pas à l'article 5. Si l'intervention d'autres spécialistes devient nécessaire ou est conseillée par l'architecte, les dépenses correspondantes sont à la charge du client."),
    ...(publicMoa ? [] : [
      intertitre('Garantie de paiement des entrepreneurs'),
      p("Le client déclare avoir été informé de l'obligation de garantir aux entrepreneurs le paiement des sommes dues lorsqu'elles dépassent 12 000 euros, dans les conditions et limites de l'article 1799-1 du code civil."),
    ]),
    intertitre('Sous-traitance des entreprises'),
    p("Le client déclare avoir été informé que l'entrepreneur qui sous-traite doit faire accepter ses sous-traitants et agréer leurs conditions de paiement et, à défaut de paiement direct ou de délégation, justifier d'une caution personnelle et solidaire garantissant les sommes qui leur sont dues (loi n° 75-1334 du 31 décembre 1975)."),
    intertitre('État des existants et des avoisinants'),
    p("Le client déclare avoir été informé de la nécessité de faire établir, avant toute intervention, un constat contradictoire de l'état des ouvrages existants et des avoisinants : par un expert désigné par le tribunal (référé préventif) ou, pour les opérations de moindre importance, par un commissaire de justice, les parties concernées ayant été convoquées."),
    intertitre("Recours contre l'autorisation d'urbanisme"),
    p("Le client informe sans délai et par écrit l'architecte de tout recours contre l'autorisation d'urbanisme. La mission est alors suspendue dans les conditions de l'article 13."),
    ...(complete ? [] : [
      intertitre('Suite de la mission'),
      p("La mission étant partielle, le client communique à l'architecte les coordonnées et l'attestation d'assurance du professionnel chargé des phases suivantes. Il lui transmet les études d'exécution, afin que l'architecte puisse vérifier que les documents d'exécution et l'ouvrage respectent le projet architectural qu'il a conçu."),
    ]),
    ...(consommateur ? [] : [
      intertitre('Publicité et mise en concurrence'),
      p("Le client assume seul les obligations de publicité, de mise en concurrence et de passation des marchés liés à l'opération. Il lui appartient de vérifier s'il est soumis au code de la commande publique du fait de sa nature ou de son financement. L'architecte n'est tenu, à ce titre, qu'à une obligation de conseil général."),
    ]),
    ...(consommateur ? [
      titre('Droit de rétractation'),
      p("Lorsque le contrat est conclu à distance ou hors de l'établissement de l'architecte, le client consommateur dispose d'un délai de quatorze jours à compter de la signature pour se rétracter, sans motif ni pénalité, par toute déclaration dénuée d'ambiguïté adressée à l'architecte (articles L. 221-18 et suivants du code de la consommation). Dans le cas d'un contrat conclu hors établissement, aucun paiement ne peut être reçu avant l'expiration d'un délai de sept jours."),
      p("Si le client demande expressément que la mission commence avant la fin du délai de rétractation puis se rétracte, il règle les prestations fournies jusqu'à cette date."),
      p('[  ]  Je demande que la mission commence avant la fin du délai de rétractation. Date et signature du client : ..............................'),
    ] : []),
    titre("Droits et obligations de l'architecte"),
    intertitre('Information du client'),
    p("L'architecte fournit au client toutes les informations utiles sur le déroulement de sa mission et l'informe par écrit de toute évolution significative du coût de l'opération. Pendant les travaux, sauf urgence liée à la sécurité des personnes ou des biens, toute décision entraînant un supplément de dépenses fait l'objet d'un accord écrit préalable du client."),
    intertitre('Réglementation thermique et environnementale'),
    p("L'opération respecte la réglementation thermique ou environnementale en vigueur à la date de dépôt de l'autorisation d'urbanisme. L'architecte est tenu à cet égard d'une obligation de moyens. Les consommations théoriques issues des logiciels de calcul ne l'engagent pas sur les consommations réelles, qui dépendent du comportement des occupants et du climat."),
    intertitre('Données personnelles'),
    p("L'architecte traite les données personnelles du client pour les seuls besoins du contrat et de ses obligations légales. Elles ne sont transmises qu'aux intervenants de l'opération et aux administrations concernées, et conservées pendant la durée des responsabilités légales. Le client dispose des droits d'accès, de rectification, d'effacement et d'opposition prévus par le règlement (UE) 2016/679, qu'il exerce auprès de l'architecte aux coordonnées de l'article 1."),
  ] };
}

function assurances(c: ContratMOE, ctx: ContexteContrat): ArticleContrat {
  const { assureur, police } = assuranceDuContrat(c, ctx.settings);
  return { titre: "Obligations d'assurance des parties", blocs: [
    titre('Assurances du client'),
    p(c.type_moa === 'public'
      ? "Le maître d'ouvrage a été informé de la possibilité de souscrire une assurance de dommages à l'ouvrage, ainsi que des garanties complémentaires couvrant les dommages aux existants et aux avoisinants."
      : "Le client déclare avoir été informé de l'obligation de souscrire, avant l'ouverture du chantier, une assurance de dommages à l'ouvrage (article L. 242-1 du code des assurances), et de la possibilité de souscrire des garanties complémentaires couvrant les dommages aux existants et aux avoisinants."),
    p("L'information sur les garanties et exclusions de ces assurances relève de l'assureur."),
    titre("Assurances de l'architecte"),
    p("L'architecte assume sa responsabilité professionnelle, telle que définie notamment par les articles 1792, 1792-2, 1792-3 et 1792-4-1 du code civil, dans les limites de la mission qui lui est confiée. Pour ses autres responsabilités professionnelles, il ne peut être tenu responsable, ni solidairement ni in solidum, des dommages imputables aux autres intervenants. Il supporte les conséquences financières de sa responsabilité dans les limites des plafonds de garantie de son contrat d'assurance."),
    p(`L'architecte est assuré auprès de : ${assureur || A_COMPLETER}, contrat n° ${police || A_COMPLETER}. L'attestation d'assurance est jointe au présent contrat.`),
  ] };
}

/** Assurance du contrat, à défaut celle des réglages du cabinet (adhésion MAF). */
export function assuranceDuContrat(c: Partial<ContratMOE>, s: AgencySettings): { assureur?: string; police?: string } {
  const maf = s.maf_enabled ? s.maf_numero_adherent || undefined : undefined;
  const assureur = c.assureur || (maf ? 'MAF' : undefined);
  // Le numéro d'adhérent MAF ne vaut que pour la MAF, jamais pour un autre assureur saisi.
  return { assureur, police: c.numero_police || (/\bMAF\b|mutuelle des architectes/i.test(assureur ?? '') ? maf : undefined) };
}

function propriete(c: ContratMOE): ArticleContrat {
  return { titre: 'Propriété intellectuelle', blocs: c.clause_propriete_intellectuelle === false
    ? [p("Les droits de propriété intellectuelle de l'architecte sur son œuvre sont régis par le code de la propriété intellectuelle.")]
    : [
      p("Les plans, documents et créations de l'architecte demeurent sa propriété intellectuelle. Le client est titulaire du droit de réaliser le projet, en un seul exemplaire, dès lors qu'il est à jour du paiement des honoraires correspondant à la mission réalisée. Il ne peut faire usage de prestations dont il n'a pas réglé les honoraires."),
      p("Si le client poursuit l'opération sans le concours de l'architecte auteur du projet, il respecte son œuvre et se rapproche de lui avant toute modification."),
      p("L'architecte peut photographier le bâtiment, y compris les espaces intérieurs, dans des conditions définies avec le client. Le nom de l'architecte et la date d'achèvement de l'ouvrage sont apposés sur l'une des façades extérieures, en application de l'article L. 650-2 du code du patrimoine, selon des modalités convenues entre les parties."),
    ] };
}

function suspension(): ArticleContrat {
  return { titre: 'Suspension de la mission', blocs: [
    p("La suspension de la mission peut être demandée par l'une ou l'autre des parties, soit en cas d'événement extérieur mettant en cause le déroulement de l'opération, soit en cas de manquement de l'autre partie à ses obligations (retard de règlement, non-respect des délais de remise ou d'approbation des documents). Dans ce second cas, elle n'intervient qu'après une mise en demeure par lettre recommandée avec avis de réception, restée infructueuse pendant quinze jours."),
    p("La suspension est notifiée à l'autre partie par lettre recommandée avec avis de réception. Sauf accord contraire, les honoraires sont alors réglés à proportion des prestations exécutées et des frais avancés."),
    p("À la reprise de la mission, les honoraires déjà versés viennent en déduction de la rémunération totale ; un avenant en précise si besoin les conditions. À défaut de reprise dans les trois mois de la notification, et sauf accord contraire, le contrat est réputé résilié. Les parties fixent à l'amiable l'indemnisation de l'architecte ; à défaut, l'article 15 s'applique selon que la suspension résulte ou non d'une faute de l'architecte."),
  ] };
}

function litiges(c: ContratMOE, k: ConditionsEffectives, consommateur: boolean): ArticleContrat {
  return { titre: 'Litiges', blocs: [
    ...(consommateur ? [
      p(`Après une réclamation écrite adressée à l'architecte et restée sans suite ou sans solution, le client consommateur peut saisir gratuitement le médiateur de la consommation : ${k.mediateur || A_COMPLETER}. La liste des médiateurs référencés figure sur le portail de la médiation de la consommation du ministère de l'économie. Cette saisine n'est pas possible si l'assureur de l'architecte a déclaré prendre en charge le sinistre.`),
    ] : c.clause_mediation ? [
      p("Les parties recherchent d'abord une solution amiable et recourent si besoin à la médiation avant toute procédure judiciaire."),
    ] : []),
    p("En cas de différend portant sur le respect des clauses du présent contrat, les parties conviennent de saisir pour avis ou conciliation le Conseil régional de l'Ordre des architectes dont relève l'architecte, avant toute procédure judiciaire, sauf mesure conservatoire. En matière de recouvrement d'honoraires, cette saisine est facultative."),
  ] };
}

function resiliation(c: ContratMOE, k: ConditionsEffectives): ArticleContrat {
  const du = "des honoraires correspondant aux missions exécutées et des frais engagés au jour de la résiliation, conformément à l'article 8 ;";
  return { titre: 'Résiliation du contrat', blocs: [
    titre("Résiliation d'un commun accord"),
    p("Les parties peuvent décider ensemble de résilier le contrat, par un écrit qui fixe les modalités de paiement des prestations et de remboursement éventuel des frais."),
    titre("Résiliation sans faute de l'architecte"),
    p("Le client peut mettre fin au contrat pour un motif autre qu'une faute de l'architecte. L'architecte a alors droit au paiement :"),
    liste(du, "des intérêts moratoires prévus à l'article 9 ;",
      `d'une indemnité de résiliation égale à ${pourcent(k.indemnite_resiliation_pct)} de la part des honoraires qui lui aurait été versée si sa mission n'avait pas été interrompue.`),
    titre("Résiliation pour indisponibilité de l'architecte"),
    p("Si, par suite de maladie grave, de décès ou de toute autre cause sérieuse indépendante de sa volonté, l'architecte ne peut achever sa mission, le contrat est résilié. Le client peut accepter sa continuation par les ayants droit architectes. À sa demande, le Conseil régional de l'Ordre peut lui proposer une liste d'architectes susceptibles de reprendre la mission."),
    titre('Résiliation pour faute'),
    p("Le contrat est résilié par la partie qui n'est pas en faute, quinze jours après une mise en demeure restée sans effet, notifiée par lettre recommandée avec avis de réception et déclarant l'intention d'user de la présente clause. Une seconde lettre recommandée avec avis de réception prononce la résiliation."),
    intertitre("À l'initiative du client"),
    p("En cas de faute de l'architecte, celui-ci a droit au paiement :"),
    liste(du, "des intérêts moratoires prévus à l'article 9."),
    p("Il ne peut prétendre à aucune indemnité de résiliation."),
    intertitre("À l'initiative de l'architecte"),
    p("L'architecte ne peut résilier le contrat que pour des motifs justes et raisonnables, tels que :"),
    liste('la perte de confiance manifestée par le client ;', "l'immixtion du client dans l'exécution de la mission ;",
      "l'impossibilité pour l'architecte de respecter les règles de son art, sa déontologie ou les dispositions légales et réglementaires ;",
      "le choix imposé par le client d'une entreprise ne présentant pas les garanties indispensables à la bonne exécution de l'ouvrage ;",
      "la violation par le client d'une ou de plusieurs clauses du contrat."),
    p("Il a alors droit au paiement des honoraires et frais dus au jour de la résiliation et des intérêts moratoires."),
    ...(c.clause_resiliation?.trim() ? [titre('Conditions particulières'), ...c.clause_resiliation.split('\n').map(l => l.trim()).filter(Boolean).map(p)] : []),
  ] };
}

/** Mission complète : de la conception à la réception, direction des travaux comprise. */
export function estMissionComplete(c: ContratMOE): boolean {
  const phases = new Set(missionsIncluses(c).flatMap(phasesDeMission));
  return (phases.has('aps') || phases.has('apd') || phases.has('esq')) && phases.has('pro')
    && phases.has('act') && phases.has('det') && phases.has('aor');
}

/** Intitulés des annexes, dans l'ordre d'impression (conventions du groupement, puis plan et photos). */
export function annexesDuContrat(c: ContratMOE, ctx: ContexteContrat, avecIllustrations: boolean): string[] {
  return [
    ...conventionsDuContrat(c, ctx).map(cv => `${cv.titre.charAt(0).toLowerCase()}${cv.titre.slice(1)}${cv.type === 'sous_traitance' ? ` avec ${cv.parties[1].nom}` : ''}`),
    ...(avecIllustrations ? ['plan et photos'] : []),
  ];
}

/** Les quinze articles du contrat. Leur numéro est leur rang : le texte y renvoie (articles 5, 6, 8, 9, 13, 15). */
export function articlesDuContrat(c: ContratMOE, ctx: ContexteContrat, annexes: string[] = []): ArticleContrat[] {
  const k = conditionsDuContrat(c);
  const consommateur = estConsommateur(c, ctx);
  const complete = estMissionComplete(c);
  return [
    parties(c, ctx), projet(c, complete), pieces(c, annexes), budget(c, k), missions(c, k),
    delais(c, k, complete), approbation(), remuneration(c, k, ctx), reglement(c, k, consommateur),
    obligations(c, consommateur, complete), assurances(c, ctx), propriete(c), suspension(),
    litiges(c, k, consommateur), resiliation(c, k),
  ];
}
