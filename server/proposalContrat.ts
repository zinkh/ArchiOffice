// Contrat de maîtrise d'œuvre issu d'une proposition acceptée.
//
// Marché privé ou copropriété : un contrat brouillon est créé à chaque acceptation, avec ou
// sans répartition d'honoraires. Marché public : jamais automatiquement, les pièces du marché
// (acte d'engagement, CCAP, CCTP) sont celles du maître d'ouvrage ; l'écran demande, selon le
// réglage du cabinet (`settings.contrat_marche_public`), puis appelle la création explicite.
import { contratBrouillonDepuisProposition, estSousTraitant } from '../src/lib/contratFromProposal';
import type { Proposal, ProposalAcceptance, ProposalSpecialty } from '../src/types';
import { tenantScopedFrom } from './tenantScopedFrom';

const CONTRAT_NON_CREE = "Le contrat n'a pas pu être créé.";

/** Complète le nom des intervenants depuis leurs fiches contact (raison sociale, à défaut la personne). */
async function avecNoms(supabaseAdmin: any, tenantId: string, specialties: ProposalSpecialty[]): Promise<ProposalSpecialty[]> {
  const ids = [...new Set(specialties.map(s => s.contact_id).filter(Boolean))];
  if (ids.length === 0) return specialties;
  const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts')
    .select('id, first_name, last_name, company_name').in('id', ids);
  if (error) throw error;
  const noms = new Map<string, string>((data || []).map((c: any) => [
    c.id, c.company_name || `${c.first_name || ''} ${c.last_name || ''}`.trim(),
  ]));
  return specialties.map(s => ({ ...s, contact_name: noms.get(s.contact_id || '') || s.contact_name }));
}

async function insererContrat(supabaseAdmin: any, tenantId: string, proposal: Proposal, projectId: string): Promise<string> {
  const specialties_list = await avecNoms(supabaseAdmin, tenantId, proposal.specialties_list || []);
  const id = crypto.randomUUID();
  const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contrats_moe')
    .insert({ ...contratBrouillonDepuisProposition({ ...proposal, specialties_list }), id, project_id: projectId });
  if (error) throw error;
  return id;
}

/** À l'acceptation. Un échec ne défait pas l'affaire créée : il est rendu à l'écran, qui propose de réessayer. */
export async function contratALAcceptation(
  supabaseAdmin: any, tenantId: string, proposal: Proposal, projectId: string,
): Promise<ProposalAcceptance> {
  const base = { project_id: projectId, type_moa: proposal.type_moa || 'prive' as const, contrat_id: null };
  if (base.type_moa === 'public') return base;
  try {
    return { ...base, contrat_id: await insererContrat(supabaseAdmin, tenantId, proposal, projectId) };
  } catch (err) {
    console.error('Failed to auto-create ContratMOE from accepted proposal:', err);
    return { ...base, contrat_error: CONTRAT_NON_CREE };
  }
}

/** Création demandée après coup. 409 avec l'identifiant existant si l'affaire a déjà un contrat. */
export async function creerContratPropositionAcceptee(
  supabaseAdmin: any, tenantId: string, proposalId: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { data: proposal, error: propErr } = await tenantScopedFrom(supabaseAdmin, tenantId, 'proposals')
    .select('*').eq('id', proposalId).maybeSingle();
  if (propErr) throw propErr;
  if (!proposal) return { status: 404, body: { error: 'Proposition introuvable.' } };
  if (proposal.status !== 'Accepted') {
    return { status: 409, body: { error: "Le contrat se crée une fois la proposition acceptée." } };
  }
  const { data: project, error: projErr } = await tenantScopedFrom(supabaseAdmin, tenantId, 'projects')
    .select('id').eq('source_proposal_id', proposalId).limit(1).maybeSingle();
  if (projErr) throw projErr;
  if (!project) return { status: 409, body: { error: "Aucune affaire n'est liée à cette proposition." } };

  const { data: existants, error: exErr } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contrats_moe')
    .select('id').eq('project_id', project.id).limit(1);
  if (exErr) throw exErr;
  if (existants?.length) {
    return { status: 409, body: { error: 'Cette affaire a déjà un contrat.', code: 'CONTRAT_EXISTS', contrat_id: existants[0].id } };
  }
  const { data: specialties, error: specErr } = await tenantScopedFrom(supabaseAdmin, tenantId, 'proposal_specialties')
    .select('*').eq('proposal_id', proposalId);
  if (specErr) throw specErr;
  const contratId = await insererContrat(supabaseAdmin, tenantId, { ...proposal, specialties_list: specialties || [] }, project.id);
  return { status: 201, body: { contrat_id: contratId, project_id: project.id } };
}

/** Les sous-traitants de la proposition deviennent des intervenants de l'affaire. */
export async function sousTraitantsVersIntervenants(
  supabaseAdmin: any, tenantId: string, specialties: ProposalSpecialty[] | null | undefined, projectId: string,
): Promise<void> {
  const sousTraitants = (specialties || []).filter(estSousTraitant);
  if (sousTraitants.length === 0) return;
  // L'affaire existe déjà : un échec ici ne doit pas faire croire que l'acceptation a échoué.
  try {
    const lignes = await avecNoms(supabaseAdmin, tenantId, sousTraitants);
    const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'project_stakeholders').insert(lignes.map(s => ({
      id: crypto.randomUUID(), project_id: projectId, name: s.contact_name || s.specialty_name,
      role: `Sous-traitant, ${s.specialty_name}`, contact_id: s.contact_id || null,
    })));
    if (error) throw error;
  } catch (err) {
    console.error('Failed to copy subcontractors to project stakeholders:', err);
  }
}
