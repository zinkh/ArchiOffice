// Déplacement de plusieurs documents de la GED vers une affaire et une phase. Logique pure, partagée par
// l'écran (src/components/documents/MoveDocumentsDialog.tsx) et la reprise (scripts/reprise-ged-mcp.ts).
import { phaseOf, type GedDoc } from './gedView';

export interface MovableDoc extends GedDoc {
  category?: string | null;
  resource_type?: string | null;
  resource_id?: string | null;
}

/** Destination. Un champ absent garde la valeur de chaque document ; `projectId` vide remet le document dans « À classer ». */
export interface MoveTarget { projectId?: string; phase?: string; folderId?: string }

/**
 * Corps de PUT /api/documents/:id pour ce déplacement, ou null si le document y est déjà. La route réécrit tous les
 * champs du corps (nom, type, émetteur...) : on renvoie donc les valeurs actuelles. `project_id` n'est envoyé que
 * s'il change, car la route rattache alors le document à l'affaire et le détache de sa fiche (permis, devis...),
 * sauf si cette fiche appartient à l'affaire choisie.
 */
export function moveBody(doc: MovableDoc, target: MoveTarget): Record<string, string> | null {
  const projectMoves = target.projectId !== undefined && target.projectId !== (doc.project_id || '');
  const phaseMoves = target.phase !== undefined && target.phase !== phaseOf(doc);
  const folderMoves = target.folderId !== undefined && target.folderId !== (doc.folder_id || '');
  if (!projectMoves && !phaseMoves && !folderMoves) return null;
  return {
    name: doc.name,
    category: doc.category || 'Autre',
    description: doc.description || '',
    emetteur: doc.emetteur || '',
    doc_type: doc.doc_type || '',
    phase: phaseMoves ? target.phase! : doc.phase || '',
    ...(projectMoves ? { project_id: target.projectId! } : {}),
    ...(target.folderId !== undefined ? { folder_id: target.folderId } : {}),
  };
}

/** Documents que ce déplacement peut détacher de leur fiche d'origine : le serveur garde le lien si la fiche est de l'affaire choisie. */
export function detachedByMove(docs: readonly MovableDoc[], target: MoveTarget): MovableDoc[] {
  if (!target.projectId) return [];
  return docs.filter(d => d.resource_type && d.resource_type !== 'projects' && target.projectId !== (d.project_id || ''));
}

export interface MoveResult { moved: string[]; unchanged: string[]; failed: { id: string; name: string; error: string }[] }

/** Déplace les documents un par un : un échec n'arrête pas les suivants et reste signalé. */
export async function moveDocuments(
  docs: readonly MovableDoc[],
  target: MoveTarget,
  put: (id: string, body: Record<string, string>) => Promise<unknown>,
  onProgress?: (done: number) => void,
): Promise<MoveResult> {
  const result: MoveResult = { moved: [], unchanged: [], failed: [] };
  for (const [index, doc] of docs.entries()) {
    const body = moveBody(doc, target);
    if (!body) result.unchanged.push(doc.id);
    else {
      try {
        await put(doc.id, body);
        result.moved.push(doc.id);
      } catch (e: any) {
        result.failed.push({ id: doc.id, name: doc.name, error: e?.message || 'erreur inconnue' });
      }
    }
    onProgress?.(index + 1);
  }
  return result;
}
