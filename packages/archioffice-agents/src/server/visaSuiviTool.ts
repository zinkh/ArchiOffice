// Outil d'agent et de MCP pour le SUIVI VISA d'une opération (onglet VISA) : fiches par lot et par
// entreprise (un envoi = une fiche, numéro d'envoi attribué par le serveur), documents de chaque
// fiche, indices successifs et récapitulatif.
//
// Simple client de /api/projects/:id/visa-suivi/** (server/routes/visaSuivi.ts) : même jeton, même
// cabinet, mêmes validations que l'écran. Le statut d'une fiche est CALCULÉ par le serveur d'après
// l'état de ses lignes : l'outil ne l'écrit jamais, il change l'état des lignes (set_etat).
// Rejouer est sans risque ; supprimer passe par needs_confirmation puis confirm: true.
import { failure, norm, text, type Json, type ToolRequest } from './toolRequest.js';

type Result = { response: Json; summary?: string };

const ETATS = ['en_attente', 'V', 'VO', 'R', 'SO'] as const;
const TYPES = ['dossier_technique', 'plan', 'autre'] as const;

const confirmation = (aTraiter: unknown, extra: Json = {}): Result => ({
  response: { needs_confirmation: true, concerne: aTraiter, ...extra, instruction: "Présente cela à l'utilisateur. Ne rappelle l'outil avec confirm: true qu'après son accord explicite." },
});

const ligneProps = {
  type: { type: 'string', enum: [...TYPES] },
  designation: { type: 'string' },
  emetteur: { type: 'string', description: 'Émetteur ou fabricant' },
  indice: { type: 'string', description: 'Indice du document (A, B, C...)' },
  date_document: { type: 'string', description: 'YYYY-MM-DD' },
  date_reception: { type: 'string', description: 'YYYY-MM-DD' },
  nb_exemplaires: { type: 'number' },
  etat: { type: 'string', enum: [...ETATS], description: 'en_attente, V (favorable), VO (avec observations), R (refusé), SO (sans objet)' },
  observations: { type: 'string' },
};

export const VISA_SUIVI_TOOL = {
  name: 'manage_visas',
  description:
    "Suit les VISA des documents d'exécution des entreprises (onglet VISA). Une FICHE = un envoi d'une entreprise pour un lot (numéro d'envoi attribué par le système) ; elle porte plusieurs documents (lignes). " +
    "Un nouvel indice d'un document = une NOUVELLE ligne, l'ancienne est conservée. Le statut de la fiche est calculé d'après l'état de ses lignes : ne l'écris jamais, change l'état des lignes. " +
    "list : fiches (filtres lot, entreprise, etat) avec leurs lignes et les documents à fournir. recap : tous les documents de toutes les entreprises (filtres lot, entreprise, etat, du, au ; historique: true pour tous les indices, sinon dernier indice), avec compteurs par état. " +
    "create_fiche : lot (id, numéro ou titre) + entreprise (nom, ou contact_id) + lignes = [{designation, type, emetteur, indice, date_document, date_reception, nb_exemplaires, etat, observations}] ; date_reception de la fiche facultative. " +
    "add_lignes : fiche_id + lignes. update_ligne : ligne_id + champs à changer. set_etat : fiche_id + ligne_ids + etat (V, VO, R, SO, en_attente). new_indice : ligne_id + indice (+ date_document, date_reception, observations) crée la ligne de l'indice suivant. update_fiche : fiche_id + title, comments, date_reception, date_visa. " +
    "remove_ligne et remove_fiche : confirmation en deux temps. Le visa ne dégage pas l'entreprise de sa responsabilité : ne présente jamais un état V comme une garantie.",
  parametersJsonSchema: {
    type: 'object',
    properties: {
      project_id: { type: 'string', description: "Identifiant de l'opération (search_records sur projects)" },
      action: { type: 'string', enum: ['list', 'recap', 'create_fiche', 'add_lignes', 'update_ligne', 'set_etat', 'new_indice', 'update_fiche', 'remove_ligne', 'remove_fiche'] },
      lot: { type: 'string', description: 'Lot : id, numéro ou titre' },
      entreprise: { type: 'string', description: "Nom de l'entreprise (create_fiche), ou filtre par nom (list, recap)" },
      contact_id: { type: 'string', description: 'create_fiche : contact entreprise du cabinet (prioritaire sur entreprise)' },
      du: { type: 'string', description: 'recap : YYYY-MM-DD' },
      au: { type: 'string', description: 'recap : YYYY-MM-DD' },
      historique: { type: 'boolean' },
      fiche_id: { type: 'string' },
      ligne_id: { type: 'string' },
      ligne_ids: { type: 'array', items: { type: 'string' } },
      lignes: { type: 'array', items: { type: 'object', properties: ligneProps } },
      title: { type: 'string' },
      comments: { type: 'string' },
      date_visa: { type: 'string', description: 'YYYY-MM-DD' },
      ...ligneProps,
      confirm: { type: 'boolean', description: "Laisser vide au premier appel ; true seulement après l'accord explicite de l'utilisateur." },
    },
    required: ['project_id', 'action'],
  },
};

const LIGNE_CHAMPS = ['type', 'designation', 'emetteur', 'indice', 'date_document', 'date_reception', 'nb_exemplaires', 'etat', 'observations'] as const;
const lireChamps = (src: Json): Json => {
  const out: Json = {};
  for (const k of LIGNE_CHAMPS) if (src[k] !== undefined) out[k] = src[k];
  return out;
};
const resumeLigne = (l: Json) => ({ id: l.id, type: l.type, designation: l.designation, emetteur: l.emetteur || null, indice: l.indice || null, date_reception: l.date_reception || null, nb_exemplaires: l.nb_exemplaires ?? null, etat: l.etat, observations: l.observations || null });

export async function manageVisas(request: ToolRequest, pid: string, args: Json): Promise<Result> {
  const action = text(args.action);
  const base = `/api/projects/${encodeURIComponent(pid)}/visa-suivi`;
  const erreur = (json: Json, res: Response, defaut: string) => failure(json?.error || `${defaut} (HTTP ${res.status}).`);

  const lireRecap = async (query = '') => request(`${base}/recap${query}`);

  const trouverLot = async (valeur: unknown): Promise<{ id?: string; erreur?: Result }> => {
    const v = norm(valeur);
    if (!v) return { erreur: failure('lot est requis (id, numéro ou titre).') };
    const { res, json } = await lireRecap();
    if (!res.ok) return { erreur: erreur(json, res, 'Lecture des lots impossible') };
    const lots: Json[] = json.lots ?? [];
    const trouves = lots.filter(l => String(l.id) === text(valeur) || norm(l.lot_number) === v || norm(l.lot_title) === v);
    if (trouves.length === 1) return { id: String(trouves[0].id) };
    return {
      erreur: failure(trouves.length ? `Plusieurs lots correspondent à « ${valeur} » : précise l'id.` : `Lot « ${valeur} » introuvable dans cette opération.`,
        { lots_possibles: (trouves.length ? trouves : lots).map(l => ({ id: l.id, numero: l.lot_number, titre: l.lot_title })) }),
    };
  };

  const parEntreprise = (fiches: Json[], nom: unknown) => {
    const n = norm(nom);
    return n ? fiches.filter(f => norm(f.entreprise_nom) === n) : fiches;
  };

  if (action === 'list') {
    const { res, json } = await request(base);
    if (!res.ok) return erreur(json, res, 'Lecture des fiches VISA impossible');
    let fiches: Json[] = json.fiches ?? [];
    if (text(args.lot)) {
      const { id, erreur: e } = await trouverLot(args.lot);
      if (!id) return e!;
      fiches = fiches.filter(f => f.lot_id === id);
    }
    fiches = parEntreprise(fiches, args.entreprise);
    if (text(args.etat)) fiches = fiches.filter(f => (f.lignes ?? []).some((l: Json) => l.etat === args.etat));
    return {
      response: {
        project_id: pid,
        fiches: fiches.map(f => ({ id: f.id, titre: f.title, lot_id: f.lot_id, entreprise: f.entreprise_nom, numero_envoi: f.numero_envoi ?? null, statut: f.status, date_reception: f.date_reception || null, date_visa: f.date_visa || null, lignes: (f.lignes ?? []).map(resumeLigne) })),
        a_fournir: (json.a_fournir ?? []).map((a: Json) => ({ id: a.id, lot_id: a.lot_id, designation: a.designation })),
      },
    };
  }

  if (action === 'recap') {
    const q = new URLSearchParams();
    if (text(args.lot)) { const { id, erreur: e } = await trouverLot(args.lot); if (!id) return e!; q.set('lot_id', id); }
    if (text(args.etat)) q.set('etat', text(args.etat));
    if (text(args.du)) q.set('du', text(args.du));
    if (text(args.au)) q.set('au', text(args.au));
    if (args.historique === true) q.set('historique', '1');
    if (text(args.entreprise)) {
      const { res: r0, json: j0 } = await lireRecap();
      if (!r0.ok) return erreur(j0, r0, 'Lecture du récapitulatif impossible');
      const ent = (j0.entreprises ?? []).find((e: Json) => norm(e.nom) === norm(args.entreprise));
      if (!ent) return failure(`Entreprise « ${args.entreprise} » absente du suivi VISA.`, { entreprises: (j0.entreprises ?? []).map((e: Json) => e.nom) });
      q.set('entreprise_key', String(ent.key));
    }
    const { res, json } = await lireRecap(q.toString() ? `?${q}` : '');
    if (!res.ok) return erreur(json, res, 'Lecture du récapitulatif impossible');
    const lots = new Map<string, Json>((json.lots ?? []).map((l: Json) => [String(l.id), l]));
    return {
      response: {
        project_id: pid,
        indicateurs: json.indicateurs,
        lignes: (json.lignes ?? []).map((l: Json) => ({ ...resumeLigne(l), lot: [lots.get(String(l.lot_id))?.lot_number, lots.get(String(l.lot_id))?.lot_title].filter(Boolean).join(' ') || null, entreprise: l.entreprise_nom, numero_envoi: l.numero_envoi })),
      },
    };
  }

  if (action === 'create_fiche') {
    const { id, erreur: e } = await trouverLot(args.lot);
    if (!id) return e!;
    const corps: Json = { lot_id: id, lignes: Array.isArray(args.lignes) ? args.lignes.map(lireChamps) : [] };
    if (text(args.contact_id)) corps.contact_id = text(args.contact_id);
    else if (text(args.entreprise)) corps.entreprise_nom = text(args.entreprise);
    for (const k of ['title', 'comments', 'date_reception', 'date_visa'] as const) if (args[k] !== undefined) corps[k] = args[k];
    const { res, json } = await request(`${base}/fiches`, 'POST', corps);
    if (!res.ok) return erreur(json, res, 'Création impossible');
    return { response: { success: true, fiche: { id: json.id, titre: json.title, entreprise: json.entreprise_nom, numero_envoi: json.numero_envoi, statut: json.status, lignes: (json.lignes ?? []).map(resumeLigne) } }, summary: `Fiche VISA n°${json.numero_envoi} créée pour ${json.entreprise_nom}` };
  }

  const ficheId = text(args.fiche_id);
  const ligneId = text(args.ligne_id);

  if (action === 'add_lignes') {
    if (!ficheId) return failure('fiche_id est requis.');
    const lignes = Array.isArray(args.lignes) ? args.lignes.map(lireChamps) : [];
    if (!lignes.length) return failure('lignes est requis (au moins une).');
    const { res, json } = await request(`${base}/fiches/${encodeURIComponent(ficheId)}/lignes`, 'POST', { lignes });
    if (!res.ok) return erreur(json, res, 'Ajout impossible');
    return { response: { success: true, statut_fiche: json.status, ajoutees: (json.lignes ?? []).map(resumeLigne) }, summary: `${json.lignes?.length ?? 0} ligne(s) ajoutée(s)` };
  }

  if (action === 'update_ligne') {
    if (!ligneId) return failure('ligne_id est requis.');
    const champs = lireChamps(args);
    if (!Object.keys(champs).length) return failure('Rien à modifier.');
    const { res, json } = await request(`${base}/lignes/${encodeURIComponent(ligneId)}`, 'PUT', champs);
    if (!res.ok) return erreur(json, res, 'Modification impossible');
    return { response: { success: true, statut_fiche: json.status, ligne: resumeLigne(json.ligne) }, summary: 'Ligne VISA modifiée' };
  }

  if (action === 'set_etat') {
    if (!ficheId) return failure('fiche_id est requis.');
    const ids = Array.isArray(args.ligne_ids) ? args.ligne_ids.map(String) : [];
    if (!text(args.etat) || !ids.length) return failure('etat et ligne_ids (au moins une ligne) sont requis.');
    const { res, json } = await request(`${base}/fiches/${encodeURIComponent(ficheId)}/etat`, 'POST', { ligne_ids: ids, etat: text(args.etat) });
    if (!res.ok) return erreur(json, res, "Changement d'état impossible");
    return { response: { success: true, mises_a_jour: json.mises_a_jour, statut_fiche: json.status }, summary: `${json.mises_a_jour} ligne(s) passée(s) à ${text(args.etat)}` };
  }

  if (action === 'new_indice') {
    if (!ligneId) return failure('ligne_id est requis.');
    if (!text(args.indice)) return failure('indice est requis.');
    const corps: Json = {};
    for (const k of ['indice', 'date_document', 'date_reception', 'nb_exemplaires', 'observations'] as const) if (args[k] !== undefined) corps[k] = args[k];
    const { res, json } = await request(`${base}/lignes/${encodeURIComponent(ligneId)}/indice`, 'POST', corps);
    if (!res.ok) return erreur(json, res, "Création de l'indice impossible");
    return { response: { success: true, statut_fiche: json.status, ligne: resumeLigne(json.ligne) }, summary: `Indice ${text(args.indice)} créé` };
  }

  if (action === 'update_fiche') {
    if (!ficheId) return failure('fiche_id est requis.');
    const corps: Json = {};
    for (const k of ['title', 'comments', 'date_reception', 'date_visa'] as const) if (args[k] !== undefined) corps[k] = args[k];
    if (!Object.keys(corps).length) return failure('Rien à modifier.');
    const { res, json } = await request(`${base}/fiches/${encodeURIComponent(ficheId)}`, 'PUT', corps);
    if (!res.ok) return erreur(json, res, 'Modification impossible');
    return { response: { success: true, fiche: { id: json.id, titre: json.title, statut: json.status, date_reception: json.date_reception, date_visa: json.date_visa } }, summary: 'Fiche VISA modifiée' };
  }

  if (action === 'remove_ligne') {
    if (!ligneId) return failure('ligne_id est requis.');
    if (args.confirm !== true) return confirmation({ ligne_id: ligneId });
    const { res, json } = await request(`${base}/lignes/${encodeURIComponent(ligneId)}`, 'DELETE');
    if (!res.ok) return erreur(json, res, 'Suppression impossible');
    return { response: { success: true, statut_fiche: json.status }, summary: 'Ligne VISA supprimée' };
  }

  if (action === 'remove_fiche') {
    if (!ficheId) return failure('fiche_id est requis.');
    if (args.confirm !== true) {
      const { res, json } = await request(`${base}/fiches/${encodeURIComponent(ficheId)}`);
      if (!res.ok) return erreur(json, res, 'Fiche introuvable');
      return confirmation({ fiche_id: ficheId, titre: json.title, entreprise: json.entreprise_nom, nb_lignes: (json.lignes ?? []).length }, { avertissement: 'La fiche et tous ses documents seront supprimés.' });
    }
    const { res, json } = await request(`${base}/fiches/${encodeURIComponent(ficheId)}`, 'DELETE');
    if (!res.ok) return erreur(json, res, 'Suppression impossible');
    return { response: { success: true }, summary: 'Fiche VISA supprimée' };
  }

  return failure('action inconnue pour manage_visas.');
}
