// Lecture du classeur « Suivi VISA » dans le navigateur : une grille de cellules par feuille,
// que le parseur pur (visaImportParser.ts) transforme en feuilles structurées. Les dates restent
// des numéros de série Excel (`raw: true`) pour ne dépendre d'aucun fuseau horaire.
import * as XLSX from 'xlsx';
import { lireClasseur, type FeuilleImportee, type GrilleFeuille } from './visaImportParser';

export async function lireClasseurVisa(fichier: File): Promise<FeuilleImportee[]> {
  const octets = await fichier.arrayBuffer();
  const classeur = XLSX.read(octets, { type: 'array', cellDates: false });
  const grilles: GrilleFeuille[] = classeur.SheetNames.map(nom => ({
    nom,
    lignes: XLSX.utils.sheet_to_json<any[]>(classeur.Sheets[nom], { header: 1, raw: true, defval: null }) as GrilleFeuille['lignes'],
  }));
  return lireClasseur(grilles);
}
