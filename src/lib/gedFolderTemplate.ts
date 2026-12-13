// Modèle de dossiers par phase (settings.ged_folder_template). Logique pure, partagée par l'écran de réglage et le serveur.
import { DOCUMENT_PHASES, FOLDER_MAX_DEPTH, folderNameKey, normalizeFolderName } from './gedFolders';

/** { phase: ["Plans", "Plans/Structure"] } : un chemin par dossier à créer, parents inclus ou non. */
export type GedFolderTemplate = Record<string, string[]>;

export const TEMPLATE_MAX_PER_PHASE = 40;

/** Nettoie un modèle reçu : phases connues, segments valides, 3 niveaux au plus, sans doublon. Jamais d'exception. */
export function normalizeFolderTemplate(raw: unknown): GedFolderTemplate {
  const out: GedFolderTemplate = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const phase of DOCUMENT_PHASES) {
    const list = (raw as Record<string, unknown>)[phase];
    if (!Array.isArray(list)) continue;
    const seen = new Set<string>();
    const paths: string[] = [];
    for (const entry of list) {
      if (typeof entry !== 'string') continue;
      const segments: string[] = [];
      for (const part of entry.split('/')) {
        const { name } = normalizeFolderName(part);
        if (!name) { segments.length = 0; break; }
        segments.push(name);
      }
      if (segments.length === 0 || segments.length > FOLDER_MAX_DEPTH) continue;
      const key = segments.map(folderNameKey).join('/');
      if (seen.has(key)) continue;
      seen.add(key);
      paths.push(segments.join('/'));
      if (paths.length >= TEMPLATE_MAX_PER_PHASE) break;
    }
    if (paths.length) out[phase] = paths;
  }
  return out;
}

/** Les chemins d'une phase, parents avant enfants (un parent implicite est ajouté). */
export function templatePaths(template: GedFolderTemplate, phase: string): string[][] {
  const seen = new Set<string>();
  const result: string[][] = [];
  for (const path of template[phase] ?? []) {
    const segments = path.split('/');
    for (let i = 1; i <= segments.length; i += 1) {
      const slice = segments.slice(0, i);
      const key = slice.map(folderNameKey).join('/');
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(slice);
    }
  }
  return result.sort((a, b) => a.length - b.length);
}
