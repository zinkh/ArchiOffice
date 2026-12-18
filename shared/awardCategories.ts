// Une seule catégorie par avis pour conserver le total des marchés.
// Les équipements spécialisés priment sur les usages plus généraux.
const rules = {
  health: /\b(hopital|hospitalier\w*|ehpad|sante|clinique|medico[- ]social\w*|medical\w*|chu)\b/,
  education: /\b(ecoles?|scolaire\w*|lycees?|colleges?|universit\w*|creches?|campus|enseignement|periscolaire\w*|iut)\b/,
  sports: /\b(sport\w*|gymnases?|piscines?|stades?|aquatique\w*|vestiaires?)\b/,
  culture: /\b(musees?|mediatheques?|bibliotheques?|theatres?|culturel\w*|conservatoires?|cinemas?|patrimoine|eglises?)\b/,
  offices: /\b(bureaux?|tertiaire\w*|siege social)\b/,
  housing: /\b(logements?|habitat\w*|residences?|appartements?|immeubles? residentiels?)\b/,
  civic: /\b(mairies?|hotels? de ville|casernes?|gendarmeries?|commissariats?|securite civile|centres? de secours|administratif\w*|salles? des fetes)\b/,
  infrastructure: /\b(voirie\w*|espaces? publics?|amenagements? urbains?|assainissement|ponts?|passerelles?|pistes? cyclables?|infrastructures?)\b/,
  industrial: /\b(ateliers?|industriel\w*|entrepots?|usines?|centres? techniques?|hangars?)\b/,
};

export const awardCategories = [...Object.keys(rules), 'other'];
const entries = Object.entries(rules);

export function awardCategory(title?: string | null): string {
  const text = (title ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return entries.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other';
}
