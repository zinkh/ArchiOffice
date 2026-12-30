// Prévisionnel d'honoraires calculé : honoraires de l'affaire x répartition par mission x planning.
// Logique pure, sans accès réseau ni base (la route /api/honoraires-previsionnel l'alimente).
//
// - Études, ACT, AOR et missions complémentaires : une échéance au mois de fin de la mission.
// - VISA et DET : parts égales sur chaque mois de la mission.
// - Ce qui est facturé remplace d'autant ce qui restait à facturer, au mois de la facture.
// - Une mission sans date fiable n'est jamais placée au hasard : elle est signalée et sort du total.
import type { Milestone } from '../types';
import type { EcheanceSynthese, StatutEcheance } from './honorairesPlanning';
import { partAgenceMission } from './repartitionContrat';
import { addDays, scheduleMilestones, toDateString } from './milestoneSchedule';

export interface ReglementMission { mois: string; montant: number; statut: StatutEcheance }

export interface MissionPrevue {
  id: string;
  code: string;
  nom: string;
  /** Part de la mission dans le contrat (%), absente pour une ligne hors contrat. */
  pct: number | null;
  /** Honoraires HT de l'agence sur cette mission. */
  montant: number;
  /** Premier et dernier mois au planning (AAAA-MM), absents si la mission n'est pas datée. */
  debut: string | null;
  fin: string | null;
  reglements: ReglementMission[];
}

export type MotifACompleter = 'contrat' | 'planning' | 'missions';

export interface AffairePrevue {
  project_id: string;
  /** `saisie` : l'échéancier saisi ou importé de l'affaire l'emporte sur le calcul. */
  source: 'calcul' | 'saisie';
  /** Honoraires HT de l'agence, avenants approuvés compris. */
  honoraires: number;
  missions: MissionPrevue[];
  aCompleter: { motif: MotifACompleter; missions: string[]; montant: number } | null;
}

export interface FactureLue {
  id: string;
  status: string;
  amount: number;
  issue_date: string | null;
  invoice_type?: string | null;
  corrects_invoice_id?: string | null;
  mission_id?: string | null;
  mission_name?: string | null;
  phases?: { phase_id?: string; phase_name?: string; montant_phase?: number }[] | null;
}

export interface EcheanceSaisie {
  mission: string | null;
  libelle?: string | null;
  montant_ht: number;
  date_prevue: string;
  statut: StatutEcheance;
}

export interface DonneesAffaire {
  project_id: string;
  /** Honoraires HT du groupement, avenants approuvés compris. */
  honoraires: number;
  contrat: any | null;
  jalons: Milestone[];
  factures: FactureLue[];
  echeances: EcheanceSaisie[];
}

interface MissionContrat { id: string; name: string; pct?: number; incluse?: boolean }
interface Creneaux { debut: string; fin: string; mois: string[] }
interface Ventilation { missionId: string | null; mois: string; montant: number; statut: StatutEcheance }

const CODES_PAR_ID: Record<string, string> = {
  esquisse: 'ESQ', esq: 'ESQ', aps: 'APS', apd: 'APD', avp: 'AVP', pro: 'PRO', projet: 'PRO',
  act: 'ACT', visa: 'VISA', det: 'DET', aor: 'AOR', opc: 'OPC', diag: 'DIAG', diagnostic: 'DIAG',
};
const MISSIONS_MENSUELLES = new Set(['VISA', 'DET']);
const HORS_CONTRAT = 'hors-contrat';

const centimes = (n: number) => Math.round(n * 100);
const normaliser = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** « ESQ », « APS »... d'après le libellé (« Esquisse (ESQ) », « A.P.S. ») puis l'identifiant ; sinon le libellé. */
export function codeMission(id: string | null | undefined, nom: string | null | undefined): string {
  const entreParentheses = /\(([A-Z]{2,5})\)/.exec(nom ?? '')?.[1];
  if (entreParentheses) return entreParentheses;
  return CODES_PAR_ID[normaliser(nom ?? '')] ?? CODES_PAR_ID[normaliser(id ?? '')] ?? (nom || id || '');
}

function moisEntre(debut: string, fin: string): string[] {
  const [a, m] = debut.split('-').map(Number);
  const [af, mf] = fin.split('-').map(Number);
  const nombre = Math.max(1, (af - a) * 12 + (mf - m) + 1);
  return Array.from({ length: nombre }, (_, i) => {
    const rang = m - 1 + i;
    return `${a + Math.floor(rang / 12)}-${String((rang % 12) + 1).padStart(2, '0')}`;
  });
}

/** Partage exact au centime : le reste va à la dernière part. */
function parts(total: number, nombre: number): number[] {
  const part = Math.trunc(total / nombre);
  return Array.from({ length: nombre }, (_, i) => (i === nombre - 1 ? total - part * (nombre - 1) : part));
}

function creneauxParMission(missions: MissionContrat[], jalons: Milestone[]): { creneaux: Map<string, Creneaux>; nonRegle: boolean } {
  const planifies = scheduleMilestones(jalons.filter(j => !!j.due_date));
  const creneaux = new Map<string, Creneaux>();
  const sequentielles: { debut: number; fin: number }[] = [];
  for (const mission of missions) {
    const code = codeMission(mission.id, mission.name);
    const jalon = planifies.find(j => normaliser(j.title) === normaliser(mission.name))
      ?? planifies.find(j => codeMission(null, j.title) === code);
    if (!jalon) continue;
    const debut = toDateString(jalon.start).slice(0, 7);
    const fin = toDateString(addDays(jalon.end, -1)).slice(0, 7);
    if (!MISSIONS_MENSUELLES.has(code)) sequentielles.push({ debut: jalon.start.getTime(), fin: jalon.end.getTime() });
    creneaux.set(mission.id, { debut, fin, mois: MISSIONS_MENSUELLES.has(code) ? moisEntre(debut, fin) : [fin] });
  }
  // Les jalons créés avec l'affaire partent tous du même jour ou presque, pour 30 jours. Des missions qui
  // se suivent (esquisse, APS, AOR...) toutes en cours en même temps : ce planning n'a pas encore été réglé.
  const nonRegle = sequentielles.length > 1
    && Math.max(...sequentielles.map(s => s.debut)) < Math.min(...sequentielles.map(s => s.fin));
  return { creneaux, nonRegle };
}

/** Montants facturés, en centimes, ventilés par mission. `missionId` nul : à imputer dans l'ordre des missions. */
export function ventilerFactures(factures: FactureLue[], missions: Pick<MissionContrat, 'id' | 'name'>[]): Ventilation[] {
  const parId = new Map(factures.map(f => [f.id, f]));
  const trouver = (id?: string | null, nom?: string | null) => {
    if (!id && !nom) return null;
    const code = codeMission(id, nom);
    return (missions.find(m => m.id === id) ?? missions.find(m => codeMission(m.id, m.name) === code))?.id ?? null;
  };
  return factures.flatMap(f => {
    if (!['Sent', 'Paid', 'Overdue'].includes(f.status) || !f.issue_date) return [];
    const corrigee = f.corrects_invoice_id ? parId.get(f.corrects_invoice_id) : undefined;
    // L'avoir d'une facture annulée : la facture est déjà ignorée, le déduire la compterait deux fois.
    if (f.invoice_type === 'avoir' && corrigee?.status === 'Cancelled') return [];
    const total = centimes(Number(f.amount) || 0);
    if (total === 0) return [];
    const commun = { mois: f.issue_date.slice(0, 7), statut: (f.status === 'Paid' ? 'paye' : 'facture') as StatutEcheance };
    const source = f.phases?.length ? f : f.invoice_type === 'avoir' ? corrigee ?? f : f;
    const phases = (source.phases ?? []).filter(p => Number(p.montant_phase));
    const base = phases.reduce((s, p) => s + Number(p.montant_phase), 0);
    if (!phases.length || base === 0) return [{ ...commun, missionId: trouver(source.mission_id, source.mission_name), montant: total }];
    let reste = total;
    return phases.map((p, i) => {
      const montant = i === phases.length - 1 ? reste : Math.round((total * Number(p.montant_phase)) / base);
      reste -= montant;
      return { ...commun, missionId: trouver(p.phase_id, p.phase_name), montant };
    });
  });
}

/** Impute les montants sans mission sur ce qui reste à facturer, mission après mission ; l'excédent reste hors contrat. */
function imputer(ventilation: Ventilation[], missions: MissionContrat[], montants: ReadonlyMap<string, number>): Ventilation[] {
  const reste = new Map(montants);
  const attribuees = ventilation.filter(v => v.missionId);
  for (const v of attribuees) reste.set(v.missionId!, (reste.get(v.missionId!) ?? 0) - v.montant);
  const imputees = ventilation.filter(v => !v.missionId).flatMap(v => {
    let aPlacer = v.montant;
    const morceaux: Ventilation[] = [];
    for (const m of missions) {
      const pris = Math.min(aPlacer, reste.get(m.id) ?? 0);
      if (pris <= 0) continue;
      reste.set(m.id, reste.get(m.id)! - pris);
      aPlacer -= pris;
      morceaux.push({ ...v, missionId: m.id, montant: pris });
    }
    return aPlacer === 0 ? morceaux : [...morceaux, { ...v, missionId: null, montant: aPlacer }];
  });
  return [...attribuees, ...imputees];
}

function regrouper(reglements: ReglementMission[]): ReglementMission[] {
  const cumul = new Map<string, ReglementMission>();
  for (const r of reglements) {
    const cle = `${r.mois}|${r.statut}`;
    cumul.set(cle, { ...r, montant: (cumul.get(cle)?.montant ?? 0) + r.montant });
  }
  return [...cumul.values()].filter(r => r.montant !== 0)
    .map(r => ({ ...r, montant: r.montant / 100 }))
    .sort((a, b) => a.mois.localeCompare(b.mois));
}

const enReglement = (v: Ventilation): ReglementMission => ({ mois: v.mois, montant: v.montant, statut: v.statut });

function depuisSaisie(d: DonneesAffaire): AffairePrevue {
  const groupes = new Map<string, EcheanceSaisie[]>();
  for (const e of d.echeances) {
    const nom = e.mission || e.libelle || '';
    groupes.set(nom, [...(groupes.get(nom) ?? []), e]);
  }
  const missions = [...groupes].map(([nom, liste], i): MissionPrevue => {
    const reglements = regrouper(liste.map(e => ({ mois: e.date_prevue.slice(0, 7), montant: centimes(Number(e.montant_ht)), statut: e.statut })));
    return {
      id: `saisie-${i}`, code: nom ? codeMission(null, nom) : '', nom, pct: null,
      montant: reglements.reduce((s, r) => s + centimes(r.montant), 0) / 100, debut: null, fin: null, reglements,
    };
  });
  return { project_id: d.project_id, source: 'saisie', honoraires: d.honoraires, missions, aCompleter: null };
}

/** Prévisionnel d'une affaire. L'échéancier saisi ou importé, s'il existe, remplace le calcul de l'affaire. */
export function previsionAffaire(d: DonneesAffaire): AffairePrevue {
  if (d.echeances.length) return depuisSaisie(d);
  const missions: MissionContrat[] = (d.contrat?.missions_list ?? []).filter((m: any) => m?.incluse && Number(m.pct) > 0);
  const montants = new Map(missions.map(m => [
    m.id, Math.max(0, centimes((d.honoraires * Number(m.pct) * partAgenceMission(d.contrat, m.id)) / 10000)),
  ]));
  const { creneaux, nonRegle } = creneauxParMission(missions, d.jalons);
  const facture = imputer(ventilerFactures(d.factures, missions), missions, montants);

  const sansDate: string[] = [];
  let montantSansDate = 0;
  const lignes = missions.map((m): MissionPrevue => {
    const montant = montants.get(m.id)!;
    const siennes = facture.filter(v => v.missionId === m.id);
    let dejaFacture = Math.max(0, siennes.reduce((s, v) => s + v.montant, 0));
    const reste = Math.max(0, montant - dejaFacture);
    const creneau = nonRegle ? undefined : creneaux.get(m.id);
    const code = codeMission(m.id, m.name);
    const prevus: ReglementMission[] = [];
    if (creneau) {
      // Les premiers mois de la mission sont soldés d'abord par ce qui est déjà facturé.
      parts(montant, creneau.mois.length).forEach((part, i) => {
        const couvert = Math.min(part, dejaFacture);
        dejaFacture -= couvert;
        prevus.push({ mois: creneau.mois[i], montant: part - couvert, statut: 'prevu' });
      });
    } else if (reste > 0) {
      sansDate.push(code);
      montantSansDate += reste;
    }
    return {
      id: m.id, code, nom: m.name, pct: Number(m.pct), montant: montant / 100,
      debut: creneau?.debut ?? null, fin: creneau?.fin ?? null, reglements: regrouper([...siennes.map(enReglement), ...prevus]),
    };
  });
  const horsContrat = facture.filter(v => !v.missionId);
  if (horsContrat.length) {
    lignes.push({
      id: HORS_CONTRAT, code: '', nom: '', pct: null, montant: horsContrat.reduce((s, v) => s + v.montant, 0) / 100,
      debut: null, fin: null, reglements: regrouper(horsContrat.map(enReglement)),
    });
  }

  const honoraires = [...montants.values()].reduce((s, v) => s + v, 0) / 100;
  const aCompleter: AffairePrevue['aCompleter'] = !missions.length
    ? d.honoraires > 0 ? { motif: 'contrat', missions: [], montant: d.honoraires } : null
    : sansDate.length
      ? { motif: sansDate.length === missions.length || nonRegle ? 'planning' : 'missions', missions: sansDate, montant: montantSansDate / 100 }
      : null;
  return { project_id: d.project_id, source: 'calcul', honoraires, missions: lignes, aCompleter };
}

/** Contrat de référence d'une affaire : le signé, sinon le plus récent qui n'est pas résilié (liste triée du plus récent au plus ancien). */
export function contratDeReference<T extends { status?: string | null }>(contrats: T[]): T | null {
  return contrats.find(c => c.status === 'Signé') ?? contrats.find(c => c.status !== 'Résilié') ?? null;
}

/** Échéances à plat, au format des synthèses du prévisionnel. */
export function echeancesDesAffaires(affaires: AffairePrevue[]): EcheanceSynthese[] {
  return affaires.flatMap(a => a.missions.flatMap(m => m.reglements.map(r => (
    { project_id: a.project_id, date_prevue: `${r.mois}-01`, montant_ht: r.montant, statut: r.statut }
  ))));
}
