// Circuits de validation : lancement, décisions, notifications et relances (côté serveur).
// Le moteur pur (graphe, rejeu des décisions) est dans src/lib/validationCircuit.ts ; ce fichier
// lit et écrit les tables (supabase/migrate_validation_circuits.sql) et prévient les personnes.
//
// Domaines : 'visa' (fiches du suivi VISA) aujourd'hui ; 'facture' et 'situation' plus tard,
// en ajoutant leur adaptateur à OBJETS ci-dessous.
import {
  calculerEtat, donneesEtape, echeanceEtape, enRetard, libelleNoeud, peutDecider, resoudreValideurs, validerGraphe,
  type ActionValidation, type DomaineValidation, type EtatCircuit, type GrapheCircuit, type NoeudCircuit,
} from '../src/lib/validationCircuit';
import { notifyUsers } from './push';
import { sendPlatformMail } from './mailer';
import { tenantMembershipsByUser, listTenantMemberIds } from './tenantMemberships';

type Row = Record<string, any>;

export class RefusValidation extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

/** Intervalle minimal entre deux relances d'une même étape. */
const ECART_RELANCES_MS = 24 * 3_600_000;
const INTERVALLE_PAR_DEFAUT_HEURES = 6;

interface AdaptateurObjet {
  /** Vérifie que l'objet existe dans ce cabinet et cette affaire ; renvoie son libellé. */
  charger: (db: any, tenantId: string, projectId: string, objetId: string) => Promise<{ libelle: string } | null>;
  /** Effet d'un circuit approuvé sur l'objet (facultatif). */
  approuve?: (db: any, tenantId: string, objetId: string) => Promise<void>;
  url: (projectId: string) => string;
  libelle: string;
}

const OBJETS: Partial<Record<DomaineValidation, AdaptateurObjet>> = {
  visa: {
    libelle: 'Visa',
    charger: async (db, tenantId, projectId, objetId) => {
      const { data } = await db.from('visas').select('id, title, entreprise_nom, numero_envoi')
        .eq('id', objetId).eq('tenant_id', tenantId).eq('project_id', projectId).maybeSingle();
      if (!data) return null;
      const envoi = data.numero_envoi ? ` (envoi n° ${data.numero_envoi})` : '';
      return { libelle: `${data.entreprise_nom || data.title || 'Fiche VISA'}${envoi}` };
    },
    // Un circuit approuvé date le visa s'il ne l'est pas encore ; les états des documents restent
    // ceux saisis par le cabinet.
    approuve: async (db, tenantId, objetId) => {
      const { data } = await db.from('visas').select('id, date_visa').eq('id', objetId).eq('tenant_id', tenantId).maybeSingle();
      if (data && !data.date_visa) {
        await db.from('visas').update({ date_visa: new Date().toISOString().slice(0, 10) }).eq('id', objetId).eq('tenant_id', tenantId);
      }
    },
    url: projectId => `/projects/${encodeURIComponent(projectId)}?tab=visa`,
  },
};

export const domaineDisponible = (d: DomaineValidation) => !!OBJETS[d];

/** Membres du cabinet (invités exclus) et rôle tenu dans CE cabinet. */
export async function membresCabinet(db: any, tenantId: string): Promise<{ user_id: string; role: string | null }[]> {
  const [ids, adhesions] = await Promise.all([listTenantMemberIds(db, tenantId), tenantMembershipsByUser(db, tenantId)]);
  let roles = new Map<string, string | null>();
  const sansAdhesion = ids.filter(id => !adhesions.has(id));
  if (sansAdhesion.length) {
    const { data } = await db.from('profiles').select('id, role').in('id', sansAdhesion);
    roles = new Map(((data ?? []) as Row[]).map(p => [String(p.id), p.role ?? null]));
  }
  return ids.map(id => ({ user_id: id, role: adhesions.get(id)?.role ?? roles.get(id) ?? null }));
}

async function chargerActions(db: any, tenantId: string, instanceId: string): Promise<Row[]> {
  const { data, error } = await db.from('validation_actions').select('id, node_id, user_id, user_nom, decision, commentaire, created_at')
    .eq('tenant_id', tenantId).eq('instance_id', instanceId);
  if (error) throw error;
  return ((data ?? []) as Row[]).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
}

export function etatInstance(instance: Row, actions: Row[]): EtatCircuit {
  const etat = calculerEtat(instance.graphe as GrapheCircuit, actions as ActionValidation[], instance.lance_le, instance.valideurs ?? {});
  // Une instance annulée reste annulée, quelles que soient ses décisions.
  return instance.statut === 'annule' ? { ...etat, statut: 'annule', actives: [] } : etat;
}

const noeud = (instance: Row, id: string): NoeudCircuit | undefined =>
  ((instance.graphe as GrapheCircuit).nodes ?? []).find(n => n.id === id);

function attendusDe(instance: Row, etat: EtatCircuit): string[] {
  const ids = new Set<string>();
  for (const a of etat.actives) {
    const n = noeud(instance, a.node_id);
    if (!n) continue;
    const d = donneesEtape(n);
    for (const u of (instance.valideurs?.[a.node_id] ?? []) as string[]) if (peutDecider(a, [u], d.regle, u)) ids.add(u);
  }
  return [...ids];
}

/** Réponse détaillée d'une instance pour l'écran : état recalculé, décisions, droits de la personne. */
export async function detailInstance(db: any, tenantId: string, instance: Row, userId: string) {
  const actions = await chargerActions(db, tenantId, instance.id);
  const etat = etatInstance(instance, actions);
  const maintenant = new Date();
  return {
    id: instance.id,
    circuit_id: instance.circuit_id,
    circuit_nom: instance.circuit_nom,
    domaine: instance.domaine,
    objet_id: instance.objet_id,
    project_id: instance.project_id,
    graphe: instance.graphe,
    valideurs: instance.valideurs ?? {},
    statut: etat.statut,
    lance_par: instance.lance_par,
    lance_le: instance.lance_le,
    termine_le: instance.termine_le ?? etat.termine_at,
    approuvees: etat.approuvees,
    rejetees: etat.rejetees,
    actives: etat.actives.map(a => {
      const n = noeud(instance, a.node_id);
      const d = n ? donneesEtape(n) : null;
      const valideurs = (instance.valideurs?.[a.node_id] ?? []) as string[];
      return {
        ...a,
        libelle: n ? libelleNoeud(n) : a.node_id,
        regle: d?.regle ?? 'un',
        valideurs,
        echeance: d ? echeanceEtape(a, d) : null,
        en_retard: d ? enRetard(a, d, maintenant) : false,
        peut_decider: !!d && etat.statut === 'en_cours' && peutDecider(a, valideurs, d.regle, userId),
      };
    }),
    actions,
  };
}

/** Recalcule l'état après une écriture, met la copie à jour et prévient les nouvelles personnes attendues. */
async function synchroniser(db: any, tenantId: string, instance: Row, avant: EtatCircuit | null) {
  const actions = await chargerActions(db, tenantId, instance.id);
  const etat = etatInstance(instance, actions);
  const attendus = attendusDe(instance, etat);
  const termine = etat.statut !== 'en_cours';
  const maj: Row = {
    statut: etat.statut,
    etapes_actives: etat.actives.map(a => a.node_id),
    attendus,
    termine_le: termine ? (instance.termine_le ?? etat.termine_at ?? new Date().toISOString()) : null,
  };
  const { error } = await db.from('validation_instances').update(maj).eq('id', instance.id).eq('tenant_id', tenantId);
  if (error) throw error;
  const apres = { ...instance, ...maj };

  const adaptateur = OBJETS[instance.domaine as DomaineValidation];
  if (etat.statut === 'approuve' && avant?.statut !== 'approuve') await adaptateur?.approuve?.(db, tenantId, instance.objet_id);

  // Notifications : étapes nouvellement ouvertes, et fin du circuit pour la personne qui l'a lancé.
  const avantIds = new Set((avant?.actives ?? []).map(a => a.node_id));
  const nouvelles = etat.actives.filter(a => !avantIds.has(a.node_id));
  const objet = adaptateur && instance.project_id ? await adaptateur.charger(db, tenantId, instance.project_id, instance.objet_id) : null;
  const url = adaptateur && instance.project_id ? adaptateur.url(instance.project_id) : undefined;
  for (const a of nouvelles) {
    const n = noeud(instance, a.node_id);
    if (!n) continue;
    const destinataires = (instance.valideurs?.[a.node_id] ?? []) as string[];
    await prevenir(db, tenantId, destinataires, {
      title: `À valider : ${libelleNoeud(n)}`,
      body: `${adaptateur?.libelle ?? 'Document'} ${objet?.libelle ?? ''} · circuit « ${instance.circuit_nom} »`.trim(),
      url, tag: `validation-${instance.id}-${a.node_id}`,
    });
  }
  if (termine && avant?.statut === 'en_cours' && etat.statut !== 'annule' && instance.lance_par) {
    await prevenir(db, tenantId, [instance.lance_par], {
      title: etat.statut === 'approuve' ? 'Circuit de validation approuvé' : 'Circuit de validation rejeté',
      body: `${adaptateur?.libelle ?? 'Document'} ${objet?.libelle ?? ''} · circuit « ${instance.circuit_nom} »`.trim(),
      url, tag: `validation-${instance.id}-fin`,
    });
  }
  return apres;
}

const echapper = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** Notification dans l'application (et Web Push) puis e-mail de la plateforme, sans jamais lever. */
async function prevenir(db: any, tenantId: string, userIds: string[], p: { title: string; body: string; url?: string; tag: string }) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length) return;
  await notifyUsers(db, tenantId, ids, { title: p.title, body: p.body, url: p.url, category: 'validation', tag: p.tag });
  try {
    const { data } = await db.from('profiles').select('id, email, notification_prefs').in('id', ids);
    const base = (process.env.APP_URL || '').replace(/\/$/, '');
    for (const prof of (data ?? []) as Row[]) {
      const muet = Array.isArray(prof.notification_prefs?.muted) && prof.notification_prefs.muted.includes('validation');
      if (!prof.email || muet) continue;
      const lien = p.url && base ? `<p><a href="${echapper(base + p.url)}">Ouvrir dans ArchiOffice</a></p>` : '';
      await sendPlatformMail(prof.email, p.title, `<p>${echapper(p.title)}</p><p>${echapper(p.body)}</p>${lien}`);
    }
  } catch (e: any) {
    console.error('[validation] E-mail en échec :', e?.message);
  }
}

export async function lancerCircuit(db: any, tenantId: string, userId: string, corps: { domaine: DomaineValidation; objet_id: string; project_id: string; circuit_id?: string | null }) {
  const adaptateur = OBJETS[corps.domaine];
  if (!adaptateur) throw new RefusValidation(400, 'Ce type de document n’a pas encore de circuit de validation.');
  const objet = await adaptateur.charger(db, tenantId, corps.project_id, corps.objet_id);
  if (!objet) throw new RefusValidation(404, 'Document introuvable pour ce cabinet.');

  // Contrôle avant l'index unique (validation_instances_en_cours_idx), qui reste le vrai verrou.
  const { data: enCours } = await db.from('validation_instances').select('id').eq('tenant_id', tenantId)
    .eq('domaine', corps.domaine).eq('objet_id', corps.objet_id).eq('statut', 'en_cours');
  if ((enCours ?? []).length) throw new RefusValidation(409, 'Un circuit est déjà en cours sur ce document.', 'CIRCUIT_EN_COURS');

  let q = db.from('validation_circuits').select('id, nom, graphe, actif, par_defaut, domaine').eq('tenant_id', tenantId).eq('domaine', corps.domaine);
  q = corps.circuit_id ? q.eq('id', corps.circuit_id) : q.eq('par_defaut', true);
  const { data: circuit } = await q.maybeSingle();
  if (!circuit) throw new RefusValidation(corps.circuit_id ? 404 : 400, corps.circuit_id ? 'Circuit introuvable pour ce cabinet.' : 'Aucun circuit par défaut : choisissez un circuit.');
  if (!circuit.actif) throw new RefusValidation(400, 'Ce circuit est désactivé.');
  const erreurs = validerGraphe(circuit.graphe);
  if (erreurs.length) throw new RefusValidation(400, `Circuit incomplet : ${erreurs[0]}`, 'CIRCUIT_INVALIDE');

  const graphe = circuit.graphe as GrapheCircuit;
  const membres = await membresCabinet(db, tenantId);
  const valideurs: Record<string, string[]> = {};
  for (const n of graphe.nodes) {
    if (n.type !== 'etape') continue;
    valideurs[n.id] = resoudreValideurs(donneesEtape(n), membres);
    if (valideurs[n.id].length === 0) throw new RefusValidation(400, `Personne dans le cabinet ne peut valider l’étape « ${libelleNoeud(n)} ».`, 'ETAPE_SANS_VALIDEUR');
  }

  const ligne = {
    tenant_id: tenantId, circuit_id: circuit.id, circuit_nom: circuit.nom, domaine: corps.domaine,
    objet_id: corps.objet_id, project_id: corps.project_id, graphe, valideurs, statut: 'en_cours',
    lance_par: userId, lance_le: new Date().toISOString(),
  };
  const { data: instance, error } = await db.from('validation_instances').insert(ligne).select('*').single();
  if (error) {
    if (error.code === '23505') throw new RefusValidation(409, 'Un circuit est déjà en cours sur ce document.', 'CIRCUIT_EN_COURS');
    throw error;
  }
  return synchroniser(db, tenantId, instance, null);
}

export async function chargerInstance(db: any, tenantId: string, instanceId: string, projectId: string): Promise<Row> {
  const { data } = await db.from('validation_instances').select('*').eq('id', instanceId).eq('tenant_id', tenantId).eq('project_id', projectId).maybeSingle();
  if (!data) throw new RefusValidation(404, 'Circuit introuvable pour ce cabinet.');
  return data;
}

export async function deciderEtape(db: any, tenantId: string, userId: string, userNom: string | null, instance: Row, corps: { node_id: string; decision: string; commentaire?: string | null }) {
  if (corps.decision !== 'approuve' && corps.decision !== 'rejete') throw new RefusValidation(400, 'Décision invalide : approuve ou rejete.');
  const commentaire = typeof corps.commentaire === 'string' ? corps.commentaire.trim().slice(0, 4000) || null : null;
  if (corps.decision === 'rejete' && !commentaire) throw new RefusValidation(400, 'Un rejet doit être motivé.');
  const actions = await chargerActions(db, tenantId, instance.id);
  const avant = etatInstance(instance, actions);
  if (avant.statut !== 'en_cours') throw new RefusValidation(409, 'Ce circuit est terminé.', 'CIRCUIT_TERMINE');
  const active = avant.actives.find(a => a.node_id === corps.node_id);
  if (!active) throw new RefusValidation(409, 'Cette étape n’est pas en cours.', 'ETAPE_INACTIVE');
  const n = noeud(instance, corps.node_id)!;
  const valideurs = (instance.valideurs?.[corps.node_id] ?? []) as string[];
  if (!peutDecider(active, valideurs, donneesEtape(n).regle, userId)) {
    throw new RefusValidation(403, valideurs.includes(userId) ? 'Vous avez déjà approuvé cette étape.' : 'Vous n’êtes pas désigné pour cette étape.');
  }
  const { error } = await db.from('validation_actions').insert({
    tenant_id: tenantId, instance_id: instance.id, node_id: corps.node_id, user_id: userId, user_nom: userNom,
    decision: corps.decision, commentaire, created_at: new Date().toISOString(),
  });
  if (error) throw error;
  return synchroniser(db, tenantId, instance, avant);
}

export async function annulerCircuit(db: any, tenantId: string, instance: Row) {
  if (instance.statut !== 'en_cours') throw new RefusValidation(409, 'Ce circuit est terminé.', 'CIRCUIT_TERMINE');
  const { error } = await db.from('validation_instances')
    .update({ statut: 'annule', etapes_actives: [], attendus: [], termine_le: new Date().toISOString() })
    .eq('id', instance.id).eq('tenant_id', tenantId);
  if (error) throw error;
}

/**
 * Relance les personnes attendues sur les étapes en retard (ou toutes les étapes actives si
 * `forcer`). Une même étape n'est pas relancée deux fois en 24 h. Renvoie le nombre d'étapes relancées.
 */
export async function relancerInstance(db: any, tenantId: string, instance: Row, forcer = false, maintenant = new Date()): Promise<number> {
  const actions = await chargerActions(db, tenantId, instance.id);
  const etat = etatInstance(instance, actions);
  if (etat.statut !== 'en_cours') return 0;
  const relances: Record<string, string> = { ...(instance.relances ?? {}) };
  const adaptateur = OBJETS[instance.domaine as DomaineValidation];
  const objet = adaptateur && instance.project_id ? await adaptateur.charger(db, tenantId, instance.project_id, instance.objet_id) : null;
  let n = 0;
  for (const a of etat.actives) {
    const nd = noeud(instance, a.node_id);
    if (!nd) continue;
    const d = donneesEtape(nd);
    if (!forcer && !enRetard(a, d, maintenant)) continue;
    const derniere = relances[a.node_id] ? Date.parse(relances[a.node_id]) : 0;
    if (maintenant.getTime() - derniere < ECART_RELANCES_MS) continue;
    const attendus = ((instance.valideurs?.[a.node_id] ?? []) as string[]).filter(u => peutDecider(a, [u], d.regle, u));
    const echeance = echeanceEtape(a, d);
    await prevenir(db, tenantId, attendus, {
      title: `Relance : ${libelleNoeud(nd)}`,
      body: `${adaptateur?.libelle ?? 'Document'} ${objet?.libelle ?? ''} attend votre validation${echeance ? ` (échéance ${echeance.slice(0, 10).split('-').reverse().join('/')})` : ''}.`,
      url: adaptateur && instance.project_id ? adaptateur.url(instance.project_id) : undefined,
      tag: `validation-${instance.id}-${a.node_id}-relance`,
    });
    relances[a.node_id] = maintenant.toISOString();
    n++;
  }
  if (n > 0) {
    const { error } = await db.from('validation_instances').update({ relances }).eq('id', instance.id).eq('tenant_id', tenantId);
    if (error) throw error;
  }
  return n;
}

/** Cycle des relances automatiques : toutes les instances en cours, tous cabinets. */
export async function executerRelancesValidation(db: any, maintenant = new Date()): Promise<number> {
  const { data, error } = await db.from('validation_instances').select('*').eq('statut', 'en_cours');
  if (error) throw error;
  let total = 0;
  for (const instance of (data ?? []) as Row[]) {
    try { total += await relancerInstance(db, instance.tenant_id, instance, false, maintenant); }
    catch (e: any) { console.error('[validation-relances] Instance en échec :', instance.id, e?.message); }
  }
  return total;
}

export function startValidationReminders(db: any): void {
  if (process.env.OFFLINE_MODE === 'true') return;
  const heures = parseInt(process.env.VALIDATION_REMINDERS_INTERVAL_HOURS || '', 10) || INTERVALLE_PAR_DEFAUT_HEURES;
  const cycle = () => executerRelancesValidation(db).catch(e => console.error('[validation-relances] Cycle en échec :', e?.message));
  setTimeout(cycle, 90_000).unref?.();
  setInterval(cycle, heures * 3_600_000).unref?.();
}
