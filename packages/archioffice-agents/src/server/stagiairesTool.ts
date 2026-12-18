// Outil d'agent et de MCP pour le SUIVI DES STAGIAIRES (Équipe et RH, onglet Stagiaires) : une fiche
// par stage (contact du cabinet, école, formation, période, tuteur, gratification, absences, notes).
//
// Simple client de /api/stagiaires (server/routes/stagiaires.ts) : même jeton, même cabinet, mêmes
// validations que l'écran, et même réservation aux administrateurs, managers et au profil
// administratif (ROLES_STAGIAIRES) : une personne qui n'y a pas droit reçoit le 403 de la route,
// relayé tel quel. Le statut, le minimum légal de gratification et les alertes sont CALCULÉS par le
// serveur : l'outil les lit, il ne les écrit jamais. Les pièces jointes (convention, attestation)
// restent hors de portée des agents, comme dans l'index de recherche.
//
// Le stagiaire est une fiche CONTACT (nom, e-mail et téléphone relus du contact) ; le tuteur est une
// personne de l'équipe, désignée par son nom, son e-mail ou son identifiant (lu dans /api/team).
// Supprimer passe par needs_confirmation puis confirm: true.
import { failure, norm, text, type Json, type ToolRequest } from './toolRequest.js';

type Result = { response: Json; summary?: string };

const ECRAN = '/team?tab=stagiaires';
const STATUTS = ['prevu', 'en_cours', 'termine', 'interrompu'] as const;

/** Champs de la fiche transmis tels quels à la route, qui les valide. */
const CHAMPS = [
  'ecole', 'formation', 'niveau', 'mission', 'date_debut', 'date_fin', 'heures_par_semaine', 'jours_absence',
  'gratification_mensuelle', 'date_naissance', 'interrompu', 'date_interruption', 'notes',
] as const;

const confirmation = (aTraiter: unknown, extra: Json = {}): Result => ({
  response: { needs_confirmation: true, concerne: aTraiter, ...extra, instruction: "Présente cela à l'utilisateur. Ne rappelle l'outil avec confirm: true qu'après son accord explicite." },
});

const champProps = {
  ecole: { type: 'string', description: 'École ou établissement' },
  formation: { type: 'string', description: 'Formation suivie (ex. Master architecture)' },
  niveau: { type: 'string', description: "Niveau d'études (ex. L3, M1)" },
  mission: { type: 'string', description: 'Mission confiée pendant le stage' },
  date_debut: { type: 'string', description: 'YYYY-MM-DD' },
  date_fin: { type: 'string', description: 'YYYY-MM-DD' },
  heures_par_semaine: { type: 'number', description: 'Heures de présence par semaine (35 par défaut, 48 au plus)' },
  jours_absence: { type: 'number', description: "Jours ouvrés d'absence à retirer de la présence" },
  gratification_mensuelle: { type: 'number', description: 'Gratification mensuelle brute prévue à la convention, en euros (null pour effacer)' },
  date_naissance: { type: 'string', description: 'YYYY-MM-DD (donnée personnelle, sert aux règles propres aux mineurs)' },
  interrompu: { type: 'boolean' },
  date_interruption: { type: 'string', description: 'YYYY-MM-DD, pendant le stage, si interrompu' },
  notes: { type: 'string' },
};

export const STAGIAIRES_TOOL = {
  name: 'manage_stagiaires',
  description:
    "Lit et tient à jour le SUIVI DES STAGIAIRES du cabinet (Équipe et RH, onglet Stagiaires) : une fiche par stage, avec le contact du stagiaire, l'école, la formation, le niveau, la mission, la période, le tuteur, les heures par semaine, les absences, la gratification et des notes. " +
    "C'est la seule source pour un stagiaire : ne réponds jamais sur un stagiaire (tuteur, période, convention, gratification) sans l'avoir lu ici. " +
    "list : toutes les fiches (filtres recherche = nom, statut = prevu, en_cours, termine, interrompu). get : une fiche complète (stagiaire = nom, ou stagiaire_id). " +
    "create : contact (nom exact de la fiche contact, ou contact_id ; le contact doit exister, sinon crée-le d'abord) + date_debut + date_fin, et les autres champs connus. " +
    "update : stagiaire (nom ou stagiaire_id) + les seuls champs à changer ; tuteur = nom, e-mail ou identifiant d'une personne de l'équipe (chaîne vide pour le retirer). " +
    "remove : confirmation en deux temps (les pièces jointes de la fiche sont supprimées avec elle). " +
    "Le statut, le minimum légal de gratification et les alertes (durée, mineur, gratification manquante ou insuffisante) sont calculés par le système : lis-les, ne les invente pas. La convention et l'attestation sont des pièces jointes que tu ne lis pas : n'affirme jamais qu'elles manquent.",
  parametersJsonSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'get', 'create', 'update', 'remove'] },
      stagiaire: { type: 'string', description: 'get, update, remove : nom du stagiaire (prénom et nom)' },
      stagiaire_id: { type: 'string', description: 'get, update, remove : identifiant de la fiche (prioritaire sur stagiaire)' },
      recherche: { type: 'string', description: 'list : filtre sur le nom' },
      statut: { type: 'string', enum: [...STATUTS], description: 'list : filtre sur le statut' },
      contact: { type: 'string', description: 'create, update : nom de la fiche contact du stagiaire' },
      contact_id: { type: 'string', description: 'create, update : identifiant de la fiche contact (prioritaire sur contact)' },
      tuteur: { type: 'string', description: "create, update : nom, e-mail ou identifiant d'une personne de l'équipe ; chaîne vide pour retirer le tuteur" },
      ...champProps,
      confirm: { type: 'boolean', description: "remove : laisser vide au premier appel ; true seulement après l'accord explicite de l'utilisateur." },
    },
    required: ['action'],
  },
};

const erreur = (json: Json | null, res: Response, defaut: string): Result => {
  if (res.status === 403) {
    return failure(json?.error || 'Accès refusé.', { instruction: "Le suivi des stagiaires est réservé aux administrateurs, managers et au profil administratif du cabinet. Dis-le à l'utilisateur, sans contourner." });
  }
  return failure(json?.error || `${defaut} (HTTP ${res.status}).`);
};

const nomComplet = (s: Json) => [text(s.prenom), text(s.nom)].filter(Boolean).join(' ');
const nomsPossibles = (s: Json) => [nomComplet(s), [text(s.nom), text(s.prenom)].filter(Boolean).join(' ')].map(norm);

type Equipe = Json[];
const nomDe = (equipe: Equipe, id: unknown) => {
  const p = equipe.find(x => String(x.id) === String(id));
  return p ? text(p.name) || text(p.email) || String(id) : null;
};

/** Fiche telle que l'agent la présente : identité, stage, tuteur nommé, statut et calcul du serveur. */
function vue(s: Json, equipe: Equipe): Json {
  const calcul: Json = s.calcul || {};
  return {
    id: s.id,
    stagiaire: nomComplet(s),
    contact_id: s.contact_id ?? null,
    ...(s.contact_supprime ? { contact_supprime: true } : {}),
    email: s.email ?? null,
    telephone: s.telephone ?? null,
    ecole: s.ecole ?? null,
    formation: s.formation ?? null,
    niveau: s.niveau ?? null,
    mission: s.mission ?? null,
    date_debut: s.date_debut,
    date_fin: s.date_fin,
    statut: s.statut,
    jours_avant_fin: s.jours_avant_fin ?? null,
    interrompu: !!s.interrompu,
    date_interruption: s.date_interruption ?? null,
    tuteur: s.tuteur_id ? { id: s.tuteur_id, nom: nomDe(equipe, s.tuteur_id) ?? 'personne qui ne fait plus partie de l’équipe' } : null,
    heures_par_semaine: s.heures_par_semaine != null ? Number(s.heures_par_semaine) : null,
    jours_absence: s.jours_absence ?? 0,
    gratification_mensuelle: s.gratification_mensuelle != null ? Number(s.gratification_mensuelle) : null,
    date_naissance: s.date_naissance ?? null,
    notes: s.notes ?? null,
    calcul: {
      jours_presence: calcul.joursPresence ?? null,
      heures: calcul.heures ?? null,
      gratification_obligatoire: calcul.gratificationDue ?? null,
      minimum_mensuel_legal: calcul.minimumMensuelPlein ?? null,
      minimum_total_legal: calcul.minimumTotal ?? null,
      prevu_total: calcul.prevuTotal ?? null,
      alertes: Array.isArray(calcul.alertes) ? calcul.alertes.map((a: Json) => `${a.code} (${a.niveau})`) : [],
    },
  };
}

export async function manageStagiaires(request: ToolRequest, args: Json): Promise<Result> {
  const action = text(args.action);
  if (!['list', 'get', 'create', 'update', 'remove'].includes(action)) return failure('action doit valoir list, get, create, update ou remove.');

  let equipe: Equipe | null = null;
  const lireEquipe = async (): Promise<Equipe> => {
    if (equipe) return equipe;
    const { res, json } = await request('/api/team');
    equipe = res.ok && Array.isArray(json) ? json : [];
    return equipe;
  };

  const lireFiches = async (): Promise<{ fiches?: Json[]; err?: Result }> => {
    const { res, json } = await request('/api/stagiaires');
    if (!res.ok) return { err: erreur(json, res, 'Lecture des stagiaires impossible') };
    return { fiches: Array.isArray(json) ? json : [] };
  };

  /** Fiche désignée par stagiaire_id ou par le nom (exact, sinon partiel s'il est unique). */
  const trouverFiche = async (): Promise<{ fiche?: Json; err?: Result }> => {
    const id = text(args.stagiaire_id);
    const nom = norm(args.stagiaire);
    if (!id && !nom) return { err: failure('stagiaire (nom) ou stagiaire_id est requis.') };
    const { fiches, err } = await lireFiches();
    if (!fiches) return { err };
    let trouvees = id ? fiches.filter(f => String(f.id) === id) : fiches.filter(f => nomsPossibles(f).includes(nom));
    if (!id && !trouvees.length) trouvees = fiches.filter(f => nomsPossibles(f).some(n => n.includes(nom)));
    if (trouvees.length === 1) return { fiche: trouvees[0] };
    const candidats = (trouvees.length ? trouvees : fiches).map(f => ({ id: f.id, stagiaire: nomComplet(f), date_debut: f.date_debut, date_fin: f.date_fin }));
    return {
      err: failure(
        trouvees.length ? `Plusieurs stagiaires correspondent à « ${text(args.stagiaire)} » : précise stagiaire_id.` : `Stagiaire « ${text(args.stagiaire) || id} » introuvable dans le suivi des stagiaires.`,
        { stagiaires: candidats },
      ),
    };
  };

  /** Contact du stagiaire : contact_id, sinon nom exact (prénom nom, nom prénom ou raison sociale). */
  const trouverContact = async (): Promise<{ id?: string; err?: Result }> => {
    const id = text(args.contact_id);
    if (id) return { id };
    const nom = norm(args.contact);
    if (!nom) return {};
    const { res, json } = await request('/api/contacts');
    if (!res.ok || !Array.isArray(json)) return { err: failure('Lecture des contacts impossible.') };
    const libelles = (c: Json) => [
      [text(c.first_name), text(c.last_name)].filter(Boolean).join(' '),
      [text(c.last_name), text(c.first_name)].filter(Boolean).join(' '),
      text(c.company_name),
    ].map(norm).filter(Boolean);
    const trouves = json.filter((c: Json) => libelles(c).includes(nom));
    if (trouves.length === 1) return { id: String(trouves[0].id) };
    if (trouves.length > 1) {
      return { err: failure(`Plusieurs contacts s'appellent « ${text(args.contact)} » : précise contact_id.`, { contacts: trouves.map((c: Json) => ({ id: c.id, nom: libelles(c)[0], email: c.email || c.email_work || null })) }) };
    }
    return { err: failure(`Aucune fiche contact « ${text(args.contact)} » dans le cabinet. Le stagiaire doit d'abord exister comme contact (create_record sur contacts), puis rappelle cet outil.`) };
  };

  /** Tuteur : undefined = ne pas toucher, null = retirer, sinon identifiant d'une personne de l'équipe. */
  const trouverTuteur = async (): Promise<{ id?: string | null; err?: Result }> => {
    if (args.tuteur === undefined) return {};
    const v = norm(args.tuteur);
    if (!v) return { id: null };
    const membres = (await lireEquipe()).filter(p => p.system_role !== 'guest');
    let trouves = membres.filter(p => String(p.id) === text(args.tuteur) || norm(p.email) === v || norm(p.name) === v);
    if (!trouves.length) trouves = membres.filter(p => norm(p.name).includes(v));
    if (trouves.length === 1) return { id: String(trouves[0].id) };
    return {
      err: failure(
        trouves.length ? `Plusieurs personnes de l'équipe correspondent à « ${text(args.tuteur)} » : précise son e-mail.` : `« ${text(args.tuteur)} » ne fait pas partie de l'équipe du cabinet.`,
        { equipe: (trouves.length ? trouves : membres).map(p => ({ id: p.id, nom: p.name, email: p.email })) },
      ),
    };
  };

  const corps = (): Json => {
    const out: Json = {};
    for (const k of CHAMPS) if (args[k] !== undefined) out[k] = args[k];
    return out;
  };

  if (action === 'list') {
    const { fiches, err } = await lireFiches();
    if (!fiches) return err!;
    const recherche = norm(args.recherche);
    const statut = text(args.statut);
    const retenues = fiches
      .filter(f => !recherche || nomsPossibles(f).some(n => n.includes(recherche)))
      .filter(f => !statut || f.statut === statut);
    const eq = await lireEquipe();
    return { response: { count: retenues.length, stagiaires: retenues.map(f => vue(f, eq)), ecran: ECRAN } };
  }

  if (action === 'get') {
    const { fiche, err } = await trouverFiche();
    if (!fiche) return err!;
    return { response: { stagiaire: vue(fiche, await lireEquipe()), ecran: ECRAN } };
  }

  if (action === 'create') {
    const contact = await trouverContact();
    if (contact.err) return contact.err;
    if (!contact.id) return failure('contact (nom de la fiche contact du stagiaire) ou contact_id est requis.');
    const tuteur = await trouverTuteur();
    if (tuteur.err) return tuteur.err;
    const payload: Json = { ...corps(), contact_id: contact.id };
    if (tuteur.id !== undefined) payload.tuteur_id = tuteur.id;
    const { res, json } = await request('/api/stagiaires', 'POST', payload);
    if (!res.ok) return erreur(json, res, 'Création du stagiaire impossible');
    return { response: { success: true, stagiaire: vue(json, await lireEquipe()), ecran: ECRAN }, summary: `Stagiaire ${nomComplet(json)} ajouté` };
  }

  const { fiche, err } = await trouverFiche();
  if (!fiche) return err!;
  const url = `/api/stagiaires/${encodeURIComponent(String(fiche.id))}`;

  if (action === 'update') {
    const payload = corps();
    if (args.contact_id !== undefined || args.contact !== undefined) {
      const contact = await trouverContact();
      if (contact.err) return contact.err;
      if (contact.id) payload.contact_id = contact.id;
    }
    const tuteur = await trouverTuteur();
    if (tuteur.err) return tuteur.err;
    if (tuteur.id !== undefined) payload.tuteur_id = tuteur.id;
    if (!Object.keys(payload).length) return failure('Rien à modifier : donne au moins un champ.');
    const { res, json } = await request(url, 'PUT', payload);
    if (!res.ok) return erreur(json, res, 'Modification du stagiaire impossible');
    return { response: { success: true, modifies: Object.keys(payload), stagiaire: vue(json, await lireEquipe()), ecran: ECRAN }, summary: `Fiche de ${nomComplet(json)} modifiée` };
  }

  // remove
  if (args.confirm !== true) {
    return confirmation({ stagiaire_id: fiche.id, stagiaire: nomComplet(fiche), date_debut: fiche.date_debut, date_fin: fiche.date_fin }, { avertissement: 'La fiche et ses pièces jointes (convention, attestation) seront supprimées.' });
  }
  const { res, json } = await request(url, 'DELETE');
  if (!res.ok) return erreur(json, res, 'Suppression du stagiaire impossible');
  return { response: { success: true }, summary: `Fiche de ${nomComplet(fiche)} supprimée` };
}
