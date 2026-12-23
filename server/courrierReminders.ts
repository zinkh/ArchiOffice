// Rappel des accusés de réception non revenus : un recommandé AR déposé depuis
// DELAI_RAPPEL_AR_JOURS jours, sans avis de réception ni pli retourné, prévient UNE fois la
// personne qui le suit (à défaut celle qui l'a saisi).
//
// Même patron que server/reserveReminders.ts : cycle périodique, inactif hors ligne, jamais pour un
// cabinet suspendu, et rappel « pris » par une mise à jour conditionnelle de `rappel_ar_at` (deux
// processus n'envoient pas deux fois). Une instance non migrée est ignorée sans bruit.
import { loadSuspendedTenants } from './tenantSuspension';
import { notifyUsers } from './push';
import { DELAI_RAPPEL_AR_JOURS, ajouterJours, arEnRetard, referenceCourrier } from '../src/lib/courriers';

const INTERVALLE_CYCLE_HEURES = 6;
const MAX_PAR_CYCLE = 200;

export async function executerRappelsCourriers(supabaseAdmin: any, maintenant: Date = new Date()): Promise<number> {
  const today = maintenant.toISOString().slice(0, 10);
  const { data, error } = await supabaseAdmin.from('courriers').select('*')
    .eq('sens', 'sortant').eq('mode_envoi', 'recommande_ar').neq('statut', 'traite')
    .is('date_ar', null).is('rappel_ar_at', null)
    .lte('date_depot', ajouterJours(today, -DELAI_RAPPEL_AR_JOURS))
    .order('date_depot', { ascending: true }).limit(MAX_PAR_CYCLE);
  if (error || !data?.length) return 0;

  const suspendus = await loadSuspendedTenants(supabaseAdmin);
  let envoyes = 0;
  for (const c of data as any[]) {
    const destinataire = c.responsable_id || c.created_by;
    if (!destinataire || suspendus.has(c.tenant_id) || !arEnRetard(c, today)) continue;
    const { data: pris, error: errPrise } = await supabaseAdmin.from('courriers')
      .update({ rappel_ar_at: maintenant.toISOString() })
      .eq('id', c.id).eq('tenant_id', c.tenant_id).is('rappel_ar_at', null).is('date_ar', null).select('id');
    if (errPrise) { console.error('[courrier-rappels] Rappel non pris :', c.id, errPrise.message); continue; }
    if (!pris?.length) continue;
    await notifyUsers(supabaseAdmin, c.tenant_id, [destinataire], {
      title: `Accusé de réception non revenu : ${referenceCourrier(c)}`,
      body: [c.correspondant_societe || c.correspondant_nom, c.objet].filter(Boolean).join(' : ').slice(0, 200),
      url: `/courrier/${encodeURIComponent(c.id)}`,
      category: 'Tâches',
      tag: `courrier-ar:${c.id}`,
    });
    envoyes += 1;
  }
  return envoyes;
}

export function startCourrierReminders(supabaseAdmin: any): void {
  if (process.env.OFFLINE_MODE === 'true') return;
  const heures = parseInt(process.env.COURRIER_REMINDERS_INTERVAL_HOURS || '', 10) || INTERVALLE_CYCLE_HEURES;
  const cycle = () => executerRappelsCourriers(supabaseAdmin).catch(e => console.error('[courrier-rappels] Cycle en échec :', e?.message));
  setTimeout(cycle, 150_000).unref?.();
  setInterval(cycle, heures * 60 * 60 * 1000).unref?.();
}
