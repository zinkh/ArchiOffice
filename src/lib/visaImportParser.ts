// Lecture du tableau Excel « Suivi VISA » (une feuille par lot) : logique pure, sans fichier ni
// réseau. L'écran lit le classeur (src/lib/visaImportXlsx.ts) et ne transmet que des GRILLES de
// cellules ; ce module les transforme en feuilles structurées, que le serveur rapproche des lots
// et des entreprises de l'affaire (server/routes/visaSuiviImport.ts).
//
// Structure reconnue d'une feuille de lot :
//   - en-tête : « Lot : 05 », intitulé, « Date émission : », « L'ENTREPRISE : » ;
//   - un tableau dont la ligne d'en-tête commence par « Identifiant » et porte « Date récep. »,
//     « Ind. », « Ex. », « Etat » (colonnes retrouvées par leur libellé : une feuille décalée est
//     lue comme les autres), l'émetteur étant la colonne sans titre juste avant la date ;
//   - des sections « Dossier Technique » et « Plans », puis « Observations » et
//     « Documents à fournir », puis des mentions de bas de page (ignorées).
// Les intertitres (ligne qui n'a qu'un libellé en première colonne) sont ignorés. Rien n'est
// deviné : une date, un nombre d'exemplaires ou un état douteux est conservé en observation et la
// ligne est signalée à valider.
import { dateIso, estEtat, normaliserIndice, normaliserTexte, type VisaDocType, type VisaEtat } from './visaSuivi';

export type Cellule = string | number | boolean | Date | null | undefined;

export interface GrilleFeuille {
  nom: string;
  lignes: Cellule[][];
}

export type DrapeauLigne =
  | 'sans_date'          // aucune date de réception : rattachée selon le choix de l'utilisateur
  | 'ex_date'            // une date dans la colonne « Ex. » : sens incertain
  | 'ex_texte'           // texte dans la colonne « Ex. »
  | 'etat_date'          // une date dans la colonne « Etat » : le visa n'est pas déduit
  | 'etat_inconnu'       // état non reconnu
  | 'date_illisible';    // date de réception non lisible

export interface LigneImportee {
  /** Numéro de ligne dans la feuille (à partir de 1), pour retrouver la cellule dans Excel. */
  ligne: number;
  type: VisaDocType;
  designation: string;
  emetteur: string | null;
  indice: string | null;
  date_reception: string | null;
  nb_exemplaires: number | null;
  etat: VisaEtat;
  observations: string | null;
  drapeaux: DrapeauLigne[];
}

export interface FeuilleImportee {
  /** Nom de l'onglet. */
  nom: string;
  /** Numéros de lot lus dans l'en-tête (plusieurs pour « Lots : 01 - 02 »). */
  numeros_lot: string[];
  titre_lot: string | null;
  entreprise: string | null;
  date_emission: string | null;
  lignes: LigneImportee[];
  a_fournir: { ligne: number; designation: string }[];
  observations_feuille: string[];
  intertitres_ignores: number;
  /** Raison pour laquelle la feuille n'est pas un tableau de VISA (page de garde, liste de plans...). */
  ignoree?: string;
}

const MAX_ANNEE = 2100;

/** Date lue dans une cellule : Date, numéro de série Excel, AAAA-MM-JJ ou JJ/MM/AAAA. */
export function dateCellule(v: Cellule): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return null;
    const m = String(v.getMonth() + 1).padStart(2, '0');
    const d = String(v.getDate()).padStart(2, '0');
    return dateIso(`${v.getFullYear()}-${m}-${d}`);
  }
  if (typeof v === 'number') {
    // Numéros de série : 36526 (2000-01-01) à 73050 (2099-12-31). En dessous, c'est un nombre.
    if (!Number.isFinite(v) || v < 36526 || v > 73050) return null;
    const t = new Date(Math.round((v - 25569) * 86400000));
    return dateIso(`${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`);
  }
  if (typeof v !== 'string') return null;
  const s = v.trim();
  const iso = dateIso(s);
  if (iso) return iso;
  const fr = /^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/.exec(s);
  if (fr && Number(fr[3]) < MAX_ANNEE) return dateIso(`${fr[3]}-${fr[2].padStart(2, '0')}-${fr[1].padStart(2, '0')}`);
  return null;
}

const texteCellule = (v: Cellule): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return dateCellule(v) ?? '';
  return String(v).replace(/\s+/g, ' ').trim();
};

const vide = (v: Cellule) => texteCellule(v) === '';

const enFrancais = (iso: string) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);

/** Numéros de lot d'une ligne « Lot : 05 », « Lots : 01 - 02 », « Lot : 8.2 », « Lot : 4-1 GROS-ŒUVRE ». */
export function lireEnteteLot(a: string, b: string): { numeros: string[]; titre: string | null } | null {
  const m = /^lots?\s*:?\s*(.*)$/i.exec(a.trim());
  if (!m) return null;
  const reste = m[1].trim();
  const source = reste || b.trim();
  const jetons = /^(\d+[a-z]?(?:[.\-]\d+[a-z]?)*)(?:\s+[-–]\s+(\d+[a-z]?(?:[.\-]\d+[a-z]?)*))?(?=\s|$)(.*)$/i.exec(source);
  if (!jetons) return { numeros: [], titre: source || null };
  const numeros = [jetons[1], jetons[2]].filter((x): x is string => !!x);
  const titre = [jetons[3].trim(), reste ? b.trim() : ''].filter(Boolean).join(' ').replace(/^[-–\s]+/, '').trim();
  return { numeros, titre: titre || null };
}

function etatDepuisTexte(s: string): VisaEtat | null {
  const n = normaliserTexte(s);
  if (!n) return null;
  if (n === 'v' || n === 'vise') return 'V';
  if (n === 'vo' || n === 'vise avec observations' || n === 'vise avec observation') return 'VO';
  if (n === 'r' || n === 'refuse') return 'R';
  if (n === 'so' || n.startsWith('sans objet') || n === 'sans') return 'SO';
  if (n === 'en attente') return 'en_attente';
  const brut = s.trim().toUpperCase();
  return estEtat(brut) ? brut : null;
}

type Section = 'dossier_technique' | 'plan' | 'observations' | 'a_fournir';

function sectionDepuisTitre(titre: string): Section | null {
  const n = normaliserTexte(titre);
  if (n === 'dossier technique' || n === 'dossiers techniques') return 'dossier_technique';
  if (n === 'plans' || n === 'plan') return 'plan';
  if (n === 'observations' || n === 'observation') return 'observations';
  if (n.startsWith('documents a fournir') || n === 'a fournir') return 'a_fournir';
  return null;
}

const estPiedDePage = (a: string) => /^le visa des documents/i.test(a) || /^la d[ée]livrance du visa/i.test(a) || /^\(\d\)$/.test(a.trim());

/** Colonnes du tableau, retrouvées par les libellés de la ligne d'en-tête. */
function colonnes(entete: Cellule[]) {
  const idx = (re: RegExp) => entete.findIndex(c => re.test(normaliserTexte(c)));
  const date = idx(/^date recep/);
  const indice = idx(/^ind$/);
  const ex = idx(/^ex$/);
  const etat = idx(/^etat$/);
  if (date < 0 || indice < 0 || etat < 0) return null;
  return { date, indice, ex, etat, emetteur: date - 1 };
}

export function lireFeuille(grille: GrilleFeuille): FeuilleImportee {
  const out: FeuilleImportee = {
    nom: grille.nom, numeros_lot: [], titre_lot: null, entreprise: null, date_emission: null,
    lignes: [], a_fournir: [], observations_feuille: [], intertitres_ignores: 0,
  };
  const rows = grille.lignes;
  const enteteIdx = rows.findIndex(r => normaliserTexte(r[0]) === 'identifiant');
  if (enteteIdx < 0) return { ...out, ignoree: 'Pas de tableau « Identifiant » : feuille ignorée.' };
  const cols = colonnes(rows[enteteIdx]);
  if (!cols) return { ...out, ignoree: 'Colonnes « Date récep. », « Ind. » et « Etat » introuvables : feuille ignorée.' };

  // En-tête de la feuille.
  for (let i = 0; i < enteteIdx; i++) {
    const a = texteCellule(rows[i][0]);
    const b = texteCellule(rows[i][1]);
    if (!a) continue;
    if (!out.numeros_lot.length && !out.titre_lot) {
      const lot = lireEnteteLot(a, b);
      if (lot) { out.numeros_lot = lot.numeros; out.titre_lot = lot.titre; continue; }
    }
    if (/^date [ée]mission/i.test(a)) { out.date_emission = dateCellule(rows[i][1]); continue; }
    if (/^l.?entreprise/i.test(a)) { out.entreprise = b || null; continue; }
  }

  let section: Section = 'dossier_technique';
  for (let i = enteteIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    const a = texteCellule(r[0]);
    const numero = i + 1;
    const reste = r.slice(1);
    if (!a && reste.every(vide)) continue;
    if (estPiedDePage(a)) break;

    const nouvelle = reste.every(vide) ? sectionDepuisTitre(a) : null;
    if (nouvelle) { section = nouvelle; continue; }

    // Légende des états, imprimée sous le tableau : jamais un document.
    if (/^vis[ée] sans observation/i.test(a)) continue;

    if (section === 'observations') {
      // Ligne d'en-tête « Document | Ind. | Etat | Observations » : ignorée ; les autres lignes
      // (document, indice, état, texte) sont gardées telles quelles, cellules jointes par « | ».
      if (normaliserTexte(a) === 'document') continue;
      const ligneObs = [a, ...reste.map(texteCellule)].filter(Boolean).join(' | ');
      if (ligneObs) out.observations_feuille.push(ligneObs);
      continue;
    }
    if (section === 'a_fournir') { if (a) out.a_fournir.push({ ligne: numero, designation: a }); continue; }

    const donnees = [cols.emetteur, cols.date, cols.indice, cols.ex, cols.etat].filter(c => c >= 1);
    const sansDonnees = donnees.every(c => vide(r[c]));
    if (!a || sansDonnees) { if (a) out.intertitres_ignores += 1; continue; }

    const drapeaux: DrapeauLigne[] = [];
    const notes: string[] = [];
    const emetteur = texteCellule(r[cols.emetteur]) || null;

    const dateReception = dateCellule(r[cols.date]);
    if (!dateReception && !vide(r[cols.date])) {
      drapeaux.push('date_illisible');
      notes.push(`Date de réception illisible : ${texteCellule(r[cols.date])}`);
    }
    if (!dateReception) drapeaux.push('sans_date');

    let nb: number | null = null;
    if (cols.ex >= 0 && !vide(r[cols.ex])) {
      const v = r[cols.ex];
      const d = dateCellule(v);
      if (d) { drapeaux.push('ex_date'); notes.push(`Date dans la colonne Ex. : ${enFrancais(d)}`); }
      else if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10000) nb = v;
      else if (/^\d{1,5}$/.test(texteCellule(v))) nb = Number(texteCellule(v));
      else { drapeaux.push('ex_texte'); notes.push(`Colonne Ex. : ${texteCellule(v)}`); }
    }

    let etat: VisaEtat = 'en_attente';
    if (!vide(r[cols.etat])) {
      const v = r[cols.etat];
      const d = dateCellule(v);
      if (d) { drapeaux.push('etat_date'); notes.push(`Date dans la colonne Etat : ${enFrancais(d)} (état non déduit)`); }
      else {
        const e = etatDepuisTexte(texteCellule(v));
        if (e) etat = e;
        else { drapeaux.push('etat_inconnu'); notes.push(`Etat non reconnu : ${texteCellule(v)}`); }
      }
    }

    out.lignes.push({
      ligne: numero,
      type: section === 'plan' ? 'plan' : 'dossier_technique',
      designation: a.slice(0, 500),
      emetteur,
      indice: normaliserIndice(r[cols.indice]),
      date_reception: dateReception,
      nb_exemplaires: nb,
      etat,
      observations: notes.length ? notes.join(' ; ') : null,
      drapeaux,
    });
  }
  return out;
}

/** Les feuilles d'un classeur : celles sans tableau « Identifiant » (page de garde...) sont marquées `ignoree`. */
export function lireClasseur(grilles: GrilleFeuille[]): FeuilleImportee[] {
  return grilles.map(lireFeuille);
}
