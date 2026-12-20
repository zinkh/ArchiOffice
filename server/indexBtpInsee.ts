// ── Index BTP de l'INSEE : synchronisation ───────────────────────────────────
// Source : service web SDMX 2.1 de la Banque de données macro-économiques
// (BDM), gratuit et sans clé. Un seul appel ramène TOUTES les séries du flux
// INDEX-BT-TP-DIV-IM-2010 (index BT, TP et divers de la construction, base
// 2010), sans liste d'idbank à tenir à jour :
//   https://bdm.insee.fr/series/sdmx/data/INDEX-BT-TP-DIV-IM-2010?startPeriod=AAAA-MM
// Chaque <Series> porte CONSTRUCTION_ACTIVITE (le code : BT01, TP10a...),
// INDICATEUR (BT, TP, ID_CONSTRUCTION, IM_CONSTRUCTION), IDBANK, TITLE_FR et
// SERIE_ARRETEE ; chaque <Obs> TIME_PERIOD, OBS_VALUE et OBS_QUAL (DEF pour une
// valeur définitive, autre chose pour une valeur provisoire).
//
// Les tables sont globales (`ref_index_btp_*`, supabase/migrate_index_btp.sql) :
// une synchronisation sert tous les cabinets. Elle tourne une fois par mois,
// après la parution INSEE (le INDEX_BTP_SYNC_JOUR du mois à 12 h, 15 par
// défaut, 0 la coupe ; retentée chaque jour si la parution tarde), et sur
// demande (POST /api/index-btp/sync). Les deux dernières années sont relues à
// chaque passage : une valeur provisoire devenue définitive, ou corrigée, est
// mise à jour et sa valeur précédente gardée.
import { XMLParser } from 'fast-xml-parser';
import { fetchWithTimeout } from './fetchWithTimeout';

export const INSEE_BDM_URL = process.env.INSEE_BDM_URL || 'https://bdm.insee.fr/series/sdmx';
export const FLUX_INDEX_BTP = 'INDEX-BT-TP-DIV-IM-2010';
/** Première période relue quand la table est vide : le début de la base 2010. */
export const PERIODE_HISTORIQUE = '2010-01';
const MOIS_RELUS = 24;
const PAGE = 1000;
const LOT_UPSERT = 500;

export interface SerieInsee {
  code: string;
  famille: 'BT' | 'TP' | 'divers';
  libelle: string;
  idbank: string | null;
  arretee: boolean;
  observations: { periode: string; valeur: number; statut: 'provisoire' | 'definitif'; obs_qual: string | null }[];
}

export interface BilanSync {
  ok: boolean;
  nb_series: number;
  nb_valeurs: number;
  nb_nouvelles: number;
  nb_revisees: number;
  derniere_periode: string | null;
  erreur?: string;
}

const asArray = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

/** Code d'index normalisé : BT16B, TP10A (l'INSEE écrit BT16b dans les titres). */
const normaliserCode = (c: unknown): string => String(c ?? '').trim().toUpperCase();

function famille(indicateur: string, code: string): SerieInsee['famille'] {
  if (indicateur === 'BT' || /^BT\d/.test(code)) return 'BT';
  if (indicateur === 'TP' || /^TP\d/.test(code)) return 'TP';
  return 'divers';
}

/** Libellé court : « Tous corps d'état » dans « Index du bâtiment - BT01 - Tous corps d'état - Base 2010 ». */
function libelleCourt(titre: string, code: string): string {
  const parts = titre.split(/\s+[-–]\s+/);
  const i = parts.findIndex((p) => normaliserCode(p) === code);
  const reste = (i >= 0 ? parts.slice(i + 1) : parts.slice(1)).filter((p) => !/^Base\s+\d{4}$/i.test(p.trim()));
  return (reste.join(' - ') || titre).trim().slice(0, 300);
}

/** Lit la réponse SDMX-ML (StructureSpecificData) du flux des index BTP. */
export function parserSdmxIndexBtp(xml: string): SerieInsee[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    removeNSPrefix: true,
    parseAttributeValue: false,
    isArray: (name) => name === 'Series' || name === 'Obs',
  });
  const doc = parser.parse(xml);
  const racine = doc?.StructureSpecificData ?? doc?.GenericData ?? doc;
  const series: SerieInsee[] = [];
  for (const dataSet of asArray(racine?.DataSet)) {
    for (const s of asArray<any>(dataSet?.Series)) {
      const code = normaliserCode(s.CONSTRUCTION_ACTIVITE);
      if (!/^[A-Z0-9]{2,8}$/.test(code) || code === 'SO') continue; // SO : indice de réactualisation, pas un index de révision
      const observations: SerieInsee['observations'] = [];
      for (const o of asArray<any>(s.Obs)) {
        const periode = String(o.TIME_PERIOD ?? '');
        const valeur = Number(String(o.OBS_VALUE ?? '').replace(',', '.'));
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periode) || !(valeur > 0)) continue;
        const qual = o.OBS_QUAL ? String(o.OBS_QUAL) : null;
        observations.push({ periode, valeur, statut: qual === 'DEF' ? 'definitif' : 'provisoire', obs_qual: qual });
      }
      series.push({
        code,
        famille: famille(String(s.INDICATEUR ?? ''), code),
        libelle: libelleCourt(String(s.TITLE_FR ?? ''), code),
        idbank: s.IDBANK ? String(s.IDBANK) : null,
        arretee: String(s.SERIE_ARRETEE ?? '').toUpperCase() === 'TRUE',
        observations,
      });
    }
  }
  return series;
}

export async function telechargerIndexBtp(depuis: string, fetcher: typeof fetchWithTimeout = fetchWithTimeout): Promise<SerieInsee[]> {
  const url = `${INSEE_BDM_URL}/data/${FLUX_INDEX_BTP}?startPeriod=${encodeURIComponent(depuis)}`;
  const res = await fetcher(url, { headers: { Accept: 'application/vnd.sdmx.structurespecificdata+xml;version=2.1, application/xml' } }, 60_000);
  if (!res.ok) throw new Error(`INSEE a répondu ${res.status}`);
  const series = parserSdmxIndexBtp(await res.text());
  if (!series.length) throw new Error("La réponse de l'INSEE ne contient aucun index.");
  return series;
}

const moisAvant = (n: number, d = new Date()): string => {
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() - n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
};

async function lireTout(supabaseAdmin: any, depuis: string): Promise<Map<string, any>> {
  const existantes = new Map<string, any>();
  for (let debut = 0; ; debut += PAGE) {
    const { data, error } = await supabaseAdmin.from('ref_index_btp_valeurs')
      .select('code, periode, valeur, statut, source')
      .gte('periode', depuis)
      .order('code').order('periode')
      .range(debut, debut + PAGE - 1);
    if (error) throw error;
    for (const v of data ?? []) existantes.set(`${v.code}|${v.periode}`, v);
    if (!data || data.length < PAGE) break;
  }
  return existantes;
}

/**
 * Enregistre les séries lues : catalogue, puis valeurs (nouvelles ou changées
 * seulement). Une saisie manuelle de secours est remplacée dès que l'INSEE
 * publie le mois.
 */
export async function enregistrerSeries(supabaseAdmin: any, series: SerieInsee[], depuis: string): Promise<Omit<BilanSync, 'ok'>> {
  const maintenant = new Date().toISOString();
  const catalogue = series.map((s) => ({
    code: s.code, famille: s.famille, libelle: s.libelle, idbank: s.idbank, arretee: s.arretee,
    derniere_periode: s.observations.reduce<string | null>((m, o) => (!m || o.periode > m ? o.periode : m), null),
    updated_at: maintenant,
  }));
  const { error: errCat } = await supabaseAdmin.from('ref_index_btp_series').upsert(catalogue, { onConflict: 'code' });
  if (errCat) throw errCat;

  const existantes = await lireTout(supabaseAdmin, depuis);
  const lignes: any[] = [];
  let nouvelles = 0;
  let revisees = 0;
  let nbValeurs = 0;
  for (const s of series) {
    for (const o of s.observations) {
      nbValeurs += 1;
      const avant = existantes.get(`${s.code}|${o.periode}`);
      const valeur = Math.round(o.valeur * 10000) / 10000;
      if (avant && Number(avant.valeur) === valeur && avant.statut === o.statut && avant.source === 'insee') continue;
      if (!avant) nouvelles += 1;
      else if (Number(avant.valeur) !== valeur || avant.statut !== o.statut) revisees += 1;
      lignes.push({
        code: s.code, periode: o.periode, valeur, statut: o.statut, source: 'insee', obs_qual: o.obs_qual,
        valeur_precedente: avant && Number(avant.valeur) !== valeur ? Number(avant.valeur) : (avant ? undefined : null),
        revise_le: avant ? maintenant : null,
        updated_at: maintenant,
      });
    }
  }
  for (let i = 0; i < lignes.length; i += LOT_UPSERT) {
    const lot = lignes.slice(i, i + LOT_UPSERT).map((l) => {
      const copie = { ...l };
      if (copie.valeur_precedente === undefined) delete copie.valeur_precedente;
      return copie;
    });
    const { error } = await supabaseAdmin.from('ref_index_btp_valeurs').upsert(lot, { onConflict: 'code,periode' });
    if (error) throw error;
  }
  const derniere = catalogue.reduce<string | null>((m, c) => (c.derniere_periode && (!m || c.derniere_periode > m) ? c.derniere_periode : m), null);
  return { nb_series: series.length, nb_valeurs: nbValeurs, nb_nouvelles: nouvelles, nb_revisees: revisees, derniere_periode: derniere };
}

let enCours: Promise<BilanSync> | null = null;

/** Une synchronisation complète, journalisée ; deux appels simultanés partagent la même. */
export function synchroniserIndexBtp(supabaseAdmin: any, fetcher?: typeof fetchWithTimeout): Promise<BilanSync> {
  if (enCours) return enCours;
  enCours = (async () => {
    const { data: journal } = await supabaseAdmin.from('ref_index_btp_sync').insert({ started_at: new Date().toISOString() }).select('id').maybeSingle();
    let bilan: BilanSync;
    try {
      const { count } = await supabaseAdmin.from('ref_index_btp_valeurs').select('code', { count: 'exact', head: true });
      const depuis = count ? moisAvant(MOIS_RELUS) : PERIODE_HISTORIQUE;
      const series = await telechargerIndexBtp(depuis, fetcher);
      bilan = { ok: true, ...(await enregistrerSeries(supabaseAdmin, series, depuis)) };
    } catch (e: any) {
      console.error('[index-btp] synchronisation INSEE en échec', e?.message ?? e);
      bilan = { ok: false, nb_series: 0, nb_valeurs: 0, nb_nouvelles: 0, nb_revisees: 0, derniere_periode: null, erreur: String(e?.message ?? e).slice(0, 500) };
    }
    if (journal?.id) {
      await supabaseAdmin.from('ref_index_btp_sync')
        .update({ ...bilan, finished_at: new Date().toISOString() })
        .eq('id', journal.id);
    }
    return bilan;
  })().finally(() => { enCours = null; });
  return enCours;
}

/** Jour de parution mensuelle des index BTP par l'INSEE (vers le 15, à 12 h, heure de Paris). */
export const DEFAULT_SYNC_JOUR = 15;
/** Heure UTC à partir de laquelle la parution du jour est tenue pour publiée (12 h à Paris, été comme hiver). */
const HEURE_PARUTION_UTC = 12;
/** Entre deux essais automatiques, au moins 20 h : un essai par jour au plus. */
const ECART_ESSAIS_MS = 20 * 3600 * 1000;
/** Contrôle de l'échéance (une seule lecture du journal), toutes les heures. */
const CONTROLE_MS = 3600 * 1000;

/** Jour du mois de la synchronisation (INDEX_BTP_SYNC_JOUR, 1 à 28, 15 par défaut ; 0 la coupe). */
export const syncJour = (env: NodeJS.ProcessEnv = process.env): number => {
  const brut = env.INDEX_BTP_SYNC_JOUR;
  if (brut === undefined || brut === '') return DEFAULT_SYNC_JOUR;
  const n = Number(brut);
  return Number.isInteger(n) && n >= 0 && n <= 28 ? n : DEFAULT_SYNC_JOUR;
};

/**
 * Dernière période que l'INSEE doit avoir publiée à `maintenant` : la parution
 * du mois M (jour `jour`, 12 h) porte sur le mois M - 2 (celle du 15 décembre
 * donne octobre). Avant la parution du mois, c'est encore M - 3.
 */
export function periodeAttendue(maintenant: Date, jour = DEFAULT_SYNC_JOUR): string {
  const parution = Date.UTC(maintenant.getUTCFullYear(), maintenant.getUTCMonth(), jour, HEURE_PARUTION_UTC);
  return moisAvant(maintenant.getTime() >= parution ? 2 : 3, maintenant);
}

export interface EtatSync {
  /** Plus grande période obtenue par une synchronisation réussie (null : jamais). */
  derniere_periode: string | null;
  /** Début du dernier essai, réussi ou non (null : jamais). */
  dernier_essai: string | null;
}

/**
 * Synchronisation mensuelle : due si la table n'a jamais été remplie, ou si la
 * parution du mois est passée et que sa période n'est pas encore en base. Une
 * parution en retard est retentée chaque jour jusqu'à ce qu'elle arrive, sans
 * plus d'un essai par 20 h.
 */
export function synchronisationDue(etat: EtatSync, maintenant: Date, jour = DEFAULT_SYNC_JOUR): boolean {
  if (jour === 0) return false;
  if (etat.dernier_essai && maintenant.getTime() - new Date(etat.dernier_essai).getTime() < ECART_ESSAIS_MS) return false;
  if (!etat.derniere_periode) return true;
  return etat.derniere_periode < periodeAttendue(maintenant, jour);
}

async function lireEtatSync(supabaseAdmin: any): Promise<EtatSync> {
  const [{ data: essai }, { data: reussie }] = await Promise.all([
    supabaseAdmin.from('ref_index_btp_sync').select('started_at').order('started_at', { ascending: false }).limit(1).maybeSingle(),
    supabaseAdmin.from('ref_index_btp_series').select('derniere_periode').order('derniere_periode', { ascending: false }).limit(1).maybeSingle(),
  ]);
  return { derniere_periode: reussie?.derniere_periode ?? null, dernier_essai: essai?.started_at ?? null };
}

/** Un contrôle : synchronise si l'échéance mensuelle est passée. Exporté pour les tests. */
export async function controlerSyncMensuelle(supabaseAdmin: any, maintenant = new Date(), jour = syncJour()): Promise<boolean> {
  const etat = await lireEtatSync(supabaseAdmin);
  if (!synchronisationDue(etat, maintenant, jour)) return false;
  await synchroniserIndexBtp(supabaseAdmin);
  return true;
}

/** Planifie la synchronisation mensuelle (pas en mode hors ligne : le poste n'a pas la table). */
export function startIndexBtpSync(supabaseAdmin: any): void {
  const jour = syncJour();
  if (jour === 0 || process.env.OFFLINE_MODE === 'true' || process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  const controler = () => {
    controlerSyncMensuelle(supabaseAdmin, new Date(), jour).catch((e) => console.error('[index-btp] contrôle de la synchronisation en échec', e?.message ?? e));
  };
  setTimeout(controler, 2 * 60 * 1000).unref();
  setInterval(controler, CONTROLE_MS).unref();
}
