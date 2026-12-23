// Reprise des documents déposés par le connecteur MCP avant la correction du classement : rattachés à une affaire
// (resource_type = 'projects', resource_id) mais sans project_id, donc rangés dans « À classer ».
// Logique pure : décide quoi reprendre et vers où. L'écriture passe par PUT /api/documents/:id (scripts/reprise-ged-mcp.ts).
import { DOCUMENT_PHASES } from '../src/lib/gedFolders';
import type { MovableDoc, MoveTarget } from '../src/lib/gedMove';
import { buildDocumentFolderPath } from './externalStorage/businessFolderPath';

export interface RepriseProject { id: string; name?: string | null; project_code?: string | null; archived_at?: string | null }
export interface RepriseDoc extends MovableDoc { file_url?: string | null; storage_backend?: string | null }

export type RepriseStatut = 'a_reprendre' | 'deja_classe' | 'affaire_archivee' | 'affaire_introuvable' | 'sans_fiche';

export interface RepriseLigne {
  doc: RepriseDoc;
  statut: RepriseStatut;
  prioritaire: boolean;
  /** Renseigné seulement pour « a_reprendre ». */
  target?: MoveTarget;
  /** D'où vient la phase : imposée pour les prioritaires, déjà sur le document, lue dans category, ou aucune (Général). */
  originePhase?: 'imposee' | 'document' | 'category' | 'aucune';
  destination?: string;
}

export interface RepriseOptions { prioritaires?: readonly string[]; phasePrioritaires?: string }

const phaseConnue = (value: unknown): string | undefined =>
  (DOCUMENT_PHASES as readonly string[]).find(p => p === String(value ?? '').trim());

function phaseCible(doc: RepriseDoc, imposee: string | undefined): Pick<RepriseLigne, 'originePhase'> & { phase?: string } {
  if (imposee) return { phase: imposee, originePhase: 'imposee' };
  if (doc.phase) return { originePhase: 'document' };
  const lue = phaseConnue(doc.category);
  return lue ? { phase: lue, originePhase: 'category' } : { originePhase: 'aucune' };
}

/** Une ligne par document rattaché à une affaire sans y être classé, plus les prioritaires ; prioritaires en tête. */
export function planifierReprise(docs: readonly RepriseDoc[], projects: readonly RepriseProject[], options: RepriseOptions = {}): RepriseLigne[] {
  const prioritaires = options.prioritaires ?? [];
  if (options.phasePrioritaires && !phaseConnue(options.phasePrioritaires)) {
    throw new Error(`Phase « ${options.phasePrioritaires} » inconnue. Valeurs acceptées : ${DOCUMENT_PHASES.join(', ')}.`);
  }
  const byId = new Map(projects.map(p => [p.id, p]));
  const lignes = docs
    .filter(d => d.resource_type === 'projects' && (!d.project_id || prioritaires.includes(d.id)))
    .map((doc): RepriseLigne => {
      const prioritaire = prioritaires.includes(doc.id);
      if (doc.project_id) return { doc, prioritaire, statut: 'deja_classe' };
      if (!doc.resource_id) return { doc, prioritaire, statut: 'sans_fiche' };
      const project = byId.get(doc.resource_id);
      if (!project) return { doc, prioritaire, statut: 'affaire_introuvable' };
      if (project.archived_at) return { doc, prioritaire, statut: 'affaire_archivee' };
      const { phase, originePhase } = phaseCible(doc, prioritaire ? options.phasePrioritaires : undefined);
      return {
        doc, prioritaire, statut: 'a_reprendre', originePhase,
        target: { projectId: project.id, ...(phase ? { phase } : {}) },
        destination: buildDocumentFolderPath(project, phase || doc.phase || null).join(' / '),
      };
    });
  const rang = (l: RepriseLigne) => (l.prioritaire ? prioritaires.indexOf(l.doc.id) : prioritaires.length);
  return lignes.sort((a, b) => rang(a) - rang(b) || (a.destination || '').localeCompare(b.destination || '', 'fr'));
}
