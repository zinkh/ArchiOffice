// Dépôt d'un fichier choisi sur le poste pour le joindre au mail d'une mission : il est
// classé dans le dossier de la mission (affaire, proposition ou appel d'offres) par
// POST /api/documents, comme tout document de ce dossier, puis joint par son id.
// apiFetch force un Content-Type JSON qui casserait la frontière d'un FormData : fetch
// nu, jeton en tête (même contournement que src/lib/kbUpload.ts).

export type MissionDossierType = 'project' | 'proposal' | 'tender';

export interface MissionUploadedDocument { id: string; name: string }

/** Champs du formulaire de dépôt selon le dossier : une affaire passe par project_id, les autres par leur fiche. */
export function missionUploadFields(type: MissionDossierType, id: string): Record<string, string> {
  if (type === 'project') return { project_id: id, resource_type: 'projects', resource_id: id };
  return { resource_type: type === 'proposal' ? 'proposals' : 'tenders', resource_id: id };
}

export async function uploadMissionAttachment(
  dossier: { type: MissionDossierType; id: string },
  file: File,
): Promise<MissionUploadedDocument> {
  const form = new FormData();
  form.append('file', file);
  form.append('name', file.name);
  form.append('category', 'Correspondance');
  for (const [key, value] of Object.entries(missionUploadFields(dossier.type, dossier.id))) form.append(key, value);
  // Import différé : la fonction pure ci-dessus reste testable sans client Supabase.
  const { getAccessToken } = await import('./authToken');
  const token = await getAccessToken();
  const res = await fetch('/api/documents', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.id) throw new Error(data?.error || `Échec du dépôt (${res.status}).`);
  return { id: String(data.id), name: String(data.name || file.name) };
}
