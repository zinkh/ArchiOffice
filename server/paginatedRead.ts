// PostgREST plafonne une réponse à 1 000 lignes sans le dire. Lecture complète, par
// tranches ; une erreur est levée, jamais confondue avec une liste vide.
const TAILLE = 1000;

export async function fetchAllRows(requete: () => any): Promise<Record<string, any>[]> {
  const lignes: Record<string, any>[] = [];
  for (let debut = 0; ; debut += TAILLE) {
    const { data, error } = await requete().range(debut, debut + TAILLE - 1);
    if (error) throw error;
    lignes.push(...(data || []));
    if ((data || []).length < TAILLE) return lignes;
  }
}
