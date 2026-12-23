// Reprise du classement GED des documents déposés par le connecteur MCP (project_id absent).
//
// SIMULATION PAR DÉFAUT : liste les documents et leur destination, n'écrit rien. L'écriture demande --appliquer et
// passe par PUT /api/documents/:id, la route de l'écran : elle déplace le fichier sur l'espace du cabinet
// (relocateBusinessFile), met à jour sa version courante et refuse une affaire archivée. Jamais d'UPDATE SQL.
//
//   ARCHIOFFICE_URL=https://... ARCHIOFFICE_TOKEN=... ARCHIOFFICE_TENANT_ID=... \
//     npx tsx scripts/reprise-ged-mcp.ts [--prioritaires=id1,id2 --phase-prioritaires=ACT] [--seulement-prioritaires] [--appliquer]
//
//   Simulation hors ligne, sur un export { "documents": [...], "projects": [...] } :
//     npx tsx scripts/reprise-ged-mcp.ts --fichier=export.json
//
// ARCHIOFFICE_TOKEN : jeton de session d'une personne du cabinet. Il se passe par l'environnement, jamais en argument.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { moveDocuments } from '../src/lib/gedMove';
import { planifierReprise, type RepriseDoc, type RepriseLigne, type RepriseProject, type RepriseStatut } from '../server/gedReprise';

const LIBELLES: Record<RepriseStatut, string> = {
  a_reprendre: 'À reprendre',
  deja_classe: 'Déjà classés (laissés tels quels)',
  affaire_archivee: 'Affaire archivée (à rouvrir avant reprise)',
  affaire_introuvable: "Affaire introuvable dans l'agence (laissés tels quels)",
  sans_fiche: 'Sans affaire de rattachement (autre origine, laissés tels quels)',
};
const ORIGINES: Record<NonNullable<RepriseLigne['originePhase']>, string> = {
  imposee: 'phase demandée', document: 'phase du document', category: 'phase lue dans category', aucune: 'sans phase, affiché dans Général',
};

const { values: args } = parseArgs({
  options: {
    fichier: { type: 'string' },
    prioritaires: { type: 'string', default: '' },
    'phase-prioritaires': { type: 'string' },
    'seulement-prioritaires': { type: 'boolean', default: false },
    appliquer: { type: 'boolean', default: false },
  },
});

function apiClient() {
  const { ARCHIOFFICE_URL: url, ARCHIOFFICE_TOKEN: token, ARCHIOFFICE_TENANT_ID: tenantId } = process.env;
  if (!url || !token || !tenantId) throw new Error('ARCHIOFFICE_URL, ARCHIOFFICE_TOKEN et ARCHIOFFICE_TENANT_ID sont requis (ou --fichier pour une simulation hors ligne).');
  return async <T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
    const res = await fetch(`${url.replace(/\/$/, '')}${path}`, {
      method: init.method || 'GET',
      headers: { Authorization: `Bearer ${token}`, 'X-Tenant-Id': tenantId, 'Content-Type': 'application/json' },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error || `${path} : erreur ${res.status}`);
    return data as T;
  };
}

function afficher(lignes: RepriseLigne[]) {
  for (const statut of Object.keys(LIBELLES) as RepriseStatut[]) {
    const groupe = lignes.filter(l => l.statut === statut);
    if (groupe.length === 0) continue;
    console.log(`\n${LIBELLES[statut]} : ${groupe.length}`);
    // Les documents sans affaire de rattachement ne sont pas du ressort de la reprise : le nombre suffit.
    if (statut === 'sans_fiche') continue;
    for (const l of groupe) {
      const suite = l.destination ? ` -> ${l.destination} (${ORIGINES[l.originePhase!]})` : '';
      console.log(`  ${l.prioritaire ? '[prioritaire] ' : ''}${l.doc.id} ${l.doc.name}${suite}`);
    }
  }
}

async function main() {
  if (args.appliquer && args.fichier) throw new Error('--appliquer ne fonctionne pas avec --fichier : la reprise réelle relit les documents par l’API.');
  const api = args.fichier ? null : apiClient();
  const { documents, projects } = api
    ? { documents: await api<RepriseDoc[]>('/api/documents'), projects: await api<RepriseProject[]>('/api/projects') }
    : JSON.parse(fs.readFileSync(args.fichier!, 'utf8')) as { documents: RepriseDoc[]; projects: RepriseProject[] };

  const prioritaires = args.prioritaires.split(',').map(s => s.trim()).filter(Boolean);
  const options = { prioritaires, phasePrioritaires: args['phase-prioritaires'] };
  const lignes = planifierReprise(documents, projects, options).filter(l => !args['seulement-prioritaires'] || l.prioritaire);
  const absents = prioritaires.filter(id => !lignes.some(l => l.doc.id === id));
  console.log(args.appliquer ? 'REPRISE RÉELLE' : 'SIMULATION : rien n’est modifié');
  afficher(lignes);
  if (absents.length) console.log(`\nPrioritaires introuvables ou rattachés à autre chose qu'une affaire : ${absents.join(', ')}`);

  const aReprendre = lignes.filter(l => l.statut === 'a_reprendre');
  if (!args.appliquer || !api) {
    console.log(`\n${aReprendre.length} document(s) seraient déplacés.`);
    return;
  }

  let deplaces = 0, echecs = 0;
  for (const ligne of aReprendre) {
    // Relu juste avant l'écriture : un document classé à la main entre-temps n'est pas touché.
    const [actuel] = await api<RepriseDoc[]>(`/api/documents?id=${encodeURIComponent(ligne.doc.id)}`);
    const [replanifie] = actuel ? planifierReprise([actuel], projects, options) : [];
    if (replanifie?.statut !== 'a_reprendre') { console.log(`  ignoré (déjà classé ou supprimé) : ${ligne.doc.name}`); continue; }
    const { moved, failed } = await moveDocuments([actuel], replanifie.target!, (id, body) => api(`/api/documents/${id}`, { method: 'PUT', body }));
    deplaces += moved.length;
    echecs += failed.length;
    console.log(failed.length ? `  ÉCHEC : ${ligne.doc.name} : ${failed[0].error}` : `  déplacé : ${ligne.doc.name} -> ${replanifie.destination}`);
  }
  console.log(`\n${deplaces} document(s) déplacé(s), ${echecs} échec(s).`);
  if (echecs) process.exitCode = 1;
}

main().catch(e => { console.error(e?.message || e); process.exitCode = 1; });
