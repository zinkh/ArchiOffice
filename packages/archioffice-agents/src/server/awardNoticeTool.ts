// Outil d'agent et de MCP pour la VEILLE CONCURRENTIELLE par les avis de résultats et d'attribution
// (plan Enterprise) : statistiques pluriannuelles, avis, composition de groupement proposée.
//
// Simple client de /api/award-notices/** (server/routes/awardNotices.ts) : même jeton, même cabinet,
// même réservation au plan Enterprise que l'écran (le serveur répond 403 ENTERPRISE_ONLY, l'outil
// en relaie le message). Seul le LAURÉAT est nommé dans un avis : l'outil ne présente jamais un
// classement comme un taux de réussite. L'import d'un avis est idempotent (rejouer ne crée rien de
// plus) ; un avis public n'est jamais modifié par un import. `group_argument` fait rédiger un
// argumentaire par le modèle du cabinet : il consomme des crédits IA, donc confirmation en deux
// temps (needs_confirmation puis confirm: true), comme le bouton explicite de l'écran.
import { failure, text, type Json, type ToolRequest } from './toolRequest.js';

type Result = { response: Json; summary?: string };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DEPARTMENT = /^(\d{2,3}|2[AB])$/;
const NOTICE_STATUSES = ['nouveau', 'ignore'] as const;
const TOP = 10;

export const AWARD_NOTICE_TOOL = {
  name: 'manage_award_notices',
  description:
    "Veille concurrentielle par les AVIS DE RÉSULTATS et d'attribution (BOAMP) : qui remporte quels marchés, chez quels maîtres d'ouvrage. Réservé au plan Enterprise. " +
    "Seul le lauréat est nommé dans un avis : ce sont des marchés remportés, jamais un taux de réussite ; dis toujours sur combien d'avis (et de groupements lus) reposent les chiffres. " +
    "stats : indicateurs, classements (titulaires, maîtres d'ouvrage, départements, villes, bureaux d'études par spécialité), liens maître d'ouvrage vers titulaire (filtres du, au, department). " +
    "list : avis visibles (filtres du, au, department, limit). get : notice_id, avec lauréats, groupement et appels d'offres du cabinet rapprochés. " +
    "group_proposal : composition de groupement proposée à partir de l'historique, par spécialité (buyer = nom du maître d'ouvrage visé, department facultatifs) ; c'est une aide à la décision, pas une garantie. " +
    "group_argument : rédige par l'IA l'argumentaire de la composition proposée (buyer, department, tender_id facultatifs ; le serveur recalcule le classement). Il CONSOMME des crédits IA du cabinet : premier appel sans confirm (needs_confirmation), puis confirm: true seulement après l'accord explicite de l'utilisateur ; ne le lance jamais de ta propre initiative. Texte à faire relire, jamais présenté comme une garantie. " +
    "preview : lit un avis sans rien enregistrer, d'après text (texte de l'avis) OU url (lien BOAMP, lien TED ou numéro d'annonce comme 26-116815 ou 6631-2025 : le serveur lit alors l'avis à l'API officielle). import : text OU url, enregistre l'avis (rejouer est sans effet) ; un avis lu par url devient public, partagé entre cabinets, et son groupement n'est pas modifiable ; group_members facultatif corrige les rôles lus d'un texte. " +
    "history : reprend l'historique des avis de résultats de maîtrise d'œuvre du BOAMP (France) ou de TED (source: 'ted', pays étranger en ISO3 obligatoire, la France reste au BOAMP), UNE ANNÉE AU PLUS par appel (du, au en YYYY-MM-DD, department facultatif) et 100 avis par appel. dry_run: true compte les avis sans rien écrire. Sans dry_run, l'appel AJOUTE des avis publics partagés entre cabinets : premier appel sans confirm (needs_confirmation), puis confirm: true seulement après l'accord explicite de l'utilisateur ; reprends avec offset = suite tant que fini est faux. " +
    "add_competitors : notice_id + tender_id, ajoute les lauréats aux concurrents de l'appel d'offres. set_status : notice_id + status (nouveau ou ignore) pour écarter ou remettre un avis.",
  parametersJsonSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['stats', 'list', 'get', 'group_proposal', 'group_argument', 'history', 'preview', 'import', 'add_competitors', 'set_status'] },
      du: { type: 'string', description: 'stats, list : YYYY-MM-DD' },
      au: { type: 'string', description: 'stats, list : YYYY-MM-DD' },
      department: { type: 'string', description: 'Numéro de département (54, 67, 2A...)' },
      limit: { type: 'number', description: 'list : 1 à 1000' },
      buyer: { type: 'string', description: 'group_proposal : nom du maître d\'ouvrage visé' },
      notice_id: { type: 'string' },
      tender_id: { type: 'string', description: "add_competitors, group_argument : appel d'offres du cabinet (search_records sur tenders) ; pour group_argument son client sert de maître d'ouvrage visé par défaut" },
      confirm: { type: 'boolean', description: "group_argument (crédits IA) et history (ajout d'avis publics) : laisser vide au premier appel ; true seulement après l'accord explicite de l'utilisateur." },
      status: { type: 'string', enum: [...NOTICE_STATUSES] },
      text: { type: 'string', description: "preview, import : texte de l'avis (le PDF se lit par l'écran Importer un avis)" },
      url: { type: 'string', description: "preview, import : lien BOAMP ou TED de l'avis, ou numéro d'annonce (26-116815, 6631-2025), à la place de text" },
      source: { type: 'string', enum: ['boamp', 'ted'], description: "history : boamp (défaut, France) ou ted (pays étranger)" },
      country: { type: 'string', description: 'history avec source ted : code pays ISO3 (DEU, BEL, LUX...), jamais FRA' },
      offset: { type: 'number', description: 'history : reprise, valeur de suite rendue par l\'appel précédent' },
      dry_run: { type: 'boolean', description: "history : true pour compter les avis sans rien enregistrer" },
      group_members: {
        type: 'array',
        description: "import : groupement corrigé [{name, role (architecte, bet, structure, fluides, acoustique, economie, paysage, autre), isMandataire}]",
        items: { type: 'object', properties: { name: { type: 'string' }, role: { type: 'string' }, isMandataire: { type: 'boolean' } } },
      },
    },
    required: ['action'],
  },
};

const query = (args: Json, withDates: boolean): { qs: string; erreur?: Result } => {
  const qs = new URLSearchParams();
  if (withDates) {
    for (const [arg, param] of [['du', 'from'], ['au', 'to']] as const) {
      const v = text(args[arg]);
      if (!v) continue;
      if (!ISO_DATE.test(v)) return { qs: '', erreur: failure(`${arg} doit être au format YYYY-MM-DD.`) };
      qs.set(param, v);
    }
  }
  const dep = text(args.department);
  if (dep) {
    if (!DEPARTMENT.test(dep)) return { qs: '', erreur: failure('department : numéro de département attendu (54, 67, 2A...).') };
    qs.set('department', dep);
  }
  return { qs: qs.toString() };
};

const rows = (list: Json[] | undefined) => (list ?? []).slice(0, TOP).map(r => ({ nom: r.label, marches: r.count }));

export async function manageAwardNotices(request: ToolRequest, args: Json): Promise<Result> {
  const action = text(args.action);
  const echec = (json: Json, res: Response, defaut: string) => failure(json?.error || `${defaut} (HTTP ${res.status}).`);
  const id = text(args.notice_id);

  if (action === 'stats') {
    const { qs, erreur } = query(args, true);
    if (erreur) return erreur;
    const { res, json } = await request(`/api/award-notices/stats${qs ? `?${qs}` : ''}`);
    if (!res.ok) return echec(json, res, 'Lecture des statistiques impossible');
    return {
      response: {
        avis_analyses: json.totals?.notices, groupements_lus: json.totals?.withGroup, couverture_groupement_pct: json.coverage,
        offres_par_marche: json.totals?.averageOffers, part_pme: json.totals?.smeShare, poids_technique_moyen: json.totals?.averageTechnicalWeight,
        par_annee: rows(json.byYear), titulaires: rows(json.topWinners), maitres_ouvrage: rows(json.topBuyers),
        departements: rows(json.byDepartment), villes: rows(json.byCity),
        bureaux_etudes: Object.fromEntries(Object.entries(json.betByRole ?? {}).map(([role, list]) => [role, rows(list as Json[])]).filter(([, list]) => (list as Json[]).length)),
        liens: (json.links ?? []).slice(0, 20).map((l: Json) => ({ maitre_ouvrage: l.buyer, titulaire: l.winner, marches: l.count })),
        rappel: "Marchés remportés (seul le lauréat est nommé), pas des taux de réussite.",
      },
    };
  }

  if (action === 'list') {
    const { qs, erreur } = query(args, true);
    if (erreur) return erreur;
    const params = new URLSearchParams(qs);
    const limit = Number(args.limit);
    if (Number.isFinite(limit) && limit >= 1) params.set('limit', String(Math.min(Math.floor(limit), 1000)));
    const { res, json } = await request(`/api/award-notices?${params.toString()}`);
    if (!res.ok) return echec(json, res, 'Lecture des avis impossible');
    return { response: { avis: (Array.isArray(json) ? json : []).map((n: Json) => ({ id: n.id, titre: n.title, date: n.notice_date, maitre_ouvrage: n.buyer_name, departement: n.department, ville: n.place_city, public: !n.tenant_id })) } };
  }

  if (action === 'get') {
    if (!id) return failure('notice_id est requis.');
    const { res, json } = await request(`/api/award-notices/${encodeURIComponent(id)}`);
    if (!res.ok) return echec(json, res, 'Lecture de l\'avis impossible');
    return {
      response: {
        avis: { id: json.notice?.id, titre: json.notice?.title, date: json.notice?.notice_date, maitre_ouvrage: json.notice?.buyer_name, visibilite: json.visibility },
        laureats: (json.winners ?? []).map((w: Json) => w.name),
        groupement: (json.members ?? []).map((m: Json) => ({ nom: m.name, role: m.role, mandataire: !!m.is_mandataire })),
        statut: json.link?.status ?? null,
        appels_offres_rapproches: (json.suggestions ?? []).map((s: Json) => ({ tender_id: s.tender_id, titre: s.title, client: s.client, score: s.score })),
      },
    };
  }

  if (action === 'group_proposal') {
    const { qs, erreur } = query(args, false);
    if (erreur) return erreur;
    const params = new URLSearchParams(qs);
    if (text(args.buyer)) params.set('buyer', text(args.buyer).slice(0, 200));
    const { res, json } = await request(`/api/award-notices/group-proposal?${params.toString()}`);
    if (!res.ok) return echec(json, res, 'Proposition de groupement impossible');
    return {
      response: {
        fondee_sur: { groupements_lus: json.basis?.noticesWithGroup, avis: json.basis?.notices, avis_du_maitre_ouvrage: json.basis?.matchingBuyer, avis_du_departement: json.basis?.matchingDepartment },
        specialites: (json.roles ?? []).map((r: Json) => ({
          specialite: r.role, presence_pct: Math.round((r.presence ?? 0) * 100), a_prevoir: !!r.suggested,
          candidats: (r.candidates ?? []).map((c: Json) => ({ nom: c.name, marches: c.total, chez_ce_maitre_ouvrage: c.atBuyer, dans_le_departement: c.inDepartment, sur_24_mois: c.recent, contact: c.contact ?? null })),
        })),
        binomes: json.pairs ?? [],
        rappel: "Aide à la décision fondée sur des marchés remportés, pas sur des taux de réussite.",
      },
    };
  }

  if (action === 'group_argument') {
    const { erreur } = query(args, false);
    if (erreur) return erreur;
    const body: Json = {};
    if (text(args.buyer)) body.buyer = text(args.buyer).slice(0, 200);
    if (text(args.department)) body.department = text(args.department);
    if (text(args.tender_id)) body.tender_id = text(args.tender_id);
    if (args.confirm !== true) {
      return {
        response: {
          needs_confirmation: true,
          concerne: { action: 'group_argument', ...body },
          cout: "Consomme des crédits IA du cabinet (un appel au modèle).",
          instruction: "Présente cela à l'utilisateur. Ne rappelle l'outil avec confirm: true qu'après son accord explicite.",
        },
      };
    }
    const { res, json } = await request('/api/award-notices/group-proposal/argument', 'POST', body);
    if (!res.ok) return echec(json, res, "Rédaction de l'argumentaire impossible");
    return {
      response: {
        argumentaire: json.text,
        fondee_sur: { groupements_lus: json.basis?.noticesWithGroup, avis: json.basis?.notices, avis_du_maitre_ouvrage: json.basis?.matchingBuyer, avis_du_departement: json.basis?.matchingDepartment },
        rappel: "Texte rédigé par l'IA à relire et valider : fondé sur des marchés remportés, pas sur des taux de réussite.",
      },
      summary: 'Argumentaire de groupement rédigé',
    };
  }

  if (action === 'history') {
    const from = text(args.du);
    const to = text(args.au);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return failure('du et au sont requis (YYYY-MM-DD), une année au plus.');
    const dep = text(args.department);
    if (dep && !/^(\d{2,3}|2A|2B)$/i.test(dep)) return failure('department : numéro de département (54, 2A, 971...).');
    const body: Json = { from, to };
    if (text(args.source).toLowerCase() === 'ted') {
      const country = text(args.country).toUpperCase();
      if (!/^[A-Z]{3}$/.test(country) || country === 'FRA') return failure('country : code pays ISO3 étranger requis avec source ted (DEU, BEL...). La France se lit au BOAMP.');
      body.source = 'ted';
      body.country = country;
    }
    if (dep) body.department = dep;
    const dryRun = args.dry_run === true;
    if (dryRun) body.dry_run = true;
    const offset = Number(args.offset);
    if (Number.isFinite(offset) && offset > 0) body.offset = Math.floor(offset);
    if (!dryRun && args.confirm !== true) {
      return {
        response: {
          needs_confirmation: true,
          concerne: { action: 'history', ...body },
          effet: "Lit au BOAMP (ou à TED selon source) jusqu'à 100 avis de résultats de maîtrise d'œuvre et les AJOUTE aux avis publics, partagés entre les cabinets Enterprise. Rejouable sans doublon.",
          instruction: "Présente cela à l'utilisateur. Ne rappelle l'outil avec confirm: true qu'après son accord explicite.",
        },
      };
    }
    const { res, json } = await request('/api/award-notices/history', 'POST', body);
    if (!res.ok) return echec(json, res, "Reprise de l'historique impossible");
    return {
      response: {
        total_periode: json.total,
        nouveaux: json.created,
        deja_connus: json.existing,
        ignores: json.skipped ?? [],
        fini: !!json.done,
        suite: json.next_offset ?? null,
        rappel: dryRun ? "Comptage seulement, rien n'est enregistré." : json.done ? 'Période terminée. Seul le lauréat est nommé dans un avis : ce sont des marchés remportés.' : 'Rappelle history avec offset = suite (même période) pour lire la page suivante.',
      },
      summary: dryRun ? 'Avis comptés' : 'Historique repris',
    };
  }

  if (action === 'preview' || action === 'import') {
    const contenu = text(args.text);
    const lien = text(args.url);
    if (!lien && contenu.length < 50) return failure("text (texte de l'avis) ou url (lien BOAMP ou numéro d'annonce) est requis.");
    const body: Json = lien ? { url: lien } : { text: contenu };
    if (action === 'import' && !lien && Array.isArray(args.group_members)) body.group_members = args.group_members;
    const { res, json } = await request(`/api/award-notices/${action}`, 'POST', body);
    if (!res.ok) return echec(json, res, action === 'preview' ? 'Lecture de l\'avis impossible' : 'Import de l\'avis impossible');
    if (action === 'preview') {
      const n = json.notice ?? {};
      return { response: { titre: n.title, date: n.noticeDate, maitre_ouvrage: n.buyer?.name, laureats: (n.winners ?? []).map((w: Json) => w.name), offres: n.offersReceived, groupement: n.groupMembers ?? [], criteres: n.criteria ?? [], avertissements: n.warnings ?? [], deja_connu: json.existing ?? null } };
    }
    return { response: { success: true, cree: !!json.created, visibilite: json.visibility, avis_id: json.notice?.id, avertissements: json.warnings ?? [] }, summary: json.created ? 'Avis enregistré dans la veille' : 'Avis déjà connu, rien de créé' };
  }

  if (action === 'add_competitors') {
    const tender = text(args.tender_id);
    if (!id || !tender) return failure('notice_id et tender_id sont requis.');
    const { res, json } = await request(`/api/award-notices/${encodeURIComponent(id)}/competitors`, 'POST', { tender_id: tender });
    if (!res.ok) return echec(json, res, 'Ajout des concurrents impossible');
    return { response: { success: true, ...json }, summary: 'Lauréats ajoutés aux concurrents' };
  }

  if (action === 'set_status') {
    const status = text(args.status);
    if (!id) return failure('notice_id est requis.');
    if (!(NOTICE_STATUSES as readonly string[]).includes(status)) return failure('status : nouveau ou ignore.');
    const { res, json } = await request(`/api/award-notices/${encodeURIComponent(id)}/status`, 'PUT', { status });
    if (!res.ok) return echec(json, res, 'Changement de statut impossible');
    return { response: { success: true, status }, summary: status === 'ignore' ? 'Avis écarté' : 'Avis remis' };
  }

  return failure('action inconnue pour manage_award_notices.');
}
