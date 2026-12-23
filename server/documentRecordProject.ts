// Affaire et phase d'un document rattaché à une fiche de l'affaire (permis, visa, ordre de service...).
//
// La GED classe sur documents.project_id et documents.phase, pas sur la fiche (resource_type / resource_id) : sans
// cette déduction, une pièce de permis reste dans « À classer » alors que son permis connaît son affaire. Le lien
// avec la fiche est gardé : la pièce reste dans ses pièces jointes, et reste hors des partages d'affaire
// (server/routes/projectShares.ts ne rend que resource_type = 'projects').
//
// Liste volontairement limitée. Devis, appels d'offres et contacts n'ont pas d'affaire. Contrats, notes d'honoraires,
// tâches, jalons, FTM et courriers en ont une, mais leur classement n'a pas été demandé.
export const RECORD_PHASES: Readonly<Record<string, string>> = {
  permits: 'PC',
  visas: 'VISA',
  visa_documents: 'VISA',
  ordres_de_service: 'DET',
  meetings: 'DET',
  marches_entreprises: 'ACT',
  receptions: 'AOR',
  reserves: 'AOR',
};

/** Affaire portée par la fiche, ou null : fiche hors de la liste, sans affaire (visite d'un devis), ou d'un autre cabinet. */
export async function projectOfRecord(db: any, tenantId: string, resourceType: string | null | undefined, resourceId: string | null | undefined): Promise<string | null> {
  if (!resourceType || !resourceId || !(resourceType in RECORD_PHASES)) return null;
  const { data, error } = await db.from(resourceType).select('project_id').eq('id', resourceId).eq('tenant_id', tenantId).maybeSingle();
  if (error) throw error;
  return data?.project_id || null;
}

/** Classement d'un dépôt : ce que l'appelant a indiqué l'emporte, la fiche complète le reste. */
export async function classifyRecordDocument(
  db: any, tenantId: string,
  doc: { resourceType: string; resourceId: string | null; projectId: string | null; phase: string | null },
): Promise<{ projectId: string | null; phase: string | null }> {
  const projectId = doc.projectId || await projectOfRecord(db, tenantId, doc.resourceType, doc.resourceId);
  const phase = doc.phase || (projectId ? RECORD_PHASES[doc.resourceType] : undefined) || null;
  return { projectId, phase };
}
