// Proportions déjà mesurées des images d'inspiration, gardées sur l'appareil : au retour sur l'onglet,
// la grille se pose du premier coup. Simple confort : sans stockage local, les images sont remesurées.
const STORAGE_KEY = 'inspiration:proportions';
const MAX_ENTRIES = 1000;

let ratios: Map<string, number> | null = null;

function load(): Map<string, number> {
  if (ratios) return ratios;
  ratios = new Map();
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    if (Array.isArray(stored)) {
      for (const entry of stored) {
        if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'number') ratios.set(entry[0], entry[1]);
      }
    }
  } catch { /* stockage indisponible ou illisible : on repart de zéro */ }
  return ratios;
}

export function getImageRatio(itemId: string): number | undefined {
  return load().get(itemId);
}

/** Rend `true` si la proportion est nouvelle. */
export function rememberImageRatio(itemId: string, width: number, height: number): boolean {
  if (!width || !height) return false;
  const ratio = Math.round((height / width) * 1000) / 1000;
  const known = load();
  if (known.get(itemId) === ratio) return false;
  known.set(itemId, ratio);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...known].slice(-MAX_ENTRIES)));
  } catch { /* stockage plein ou interdit : la mesure reste en mémoire */ }
  return true;
}
