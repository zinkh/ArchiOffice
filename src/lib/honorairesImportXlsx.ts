// Lecture du classeur « Planning des règlements d'honoraires » dans le navigateur : une grille par feuille,
// que le parseur pur (honorairesPlanning.ts) transforme en affaires et échéances.
import * as XLSX from 'xlsx';
import { lireClasseurHonoraires, type AffaireLue, type Grille } from './honorairesPlanning';

export async function lireClasseurHonorairesFichier(fichier: File): Promise<AffaireLue[]> {
  const classeur = XLSX.read(await fichier.arrayBuffer(), { type: 'array', cellDates: false });
  return lireClasseurHonoraires(classeur.SheetNames.map(nom => ({
    nom,
    lignes: XLSX.utils.sheet_to_json<any[]>(classeur.Sheets[nom], { header: 1, raw: true, defval: null }) as Grille,
  })));
}
