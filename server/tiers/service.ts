// Pièces administratives des entreprises, sous-traitants et cotraitants :
// lecture des dossiers, stockage des fichiers, émission des liens de dépôt,
// relances automatiques et alertes. La logique pure est dans src/lib/piecesTiers.ts.
//
// Le jeton clair n'existe que dans le lien envoyé (la base garde son SHA-256) :
// chaque envoi crée un nouveau lien qui remplace le précédent.
import crypto from 'crypto';
import { isValidEmail } from '../../src/lib/crDiffusion';
import {
  construireMessage, etatDossier, libelleBesoin, normaliserReglages, piecesARemettre, piecesExigees, prochaineRelance,
  signatureAlerte, statutTiers, type EtatPiece, type ReglagesTiers, type RoleTiers, type StatutTiers,
} from '../../src/lib/piecesTiers';
import { sanitizeFilename } from '../sanitizeFilename';
import { isOwnStorageRef } from '../externalStorage/externalRef';
import { sanitizeFolderSegment } from '../externalStorage/folderNaming';
import type { RemoveBusinessFile, StoreBusinessFile } from '../externalStorage/storeBusinessFile';
import { envoyerMailCabinet, nomCabinet } from '../doe/mail';
import { loadSuspendedTenants } from '../tenantSuspension';
import { listTenantAdminIds } from '../tenantMemberships';
import { notifyUsers } from '../push';

export const URL_ECRAN = '/documents-entreprises';
const VALIDITE_LIEN_JOURS = 90;
const MAX_RELANCES_PAR_CYCLE = 100;
export const MIGRATION_ABSENTE = "Le suivi des pièces n'est pas disponible sur cette instance (migration non jouée).";

export function tableAbsente(error: any): boolean {
  if (!error) return false;
  return error.code === '42P01' || error.code === 'PGRST205'
    || /does not exist|schema cache|could not find the table/i.test(String(error.message || ''));
}

export const aujourdhui = (now: Date = new Date()): string => now.toISOString().slice(0, 10);

// ── Jetons ───────────────────────────────────────────────────────────────────

const FORME_JETON = /^pce_[A-Za-z0-9_-]{43}$/;
export const genererJeton = (): string => 'pce_' + crypto.randomBytes(32).toString('base64url');
export const hacherJeton = (j: string): string => crypto.createHash('sha256').update(j).digest('hex');
export const jetonPlausible = (j: unknown): j is string => typeof j === 'string' && FORME_JETON.test(j);
export const lienDepot = (j: string): string => `${(process.env.APP_URL || '').replace(/\/+$/, '')}/pieces/${j}`;

// ── Lecture ──────────────────────────────────────────────────────────────────

export const nomContact = (c: any): string =>
  String(c?.company_name || '').trim() || [c?.first_name, c?.last_name].filter(Boolean).join(' ').trim() || String(c?.name || 'Sans nom');

export const emailContact = (c: any): string | null =>
  [c?.email_work, c?.email, c?.email_other, c?.email_home].find(e => isValidEmail(e)) ?? null;

export interface DossierTiers {
  suivi: any;
  nom: string;
  /** Adresse retenue : celle du suivi, à défaut celle de la fiche contact. */
  email: string | null;
  exigees: string[];
  documents: any[];
  pieces: EtatPiece[];
  statut: StatutTiers;
}

export interface EtatCabinet {
  disponible: boolean;
  reglages: ReglagesTiers;
  dossiers: DossierTiers[];
}

/** Les dossiers d'un cabinet (ou d'une seule fiche suivie). Les statuts se déduisent ici, jamais stockés. */
export async function chargerDossiers(supabaseAdmin: any, tenantId: string, suiviId?: string, now: Date = new Date()): Promise<EtatCabinet> {
  let requete = supabaseAdmin.from('tiers_suivis').select('*').eq('tenant_id', tenantId);
  if (suiviId) requete = requete.eq('id', suiviId);
  const [suivisR, reglagesR] = await Promise.all([
    requete,
    supabaseAdmin.from('tiers_reglages').select('*').eq('tenant_id', tenantId).maybeSingle(),
  ]);
  if (tableAbsente(suivisR.error) || tableAbsente(reglagesR.error)) {
    return { disponible: false, reglages: normaliserReglages(null), dossiers: [] };
  }
  if (suivisR.error) throw suivisR.error;
  if (reglagesR.error) throw reglagesR.error;
  const reglages = normaliserReglages(reglagesR.data);
  const suivis: any[] = suivisR.data || [];
  if (!suivis.length) return { disponible: true, reglages, dossiers: [] };

  const ids = suivis.map(s => s.contact_id);
  const [contactsR, docsR] = await Promise.all([
    supabaseAdmin.from('contacts').select('*').eq('tenant_id', tenantId).in('id', ids),
    supabaseAdmin.from('tiers_documents').select('*').eq('tenant_id', tenantId).in('contact_id', ids),
  ]);
  if (contactsR.error) throw contactsR.error;
  if (docsR.error) throw docsR.error;
  const contacts = new Map<string, any>((contactsR.data || []).map((c: any) => [c.id, c]));
  const today = aujourdhui(now);
  const dossiers = suivis.map((suivi): DossierTiers => {
    const contact = contacts.get(suivi.contact_id);
    const documents = (docsR.data || []).filter((d: any) => d.contact_id === suivi.contact_id);
    const exigees = piecesExigees(suivi.role as RoleTiers, suivi.required_types);
    const pieces = etatDossier(exigees, documents, today, reglages.preavis_jours);
    return {
      suivi, nom: nomContact(contact), email: isValidEmail(suivi.email) ? suivi.email : emailContact(contact),
      exigees, documents, pieces, statut: statutTiers(pieces),
    };
  }).sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  return { disponible: true, reglages, dossiers };
}

// ── Fichiers ─────────────────────────────────────────────────────────────────

export async function enregistrerPiece(
  deps: { supabaseAdmin: any; storeBusinessFile: StoreBusinessFile },
  p: {
    tenantId: string; contactId: string; societe: string; type: string;
    dateEmission: string | null; dateExpiration: string | null;
    source: 'tiers' | 'cabinet'; deposePar: string;
    fichier: { originalname: string; buffer: Buffer; mimetype: string };
  },
): Promise<any> {
  const id = crypto.randomUUID();
  const stored = await deps.storeBusinessFile({
    tenantId: p.tenantId,
    bucket: 'documents',
    folderPath: ['Entreprises', sanitizeFolderSegment(p.societe), 'Pièces administratives'],
    fileName: p.fichier.originalname,
    supabasePath: `${p.tenantId}/tiers/${p.contactId}/${id}/${sanitizeFilename(p.fichier.originalname)}`,
  }, p.fichier.buffer, p.fichier.mimetype);
  const ligne = {
    id, tenant_id: p.tenantId, contact_id: p.contactId, doc_type: p.type, name: p.fichier.originalname,
    file_url: stored.fileUrl, storage_backend: stored.storageBackend, mime_type: p.fichier.mimetype,
    size_bytes: stored.sizeBytes, sha256: crypto.createHash('sha256').update(p.fichier.buffer).digest('hex'),
    date_emission: p.dateEmission, date_expiration: p.dateExpiration, statut: 'a_verifier', commentaire: null,
    source: p.source, deposited_by: p.deposePar, uploaded_at: new Date().toISOString(),
  };
  const { error } = await deps.supabaseAdmin.from('tiers_documents').insert(ligne);
  if (error) throw error;
  return ligne;
}

export async function supprimerPiece(
  deps: { supabaseAdmin: any; removeBusinessFile: RemoveBusinessFile }, tenantId: string, doc: { id: string; file_url?: string | null },
): Promise<void> {
  const { error } = await deps.supabaseAdmin.from('tiers_documents').delete().eq('id', doc.id).eq('tenant_id', tenantId);
  if (error) throw error;
  if (doc.file_url && isOwnStorageRef(doc.file_url, 'documents')) {
    deps.removeBusinessFile(tenantId, 'documents', doc.file_url).catch(() => {});
  }
}

// ── Sollicitation et relance ─────────────────────────────────────────────────

export type ModeDemande = 'sollicitation' | 'relance' | 'lien';

export type ResultatDemande =
  | { ok: true; url: string; envoye: boolean }
  | { ok: false; status: number; raison: string };

export async function emettreDemande(
  supabaseAdmin: any,
  p: { tenantId: string; dossier: DossierTiers; reglages: ReglagesTiers; mode: ModeDemande; now?: Date },
): Promise<ResultatDemande> {
  const { tenantId, dossier, mode } = p;
  const { suivi, email } = dossier;
  const now = p.now ?? new Date();
  const besoins = piecesARemettre(dossier.pieces);
  if (mode !== 'lien') {
    if (!email) return { ok: false, status: 400, raison: `Aucune adresse e-mail pour ${dossier.nom} : renseignez-la sur sa fiche contact ou dans le suivi.` };
    if (!besoins.length) return { ok: false, status: 409, raison: 'Aucune pièce à demander : le dossier est complet ou en attente de vérification.' };
  }

  const jeton = genererJeton();
  const compteur = suivi.reminder_count ?? 0;
  const patch = {
    token_hash: hacherJeton(jeton),
    expires_at: new Date(now.getTime() + VALIDITE_LIEN_JOURS * 86_400_000).toISOString(),
    sent_at: mode === 'lien' ? suivi.sent_at ?? null : suivi.sent_at ?? now.toISOString(),
    last_reminder_at: mode === 'lien' ? suivi.last_reminder_at ?? null : now.toISOString(),
    reminder_count: mode === 'relance' ? compteur + 1 : mode === 'sollicitation' ? 0 : compteur,
  };
  // « Prise » conditionnelle : deux processus n'envoient pas deux fois.
  let prise = supabaseAdmin.from('tiers_suivis').update(patch).eq('id', suivi.id).eq('tenant_id', tenantId);
  prise = suivi.token_hash ? prise.eq('token_hash', suivi.token_hash) : prise.is('token_hash', null);
  const { data, error } = await prise.select('id');
  if (error) return { ok: false, status: 500, raison: "La demande n'a pas pu être créée." };
  if (!data?.length) return { ok: false, status: 409, raison: "Cette demande vient d'être traitée par un autre envoi." };

  const url = lienDepot(jeton);
  if (mode === 'lien') return { ok: true, url, envoye: false };

  const message = construireMessage({
    cabinet: await nomCabinet(supabaseAdmin, tenantId), societe: dossier.nom, lien: url,
    besoins: besoins.map(libelleBesoin), instructions: p.reglages.instructions,
    relance: mode === 'relance', numero: patch.reminder_count,
  });
  const envoi = await envoyerMailCabinet(supabaseAdmin, tenantId, { to: email!, ...message });
  if (envoi.ok === false) {
    // Rien n'est parti : l'ancien lien redevient valable et rien n'est compté.
    await supabaseAdmin.from('tiers_suivis').update({
      token_hash: suivi.token_hash ?? null, expires_at: suivi.expires_at ?? null, sent_at: suivi.sent_at ?? null,
      last_reminder_at: suivi.last_reminder_at ?? null, reminder_count: compteur,
    }).eq('id', suivi.id).eq('tenant_id', tenantId);
    return { ok: false, status: 502, raison: envoi.raison };
  }
  return { ok: true, url, envoye: true };
}

// ── Cycle : relances et alertes ──────────────────────────────────────────────

export interface BilanCycle {
  relances: number;
  alertes: number;
  echecs: number;
}

async function alerter(supabaseAdmin: any, tenantId: string, d: DossierTiers, sansReponse: boolean): Promise<void> {
  const destinataires = d.suivi.responsible_id ? [d.suivi.responsible_id] : await listTenantAdminIds(supabaseAdmin, tenantId);
  const problemes = piecesARemettre(d.pieces).filter(x => sansReponse || x.statut !== 'manquante').map(libelleBesoin);
  await notifyUsers(supabaseAdmin, tenantId, destinataires, {
    title: sansReponse ? `Sans réponse : ${d.nom}` : `Pièces administratives : ${d.nom}`,
    body: (sansReponse ? 'Nombre maximal de relances atteint. ' : '').concat(problemes.join(' ; ')).slice(0, 200),
    url: URL_ECRAN,
    category: 'Tâches',
    tag: `tiers-pieces:${d.suivi.id}`,
  });
}

export async function executerCycleTiers(supabaseAdmin: any, now: Date = new Date()): Promise<BilanCycle> {
  const bilan: BilanCycle = { relances: 0, alertes: 0, echecs: 0 };
  const { data, error } = await supabaseAdmin.from('tiers_suivis').select('tenant_id').limit(5000);
  if (error) {
    if (!tableAbsente(error)) console.error('[pieces-tiers] Lecture des suivis impossible :', error.message);
    return bilan;
  }
  const suspendus = await loadSuspendedTenants(supabaseAdmin);
  const cabinets = [...new Set<string>((data || []).map((r: any) => r.tenant_id))].filter(t => !suspendus.has(t));

  for (const tenantId of cabinets) {
    try {
      const { reglages, dossiers } = await chargerDossiers(supabaseAdmin, tenantId, undefined, now);
      for (const d of dossiers) {
        const aRemettre = piecesARemettre(d.pieces);
        const { suivi } = d;
        if (!aRemettre.length) {
          // Dossier redevenu complet : le prochain renouvellement repart de zéro.
          if (suivi.reminder_count || suivi.alert_signature) {
            await supabaseAdmin.from('tiers_suivis').update({ reminder_count: 0, last_reminder_at: null, alert_signature: null })
              .eq('id', suivi.id).eq('tenant_id', tenantId);
          }
          continue;
        }
        // Constaté AVANT la relance du cycle : la dernière relance laisse son délai de réponse.
        const sansReponse = !!suivi.sent_at && reglages.reminder_enabled && (suivi.reminder_count ?? 0) >= reglages.reminder_max
          && now.getTime() - new Date(suivi.last_reminder_at || suivi.sent_at).getTime() >= reglages.reminder_interval_days * 86_400_000;
        const prevue = prochaineRelance(suivi, reglages, aRemettre.length);
        if (prevue && prevue.getTime() <= now.getTime() && d.email && bilan.relances + bilan.echecs < MAX_RELANCES_PAR_CYCLE) {
          const r = await emettreDemande(supabaseAdmin, { tenantId, dossier: d, reglages, mode: 'relance', now });
          if (r.ok) bilan.relances += 1; else bilan.echecs += 1;
        }
        const signature = signatureAlerte(d.pieces, sansReponse);
        if (signature && signature !== suivi.alert_signature) {
          const { data: pris } = await supabaseAdmin.from('tiers_suivis').update({ alert_signature: signature })
            .eq('id', suivi.id).eq('tenant_id', tenantId).select('id');
          if (pris?.length) {
            await alerter(supabaseAdmin, tenantId, d, sansReponse);
            bilan.alertes += 1;
          }
        }
      }
    } catch (e: any) {
      console.error(`[pieces-tiers] Cabinet ${tenantId} ignoré :`, e?.message);
      bilan.echecs += 1;
    }
  }
  return bilan;
}

const INTERVALLE_PAR_DEFAUT_HEURES = 6;

/** Cycle périodique, inactif hors ligne (même patron que server/doe/relances.ts). */
export function startPiecesTiersReminders(supabaseAdmin: any): void {
  if (process.env.OFFLINE_MODE === 'true') return;
  const heures = parseInt(process.env.TIERS_REMINDERS_INTERVAL_HOURS || '', 10) || INTERVALLE_PAR_DEFAUT_HEURES;
  const cycle = () => executerCycleTiers(supabaseAdmin).catch(e => console.error('[pieces-tiers] Cycle en échec :', e?.message));
  setTimeout(cycle, 180_000).unref?.();
  setInterval(cycle, heures * 60 * 60 * 1000).unref?.();
}
