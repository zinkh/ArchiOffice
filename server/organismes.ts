// Rattachement des contacts à leur organisme (voir src/lib/organismes.ts).
import { tenantScopedFrom } from './tenantScopedFrom';
import { selectAllPages } from './selectAllPages';
import { estFicheOrganisme, normaliserOrganisme, planAlignement, type FicheContact } from '../src/lib/organismes';

const COLONNES = 'id, first_name, last_name, company_name, company_contact_id, is_personal';
/** Identifiants par requête : la liste part dans l'URL PostgREST. */
const LOT = 100;

/**
 * Aligne les contacts du cabinet sur leur organisme, après toute écriture qui touche un nom
 * d'organisme (fiche, fusion, synchronisation). Ne lève jamais : l'écriture d'origine est déjà faite.
 * Rend le nombre de fiches modifiées.
 */
export async function alignerOrganismes(supabaseAdmin: any, tenantId: string): Promise<number> {
  try {
    const { data, error } = await selectAllPages<FicheContact>(() => tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select(COLONNES));
    if (error) throw error;
    let modifies = 0;
    for (const { organisme, personnes } of planAlignement(data)) {
      for (let i = 0; i < personnes.length; i += LOT) {
        const lot = personnes.slice(i, i + LOT);
        const { error: e } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts')
          .update({ company_contact_id: organisme.id, company_name: organisme.company_name }).in('id', lot);
        if (e) throw e;
        modifies += lot.length;
      }
    }
    return modifies;
  } catch (e: any) {
    // Instance sans company_contact_id : rien à rattacher.
    if (!['42703', 'PGRST204'].includes(e?.code)) console.error('Rattachement des organismes :', e?.message);
    return 0;
  }
}

/**
 * Rend `patch` cohérent avant écriture : organisme et texte ne forment qu'un seul champ.
 * Détacher vide le texte ; saisir un autre nom détache de l'ancienne fiche.
 */
export function coherenceOrganisme(patch: Record<string, any>, avant: Record<string, any> | null, organisme: FicheContact | null): Record<string, any> {
  const fiche = { ...avant, ...patch };
  if (estFicheOrganisme(fiche)) {
    // Fiche d'organisme saisie en choisissant une fiche du même nom : elle ne se rattache pas à son homonyme.
    const homonyme = organisme && normaliserOrganisme(organisme.company_name) === normaliserOrganisme(fiche.company_name);
    return homonyme ? { ...patch, company_contact_id: null } : patch;
  }
  if (patch.company_contact_id) return organisme?.company_name ? { ...patch, company_name: organisme.company_name } : patch;
  if (!avant?.company_contact_id) return patch;
  if ('company_contact_id' in patch) return 'company_name' in patch ? patch : { ...patch, company_name: '' };
  if ('company_name' in patch && normaliserOrganisme(patch.company_name) !== normaliserOrganisme(avant.company_name)) {
    return { ...patch, company_contact_id: null };
  }
  return patch;
}
