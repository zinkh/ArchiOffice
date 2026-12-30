// Informations détaillées d'un contrat MOE (colonne jsonb `details`) et délais de ses missions, repris
// de la proposition. Logique pure, partagée par le serveur (contrat créé à l'acceptation), la modale
// de contrat et le PDF. Rien n'est inventé : ce que la proposition ne porte pas reste absent.
import type {
  ContratConditions, ContratDetails, ContratErp, ContratJalon, ContratMaitreOuvrage, ContratMOE, ContratMOEMission, Proposal,
} from '../types';
import { isErpOperation } from './erp';
import { planifierProposition } from './planificationMissions';
import { dateDuJour, parsePlanning, toIsoDate } from './proposalPlanning';
import { surfaceExistante, surfaceRehabilitee, operationNature, toSurface } from './proposalSurfaces';
import { estMissionVide, honorairesDuContrat, totalHonoraires } from './totalHonoraires';
import { listeTranches, tranchesActives, trancheDeMission } from './tranches';

const texte = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const nombre = (v: unknown): number | undefined => {
  const n = toSurface(v as string);
  return n > 0 ? n : undefined;
};
const vide = (v: unknown): boolean => v === undefined || v === null;

/** Retire les clés sans valeur : un champ absent de la proposition n'écrase jamais rien. */
function sansVides<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => !vide(v))) as T;
}

/** Complète `base` avec `apport`, clé par clé, sans toucher à une valeur déjà présente (même vidée à la main). */
function completer<T extends object>(base: T | undefined, apport: T | undefined): T {
  const dejaSaisi = Object.fromEntries(Object.entries(base ?? {}).filter(([, v]) => !vide(v)));
  return { ...apport, ...dejaSaisi } as T;
}

export const CONDITIONS_PAR_DEFAUT = {
  tva_rate: 20,
  delai_approbation_jours: 21,
  indemnite_resiliation_pct: 20,
  penalite_plafond_pct: 3,
  devolution: 'lots',
  mediateur: 'CM2C',
} as const satisfies ContratConditions;

const DELAI_PAIEMENT_PRIVE = 7;
const DELAI_PAIEMENT_PUBLIC = 30;

export type ConditionsEffectives = ContratConditions & Required<Pick<ContratConditions, keyof typeof CONDITIONS_PAR_DEFAUT | 'delai_paiement_jours'>>;

/** Conditions appliquées par le contrat : celles saisies, à défaut les valeurs usuelles. */
export function conditionsDuContrat(c: Pick<ContratMOE, 'type_moa' | 'details'>): ConditionsEffectives {
  return {
    ...CONDITIONS_PAR_DEFAUT,
    delai_paiement_jours: c.type_moa === 'public' ? DELAI_PAIEMENT_PUBLIC : DELAI_PAIEMENT_PRIVE,
    ...sansVides(c.details?.conditions ?? {}),
  };
}

/** « MOE-2026-028 » pour la proposition « DEVIS-2026-028 » ; rien si la référence n'a pas cette forme. */
export function numeroDepuisReference(reference: string | null | undefined): string | undefined {
  const suite = (reference ?? '').match(/\d{4}-\d{2,}/)?.[0];
  return suite ? `MOE-${suite}` : undefined;
}

// ─── Délais ──────────────────────────────────────────────────────────────────

type Delais = Pick<ContratMOE, 'date_debut' | 'date_fin' | 'delai_execution' | 'missions_list'>;

/** Nombre de jours entre le démarrage et la fin de la dernière mission ou tâche planifiée. */
export function dureeTotale(missions: ContratMOEMission[] | undefined, jalons: ContratJalon[] | undefined): number {
  const fins = [
    ...(missions ?? []).filter(m => m.incluse && m.duree_jours).map(m => (m.debut_jours ?? 0) + (m.duree_jours ?? 0)),
    ...(jalons ?? []).map(j => j.debut_jours + j.duree_jours),
  ];
  return Math.max(0, ...fins);
}

/** Date ISO du jour `jours` compté depuis `debut` ; rien sans date de démarrage lisible. */
export function dateDepuis(debut: string | null | undefined, jours: number): string | undefined {
  const iso = (debut ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const d = dateDuJour({ dateDebut: iso }, jours);
  return d ? toIsoDate(d) : undefined;
}

/** Nombre de jours de `debut` à `date` (dates ISO), jamais négatif. */
export function joursEntre(debut: string, date: string): number {
  return Math.max(0, Math.round((Date.parse(date.slice(0, 10)) - Date.parse(debut.slice(0, 10))) / 86_400_000));
}

/** Dernier jour d'une période : une mission de 29 jours commencée un lundi 4 finit la veille de la suivante. */
export const finDePeriode = (debut: string | null | undefined, depart: number, duree: number): string | undefined =>
  dateDepuis(debut, depart + Math.max(1, duree) - 1);

/** Délai global et date de fin déduits des missions ; vide quand rien n'est planifié. */
export function echeancesDuContrat(c: Partial<Delais> & Pick<Partial<ContratMOE>, 'details'>): Partial<Delais> {
  const total = dureeTotale(c.missions_list, c.details?.jalons);
  if (total === 0) return {};
  return sansVides({ delai_execution: total, date_fin: finDePeriode(c.date_debut, 0, total) });
}

/**
 * Applique une modification de date ou de délai au contrat. La fin et le délai global suivent, sauf
 * s'ils avaient été saisis à la main (ils ne correspondent alors plus au calcul précédent).
 */
export function avecDelais(c: Partial<ContratMOE>, patch: Partial<ContratMOE>): Partial<ContratMOE> {
  const avant = echeancesDuContrat(c);
  const suite = { ...c, ...patch };
  const apres = echeancesDuContrat(suite);
  const suit = (valeur: unknown, calcul: unknown) => vide(valeur) || valeur === '' || valeur === calcul;
  return {
    ...suite,
    ...(suit(c.delai_execution, avant.delai_execution) && apres.delai_execution ? { delai_execution: apres.delai_execution } : {}),
    ...(suit(c.date_fin?.slice(0, 10), avant.date_fin) && apres.date_fin ? { date_fin: apres.date_fin } : {}),
  };
}

interface Calendrier {
  dateDebut?: string;
  /** Délai et démarrage par identifiant de mission. */
  missions: Map<string, { duree_jours: number; debut_jours: number }>;
  jalons: ContratJalon[];
}

/** Calendrier de la proposition, calculé comme à l'écran et dans son PDF. */
export function calendrierDeProposition(p: Proposal): Calendrier {
  const planning = parsePlanning(p.planning);
  const donnees = totalHonoraires(p).donnees;
  const retenues = new Set((honorairesDuContrat(p).donnees?.missions ?? []).map(m => m.id));
  const actives = tranchesActives(donnees);
  const tranches = listeTranches(donnees);
  const lignes = (donnees?.missions ?? []).filter(m => !estMissionVide(m)).map(m => ({
    id: m.id, designation: m.name || '', ...(actives ? { trancheId: trancheDeMission(m, tranches).id } : {}),
  }));
  const items = planifierProposition(lignes, actives ? tranches : [], planning);
  const missions = new Map(items.filter(i => !i.personnalise).map(i => [
    i.id.replace(/^c_/, ''), { duree_jours: i.dureeJours, debut_jours: i.debutJours },
  ] as const));
  for (const id of missions.keys()) if (!retenues.has(id)) missions.delete(id);
  return {
    dateDebut: planning.dateDebut,
    missions,
    jalons: items.filter(i => i.personnalise).map(i => ({ nom: i.mission, debut_jours: i.debutJours, duree_jours: i.dureeJours })),
  };
}

// ─── Reprise de la proposition ───────────────────────────────────────────────

function maitreOuvrage(p: Proposal): ContratMaitreOuvrage {
  const ville = [texte(p.cp_client), texte(p.ville_client)].filter(Boolean).join(' ');
  const societe = p.is_entreprise ? texte(p.nom_societe) ?? texte(p.client_name) : undefined;
  return sansVides({
    type: p.is_entreprise ? 'societe' as const : p.type_moa === 'prive' ? 'particulier' as const : undefined,
    societe,
    rcs: p.is_entreprise ? texte(p.rcs) : undefined,
    representant: texte(p.representant),
    qualite: texte(p.qualite),
    adresse: [texte(p.adresse_client), ville].filter(Boolean).join(', ') || undefined,
    telephone: [texte(p.telephone), texte(p.portable)].filter(Boolean).join(' / ') || undefined,
    email: texte(p.email_client),
  });
}

function erp(p: Proposal): ContratErp | undefined {
  if (!isErpOperation(p)) return undefined;
  return sansVides({
    etablissement: texte(p.nom_etablissement), type_categorie: texte(p.type_et_cat),
    avant_travaux: texte(p.avant_trav), apres_travaux: texte(p.apres_trav),
    surface_erp: nombre(p.surface_erp), surface_ert: nombre(p.surface_ert),
    effectif_public: nombre(p.effectif_public), effectif_personnel: nombre(p.effectif_personnel),
  });
}

export function detailsDepuisProposition(p: Proposal): ContratDetails {
  const total = totalHonoraires(p);
  const rehabilitation = operationNature(p) === 'rehabilitation';
  const { jalons } = calendrierDeProposition(p);
  // Tranche ferme seule : le brut et la remise du total ne sont pas ceux du contrat, on ne les imprime pas.
  const fermeSeule = total.tranchesActives && honorairesDuContrat(p).montant !== total.netHT;
  const remise = !fermeSeule && total.remise > 0 ? total.remise : undefined;
  return sansVides<ContratDetails>({
    proposition_id: p.id,
    proposition_reference: texte(p.reference),
    proposition_indice: texte(p.ind),
    maitre_ouvrage: maitreOuvrage(p),
    objet: texte(p.projet_detail),
    programme: texte(p.description),
    ref_cadastrale: texte(p.ref_cadastrale),
    surface_terrain: nombre(p.surface_parcelle),
    zone_plu: texte(p.zone_plu),
    type_projet: texte(p.type_projet),
    categorie_projet: texte(p.categorie_projet),
    surface_existante: rehabilitation ? nombre(surfaceExistante(p)) : undefined,
    surface_rehabilitee: rehabilitation ? nombre(surfaceRehabilitee(p)) : undefined,
    surface_extension: rehabilitation ? nombre(p.surface_plancher_ext) : undefined,
    erp: erp(p),
    honoraires_brut: remise ? total.brut : undefined,
    remise,
    jalons: jalons.length > 0 ? jalons : undefined,
    conditions: { tva_rate: total.tauxTVA },
  });
}

function completerDetails(actuel: ContratDetails | undefined, apport: ContratDetails | undefined): ContratDetails {
  return {
    ...completer(actuel, apport),
    maitre_ouvrage: completer(actuel?.maitre_ouvrage, apport?.maitre_ouvrage),
    conditions: completer(actuel?.conditions, apport?.conditions),
  };
}

/** Une autre proposition est choisie : ses informations remplacent, les conditions saisies restent. */
export function appliquerChamps(c: Partial<ContratMOE>, champs: Partial<ContratMOE>): Partial<ContratMOE> {
  const { type_contrat, ...reste } = champs;
  const natureLibre = !c.type_contrat || c.type_contrat === 'construction_neuve' || c.type_contrat === 'rehabilitation';
  return {
    ...c, ...reste,
    ...(type_contrat && natureLibre ? { type_contrat } : {}),
    numero: c.numero || numeroDepuisReference(champs.details?.proposition_reference),
    details: {
      ...(c.details?.prestations !== undefined ? { prestations: c.details.prestations } : {}),
      ...(c.details?.couts_annexes !== undefined ? { couts_annexes: c.details.couts_annexes } : {}),
      ...champs.details,
      conditions: { ...c.details?.conditions, ...champs.details?.conditions },
    },
  };
}

/** Ancienne adresse des travaux, où la commune était répétée (« 1 rue X 54000 Nancy, 54000 Nancy »). */
function adresseRepetee(actuelle: string | undefined, corrigee: string | undefined): boolean {
  return !!actuelle && !!corrigee && actuelle !== corrigee && actuelle.startsWith(`${corrigee}, `) && corrigee.endsWith(actuelle.slice(corrigee.length + 2));
}

/**
 * Complète un contrat avec ce que porte sa proposition, sans rien remplacer de ce qui y est déjà :
 * un contrat créé avant la reprise des délais et du programme les retrouve ainsi à l'ouverture.
 */
export function completerContrat<T extends Partial<ContratMOE>>(c: T, champs: Partial<ContratMOE>): T {
  const { missions_list, cotraitants, sous_traitants, details, date_fin: _f, delai_execution: _d, ...simples } = champs;
  const parId = new Map((missions_list ?? []).map(m => [m.id, m]));
  const missions = c.missions_list?.length
    ? c.missions_list.map(m => {
      const source = parId.get(m.id);
      return m.duree_jours === undefined && source?.duree_jours !== undefined
        ? { ...m, duree_jours: source.duree_jours, debut_jours: source.debut_jours } : m;
    })
    : missions_list ?? c.missions_list;
  const complet = {
    ...completer(c, { numero: numeroDepuisReference(details?.proposition_reference), ...simples } as T),
    ...(adresseRepetee(c.adresse_travaux, champs.adresse_travaux) ? { adresse_travaux: champs.adresse_travaux } : {}),
    missions_list: missions,
    cotraitants: c.cotraitants ?? cotraitants,
    sous_traitants: c.sous_traitants ?? sous_traitants,
    details: completerDetails(c.details, details),
  };
  const echeances = echeancesDuContrat(complet);
  return { ...complet, delai_execution: c.delai_execution ?? echeances.delai_execution, date_fin: c.date_fin ?? echeances.date_fin };
}

const ECART_MONTANT = 1;

/**
 * Proposition d'où vient le contrat : celle qu'il désigne, à défaut celle de son affaire si le client et
 * le montant sont les mêmes (une affaire peut porter un second contrat, sans rapport avec ce devis).
 * Un identifiant vide est un choix : « aucune proposition ».
 */
export function propositionDuContrat(
  c: Partial<ContratMOE>, projets: { id: string; source_proposal_id?: string | null }[], propositions: Proposal[],
): Proposal | undefined {
  const designee = c.details?.proposition_id;
  if (designee !== undefined) return propositions.find(p => p.id === designee);
  const source = c.project_id ? projets.find(p => p.id === c.project_id)?.source_proposal_id : undefined;
  const p = source ? propositions.find(x => x.id === source) : undefined;
  if (!p) return undefined;
  const memeClient = !c.client_id || !p.client_id || c.client_id === p.client_id;
  const memeMontant = !c.montant_honoraires || Math.abs(c.montant_honoraires - honorairesDuContrat(p).montant) <= ECART_MONTANT;
  return memeClient && memeMontant ? p : undefined;
}

/** Un contrat signé ou résilié est figé : on ne complète que les autres. */
export const estModifiable = (c: Pick<Partial<ContratMOE>, 'status'>): boolean => c.status !== 'Signé' && c.status !== 'Résilié';

/** Taux et conditions déjà pratiqués par le cabinet : ceux de son contrat le plus récent qui en porte. */
export function conditionsHabituelles(contrats: Pick<ContratMOE, 'details' | 'created_at'>[]): ContratConditions {
  const recents = [...contrats].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));
  const dernier = <K extends keyof ContratConditions>(cle: K): ContratConditions[K] =>
    recents.map(c => c.details?.conditions?.[cle]).find(v => !vide(v));
  return sansVides({
    taux_horaire_ht: dernier('taux_horaire_ht'),
    reunion_supplementaire_ht: dernier('reunion_supplementaire_ht'),
    mediateur: dernier('mediateur'),
  });
}
