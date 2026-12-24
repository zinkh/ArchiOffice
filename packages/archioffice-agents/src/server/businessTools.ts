// Outils d'agent pour les modules métier qui n'ont pas de route de collection à plat et que
// create_record / update_record n'atteignent donc pas :
//
//   manage_situations         situations de travaux et certificats de paiement (scope marches_entreprises)
//   manage_project_notices    notices d'études et réglementaires (scope projects)
//   manage_consultation       entreprises consultées du module ACT (scope projects)
//   manage_visas              suivi VISA : fiches par lot et entreprise, documents, indices, récapitulatif (scope projects)
//   manage_award_notices      veille concurrentielle : avis de résultats, statistiques, groupement proposé (scope tenders, plan Enterprise)
//   create_invoice_from_note  facture brouillon d'une note d'honoraires (scope invoices)
//   manage_accord_cadre       accords-cadres, marchés subséquents et remises en concurrence (scope marches_entreprises)
//   manage_calendar           agenda : réunions, jalons, tâches et événements Google (scope meetings)
//   manage_stagiaires         suivi des stagiaires : fiches, tuteur, période, gratification (scope stagiaires)
//
// Même contrat que projectWorkTools.ts : API REST avec le jeton de la personne, rejouer est
// sans risque, rien ne se supprime ni ne s'écrase sans needs_confirmation puis confirm: true.
//
// Ce que ces outils ne font volontairement PAS : calculer ni émettre un certificat de paiement
// (retenue de garantie, révision, TVA, PDF : l'écran « Établir le certificat » en reste le seul
// juge), attribuer un lot, ni changer une situation en saisie détaillée (lignes du DPGF).
import { noterOffres, bareme as baremeCritere, type CritereNote } from './consultationNotation.js';
import type { FunctionDeclarationLike } from './toolTypes.js';
import type { InternalAuth } from './internalApi.js';
import { buildRecordUrl } from './recordLinks.js';
import { createContactResolver, failure, makeRequest, norm, plural, text, type Json, type ToolRequest } from './toolRequest.js';
import { manageOffresPostes, montantsAvecRemise } from './consultationPostes.js';
import { DEFAULT_LOCAL_RADIUS_KM, adresseDuProjet, analyseGeographique, cleEntreprise, detailContact, type Geocoder } from './consultationGeo.js';
import { VISA_SUIVI_TOOL, manageVisas } from './visaSuiviTool.js';
import { AWARD_NOTICE_TOOL, manageAwardNotices } from './awardNoticeTool.js';
import { STAGIAIRES_TOOL, manageStagiaires } from './stagiairesTool.js';

type Result = { response: Json; summary?: string };

const MAX_ITEMS = 50;
const asItems = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object').slice(0, MAX_ITEMS) : []);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);
const money = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
};
const confirmation = (aTraiter: unknown, extra: Json = {}): Result => ({
  response: { needs_confirmation: true, concerne: aTraiter, ...extra, instruction: "Présente cela à l'utilisateur. Ne rappelle l'outil avec confirm: true qu'après son accord explicite." },
});
const confirmProp = { type: 'boolean', description: "Laisser vide au premier appel ; true seulement après l'accord explicite de l'utilisateur." };

export const BUSINESS_TOOL_SCOPES: Record<string, string> = {
  manage_situations: 'marches_entreprises',
  manage_accord_cadre: 'marches_entreprises',
  manage_project_notices: 'projects',
  manage_consultation: 'projects',
  manage_visas: 'projects',
  manage_award_notices: 'tenders',
  create_invoice_from_note: 'invoices',
  manage_calendar: 'meetings',
  manage_stagiaires: 'stagiaires',
};
export const BUSINESS_TOOL_NAMES = Object.keys(BUSINESS_TOOL_SCOPES);

export function buildBusinessTools(actionScopes: string[]): FunctionDeclarationLike[] {
  return BUSINESS_TOOLS.filter(t => actionScopes.includes(BUSINESS_TOOL_SCOPES[t.name]));
}

const projectId = { type: 'string', description: "Identifiant de l'opération (search_records sur projects)" };

const BUSINESS_TOOLS: FunctionDeclarationLike[] = [
  VISA_SUIVI_TOOL as FunctionDeclarationLike,
  AWARD_NOTICE_TOOL as FunctionDeclarationLike,
  STAGIAIRES_TOOL as FunctionDeclarationLike,
  {
    name: 'manage_situations',
    description:
      "Lit et tient à jour les SITUATIONS DE TRAVAUX des entreprises d'une opération (onglet RDT) : une situation porte le CUMUL HT des travaux depuis le début du marché, présenté par l'entreprise puis admis par l'architecte. " +
      "list : marchés, situations, cumul admis et montant de la période (cumul admis moins celui de la situation précédente du même marché). " +
      "add : marche (marche_id, ou nom de l'entreprise) + montant_presente_ht (cumul), puis montant_admis_ht si l'architecte le corrige (vide = le présenté est admis), reference_entreprise, date_reception_situation. " +
      "update : id (ou marche + numero) et les champs à changer, tant que la situation est à l'état Brouillon. " +
      "certify : établit le certificat (état Validée + date) ; reopen : le rouvre ; mark_paid : Payée. remove : confirmation en deux temps, Brouillon seulement. " +
      "Les retenues, la révision, la TVA, le net à payer et le PDF du certificat sont calculés par l'écran « Établir le certificat » : ne les calcule pas et ne les annonce pas comme définitifs.",
    parametersJsonSchema: {
      type: 'object',
      properties: {
        project_id: projectId,
        action: { type: 'string', enum: ['list', 'add', 'update', 'certify', 'reopen', 'mark_paid', 'remove'] },
        marche: { type: 'string', description: "marche_id ou nom de l'entreprise du marché (add, ou update/certify avec numero)" },
        id: { type: 'string', description: 'Identifiant de la situation' },
        numero: { type: 'number', description: "Numéro de la situation dans le marché, à la place de id" },
        montant_presente_ht: { type: 'number', description: 'Cumul HT présenté par l\'entreprise' },
        montant_admis_ht: { type: 'number', description: 'Cumul HT admis par la maîtrise d\'œuvre' },
        reference_entreprise: { type: 'string' },
        date_reception_situation: { type: 'string', description: 'YYYY-MM-DD' },
        date_certificat: { type: 'string', description: 'certify : YYYY-MM-DD (défaut : aujourd\'hui)' },
        notes_moe: { type: 'string' },
        confirm: confirmProp,
      },
      required: ['project_id', 'action'],
    },
  },
  {
    name: 'manage_accord_cadre',
    description:
      "Suit les ACCORDS-CADRES (marchés à bons de commande, marchés publics) d'une opération et leurs MARCHÉS SUBSÉQUENTS. Un accord-cadre peut avoir plusieurs titulaires qui partagent un même plafond. " +
      "list : accords-cadres par titulaire, plafond, consommé, reste et subséquents. " +
      "emit : émet un marché subséquent sous le titulaire `marche` (marche_id ou nom) avec lignes = [{article_id, designation, unite, quantite, prix_unitaire}] aux prix de SON bordereau (un prix inférieur est admis, jamais supérieur) ; confirmation en deux temps avec le montant et le reste disponible. Le plafond est contrôlé en base : un dépassement est refusé. " +
      "consult_list / consult_create (objet, lignes = [{article_id, designation, unite, quantite}], date_limite) / consult_offers (consultation_id, offres = [{marche, prix: {article_id: prix_unitaire}, delai_jours, declinee}]) / consult_award (consultation_id, marche retenu, motif_choix obligatoire si ce n'est pas le moins-disant ; confirmation en deux temps) / consult_abandon : remise en concurrence entre titulaires, l'attribution émet le subséquent aux prix de l'offre retenue. " +
      "Ne crée pas l'accord-cadre ni ses conditions (maximum, minimum, fin) : cela se règle à l'écran, de même que la signature.",
    parametersJsonSchema: {
      type: 'object',
      properties: {
        project_id: projectId,
        action: { type: 'string', enum: ['list', 'emit', 'consult_list', 'consult_create', 'consult_offers', 'consult_award', 'consult_abandon'] },
        marche: { type: 'string', description: "Titulaire : marche_id ou nom de l'entreprise" },
        objet: { type: 'string' },
        date_limite: { type: 'string', description: 'YYYY-MM-DD' },
        date_notification: { type: 'string', description: 'emit / consult_award : YYYY-MM-DD (défaut : aujourd\'hui)' },
        lignes: {
          type: 'array',
          items: { type: 'object', properties: { article_id: { type: 'string' }, ref: { type: 'string' }, designation: { type: 'string' }, unite: { type: 'string' }, quantite: { type: 'number' }, prix_unitaire: { type: 'number' } } },
        },
        consultation_id: { type: 'string' },
        offres: {
          type: 'array',
          items: { type: 'object', properties: { marche: { type: 'string' }, prix: { type: 'object' }, delai_jours: { type: 'number' }, remarques: { type: 'string' }, declinee: { type: 'boolean' } } },
        },
        motif_choix: { type: 'string' },
        confirm: confirmProp,
      },
      required: ['project_id', 'action'],
    },
  },
  {
    name: 'manage_project_notices',
    description:
      "Lit, écrit ou fait rédiger les NOTICES d'une opération (onglet Études > NOTICES) : notice architecturale par phase (ESQ, APS, APD, PC, PRO, DCE), notice d'accessibilité et notice de sécurité incendie. " +
      "list : notices existantes et leur état ; read : le texte d'une notice ; write : enregistre le texte donné ; generate : rédaction assistée (plan Enterprise, consomme des crédits IA, à ne lancer que sur demande). " +
      "write et generate remplacent un texte déjà rédigé : confirmation en deux temps. Les notices réglementaires sont des BROUILLONS à vérifier par l'architecte : ne les présente jamais comme conformes.",
    parametersJsonSchema: {
      type: 'object',
      properties: {
        project_id: projectId,
        action: { type: 'string', enum: ['list', 'read', 'write', 'generate'] },
        kind: { type: 'string', enum: ['architectural', 'accessibility', 'security'] },
        phase: { type: 'string', enum: ['ESQ', 'APS', 'APD', 'PC', 'PRO', 'DCE', 'ACT', 'VISA', 'DET', 'AOR'] },
        content: { type: 'string', description: 'write : texte complet de la notice' },
        instructions: { type: 'string', description: 'Consigne pour la rédaction assistée (jamais imprimée)' },
        confirm: confirmProp,
      },
      required: ['project_id', 'action'],
    },
  },
  {
    name: 'manage_consultation',
    description:
      "Suit les ENTREPRISES CONSULTÉES du module ACT d'une opération (tableau « Entreprises consultées ») : qui a reçu le DCE, qui est à relancer, qui a remis une offre. " +
      "list : entreprises, statut déduit et couverture par lot (moins de 3 entreprises par lot = consultation à étoffer) ; rend etat_lecture (ok, consultation_vide, consultation_absente) et nombre_entreprises, une erreur de lecture porte un code (ACCESS_DENIED, PROJECT_NOT_FOUND, CONSULTATION_READ_FAILED) et n'est jamais une liste vide. " +
      "Pour les COORDONNÉES et la LOCALISATION des entreprises (« combien sont de la région de… », « entreprises locales »), appelle list avec include_contact_details et include_geographic_analysis : les adresses viennent des fiches contacts et le calcul est fait par l'outil (distance à vol d'oiseau, rayon local_radius_km). Ne cherche JAMAIS ces coordonnées sur Internet et ne classe pas une entreprise sans adresse : elle est « non géolocalisée ». " +
      "add : entreprises = [{contact_id|nom, lots?: [numéros de lot], email?, envoyer_dce?}] ; une entreprise déjà consultée reçoit seulement les lots en plus. " +
      "update : [{entreprise (nom, contact_id ou id), lots?, dce_transmis_le?, relance_le?, offre_recue_le?, ne_repond_pas?, offre_hors_archioffice? (offre remise en dehors d'ArchiOffice), envoyer_dce?}] ; dates en YYYY-MM-DD. " +
      "remove : [{entreprise}] avec confirmation en deux temps. Ne prétends jamais avoir ENVOYÉ le DCE : poser dce_transmis_le enregistre une date, l'envoi se fait depuis l'écran. " +
      "OFFRES REÇUES (phase « Collecte des offres », un prix par lot et par entreprise, jamais dans le DPGF qui reste l'estimation) : " +
      "list_offres (filtres facultatifs lot, entreprise) ; set_offre : offres = [{lot, entreprise (nom) ou contact_id, montant_base_ht (euros HT, total du lot), conforme?, motif_non_conformite?, note_technique? (0 à 100)}] ; saisir une offre AJOUTE d'office l'entreprise aux entreprises consultées (sans DCE à envoyer) et le lot à ses lots, inutile d'appeler add avant ; la date de réception offre_recue_le est posée à aujourd'hui si elle est vide (ou à la date donnée), jamais écrasée d'office ; " +
      "un devis qui ne couvre qu'une partie du lot se marque partielle: true avec perimetre (« Chape uniquement ») : il reste visible mais n'est jamais classé, noté ni pris pour moins-disant ; " +
      "un lot saisi poste par poste n'est écrasé qu'avec confirmation ; " +
      "ANALYSE DES OFFRES (rapport détaillé) : set_offre accepte aussi notes_criteres = {critère (identifiant ou nom): points de 0 au barème du critère, 5 par défaut ; la valeur technique reste note_technique sur 100, le prix est calculé} et les commentaires analyse_financiere, analyse_technique, conclusion, pistes_economie ; list_offres rend les notes calculées (prix, critères, total, rang) comme à l'écran ; " +
      "set_analyse_lot : analyses = [{lot, negociations?, proposition_moe? (attribution|negociation|relance|infructueux|autre), proposition_moe_texte?, proposition_commission?}] ; " +
      "RC : get_echeance_rc lit la date et l’heure de remise ; set_echeance_rc modifie rc_date_limite (YYYY-MM-DD) et/ou rc_heure_limite (HH:MM), conserve le reste. Régénérer le PDF depuis l’écran ; aucun envoi. " +
      "VISITES ACT : list_visites ; add_visite (date_heure locale YYYY-MM-DDTHH:MM) ; update_visite (visite_id, date_heure) ; remove_visite (visite_id, confirmation, sans entreprise inscrite) ; set_visite_entreprises (visite_id, entreprises [{entreprise ou contact_id, visite_presence?}] ; retirer_visite: true pour désinscrire). Aucune convocation envoyée. " +
      "set_objet : objet = objet du marché en toutes lettres (repris dans le RC et le rapport détaillé), objet vide = revenir au texte par défaut ; list rend l'objet et la grille de critères ; " +
      "remove_offre : [{lot, entreprise}] avec confirmation en deux temps. " +
      "set_postes : saisie du DÉTAIL d'un devis dans le DPGF de référence, offres = [{lot, entreprise, postes: [{numero, prix_unitaire | pour_memoire: true, quantite?: quantité proposée par l'entreprise si elle diffère du DPGF}], postes_ajoutes?: [{numero?, designation, unite?, quantite?, prix_unitaire}]}] : " +
      "le total du lot est CALCULÉ d'après les prix (jamais saisi) et le lot passe en mode postes ; remplacer un total déjà saisi demande confirmation ; " +
      "une ligne de devis qui regroupe plusieurs postes ou n'en a aucun se saisit en postes_ajoutes (jamais répartie entre postes) ; un numéro inconnu refuse le lot entier ; le DPGF (estimation) n'est jamais modifié ; rejouer est sans risque. " +
      "Attention : l'écran ACT enregistre seul la consultation qu'il affiche ; modifie-la de préférence quand personne ne l'a ouverte.",
    parametersJsonSchema: {
      type: 'object',
      properties: {
        project_id: projectId,
        action: { type: 'string', enum: ['list', 'add', 'update', 'remove', 'list_offres', 'set_offre', 'set_postes', 'remove_offre', 'set_analyse_lot', 'set_objet', 'get_echeance_rc', 'set_echeance_rc', 'list_visites', 'add_visite', 'update_visite', 'remove_visite', 'set_visite_entreprises'] },
        objet: { type: 'string', description: 'set_objet : objet du marché (vide pour effacer)' },
        rc_date_limite: { type: 'string', description: 'Date limite YYYY-MM-DD' },
        rc_heure_limite: { type: 'string', description: 'Heure limite HH:MM' },
        visite_id: { type: 'string', description: 'Identifiant du créneau ACT' },
        date_heure: { type: 'string', description: 'Date et heure locale YYYY-MM-DDTHH:MM, sans fuseau' },
        include_contact_details: { type: 'boolean', description: "list : ajoute par entreprise la fiche contact (raison sociale, SIRET, adresse, code postal, commune, département, région, e-mail, téléphone)" },
        include_geographic_analysis: { type: 'boolean', description: "list : analyse géographique (entreprises locales, extérieures, non géolocalisées, distance à vol d'oiseau du chantier, ventilation par lot)" },
        local_radius_km: { type: 'number', description: `list : rayon « local » en km autour du chantier (défaut ${DEFAULT_LOCAL_RADIUS_KM})` },
        analyses: {
          type: 'array', description: 'set_analyse_lot : analyse par lot pour le rapport détaillé',
          items: { type: 'object', properties: { lot: { type: 'string' }, negociations: { type: 'string' }, proposition_moe: { type: 'string', enum: ['attribution', 'negociation', 'relance', 'infructueux', 'autre'] }, proposition_moe_texte: { type: 'string' }, proposition_commission: { type: 'string' } } },
        },
        lot: { type: 'string', description: 'list_offres : numéro de lot à filtrer' },
        entreprise: { type: 'string', description: 'list_offres : entreprise à filtrer (nom, contact_id ou id)' },
        offres: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              lot: { type: 'string', description: 'Numéro du lot (« 02 ») ou identifiant' }, entreprise: { type: 'string', description: 'Nom, contact_id ou id de l\'entreprise consultée' },
              contact_id: { type: 'string', description: 'Fiche contact de l\'entreprise, si le nom est ambigu' },
              postes: {
                type: 'array', description: "set_postes : un P.U. HT par poste du DPGF de ce lot",
                items: {
                  type: 'object',
                  properties: {
                    numero: { type: 'string', description: 'Numéro du poste dans le lot (« 3.1 », ou « 02.3.1 »)' }, id: { type: 'string', description: 'Identifiant du poste (read_dpgf), si le numéro est ambigu' },
                    prix_unitaire: { type: 'number', description: 'P.U. HT en euros ; absent si pour_memoire' },
                    quantite: { type: 'number', description: "Quantité proposée par l'entreprise, seulement si elle diffère de celle du DPGF (gardée dans son offre, le DPGF n'est jamais modifié)" },
                    pour_memoire: { type: 'boolean', description: 'Poste non chiffré par l\'entreprise (pour mémoire, en consultation) : jamais un prix de 0' },
                  },
                },
              },
              postes_ajoutes: {
                type: 'array', description: "set_postes : lignes du devis sans poste correspondant dans le DPGF (ou regroupant plusieurs postes) : elles restent attachées à l'offre",
                items: {
                  type: 'object',
                  properties: { numero: { type: 'string' }, designation: { type: 'string' }, unite: { type: 'string' }, quantite: { type: 'number' }, prix_unitaire: { type: 'number' }, pour_memoire: { type: 'boolean' } },
                },
              },
              offre_recue_le: { type: 'string', description: 'Date de réception YYYY-MM-DD ; par défaut aujourd\'hui si l\'entreprise n\'en a pas' },
              partielle: { type: 'boolean', description: "Devis partiel : ne chiffre qu'une partie du lot (spécialiste en chape...). Jamais classé ni pris pour moins-disant." },
              perimetre: { type: 'string', description: "Ce que couvre une offre partielle (« Chape liquide uniquement »)" },
              montant_base_ht: { type: 'number' }, conforme: { type: 'boolean' }, motif_non_conformite: { type: 'string' }, note_technique: { type: 'number' },
              notes_criteres: { type: 'object', description: 'Points par critère hors prix et valeur technique : {identifiant ou nom du critère: points de 0 au barème}', additionalProperties: { type: 'number' } },
              analyse_financiere: { type: 'string' }, analyse_technique: { type: 'string' }, conclusion: { type: 'string' }, pistes_economie: { type: 'string' },
            },
          },
        },
        entreprises: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              contact_id: { type: 'string' }, nom: { type: 'string' }, entreprise: { type: 'string' }, email: { type: 'string' },
              lots: { type: 'array', items: { type: 'string' } }, envoyer_dce: { type: 'boolean' }, ne_repond_pas: { type: 'boolean' }, offre_hors_archioffice: { type: 'boolean' },
              dce_transmis_le: { type: 'string' }, relance_le: { type: 'string' }, offre_recue_le: { type: 'string' },
              visite_presence: { type: 'string', enum: ['prevue', 'confirmee', 'presente', 'absente'] },
              retirer_visite: { type: 'boolean', description: 'Désinscrire du créneau sans retirer de la consultation' },
            },
          },
        },
        confirm: confirmProp,
      },
      required: ['project_id', 'action'],
    },
  },
  {
    name: 'create_invoice_from_note',
    description:
      "Génère la facture BROUILLON d'une note d'honoraires (la part de l'agence, avec les montants HT, TVA et TTC de la note). N'existe que si la note n'est pas déjà facturée : sinon la facture existante est rendue. " +
      "Premier appel sans confirm : présente les montants à l'utilisateur ; confirm: true seulement après son accord. Le numéro de facture est attribué par le système ou par le connecteur comptable : ne l'invente jamais. Réservé aux rôles autorisés à facturer.",
    parametersJsonSchema: {
      type: 'object',
      properties: {
        note_id: { type: 'string', description: "Identifiant de la note d'honoraires (search_records sur notes_honoraires)" },
        confirm: confirmProp,
      },
      required: ['note_id'],
    },
  },
  {
    name: 'manage_calendar',
    description:
      "Agenda de la personne : lit les réunions, jalons, tâches (échéances) et événements Google Calendar d'une période, et crée, déplace ou supprime des événements Google dans son calendrier par défaut. " +
      "agenda : start et end (YYYY-MM-DD, au plus 92 jours). create_event : title, date, et facultativement start_time/end_time (HH:MM, une heure par défaut), end_date, description, location ; sans heure, jour entier. " +
      "update_event / delete_event : id tel que rendu par agenda (événements « google-… » seulement ; une réunion ou une tâche se modifie avec update_record). delete_event : confirmation en deux temps. " +
      "Pour une RÉUNION de l'application utilise plutôt create_record sur meetings. Ne crée pas d'événement sans demande explicite.",
    parametersJsonSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['agenda', 'create_event', 'update_event', 'delete_event'] },
        start: { type: 'string', description: 'agenda : début de période YYYY-MM-DD' },
        end: { type: 'string', description: 'agenda : fin de période YYYY-MM-DD' },
        id: { type: 'string', description: 'update_event / delete_event : identifiant de l\'événement' },
        title: { type: 'string' }, date: { type: 'string' }, end_date: { type: 'string' },
        start_time: { type: 'string' }, end_time: { type: 'string' },
        description: { type: 'string' }, location: { type: 'string' },
        confirm: confirmProp,
      },
      required: ['action'],
    },
  },
];

// ── Situations de travaux ────────────────────────────────────────────────────

const admis = (s: Json): number => { const v = money(s.montant_admis_ht); const p = money(s.montant_presente_ht); return Number.isFinite(v as number) && v !== null ? (v as number) : Number.isFinite(p as number) && p !== null ? (p as number) : 0; };
const ETAT_LABELS: Record<string, string> = { Brouillon: 'À vérifier', 'Validée': 'Certificat établi', 'Payée': 'Payée' };

async function manageSituations(request: ToolRequest, pid: string, args: Json): Promise<Result> {
  const action = text(args.action);
  const [{ res: mr, json: marches }, { res: sr, json: situations }] = await Promise.all([
    request(`/api/marches-entreprises/${encodeURIComponent(pid)}`),
    request(`/api/situations/${encodeURIComponent(pid)}`),
  ]);
  if (!mr.ok || !Array.isArray(marches) || !sr.ok || !Array.isArray(situations)) return failure('Lecture des marchés et situations impossible : opération introuvable ?');
  const recordUrl = buildRecordUrl('marches_entreprises', { id: pid, project_id: pid });

  const byMarche = (m: Json) => situations.filter(s => s.marche_id === m.id).sort((a, b) => (a.numero_situation ?? 0) - (b.numero_situation ?? 0));
  const view = (m: Json) => {
    let previous = 0;
    return {
      marche_id: m.id, type_marche: m.type_marche ?? 'marche', numero_subsequent: m.numero_subsequent ?? undefined, entreprise: m.entreprise_nom, lot: [m.lot_numero, m.lot_titre].filter(Boolean).join(' '), montant_marche_ht: m.montant_ht ?? null,
      situations: byMarche(m).map(s => {
        const cumul = admis(s); const periode = cumul - previous; previous = cumul;
        return { id: s.id, numero: s.numero_situation, etat: ETAT_LABELS[s.etat] || s.etat, mode: s.mode_saisie || 'simple', cumul_presente_ht: s.montant_presente_ht ?? null, cumul_admis_ht: cumul, periode_ht: periode, reference: s.reference_entreprise || null, date_certificat: s.date_certificat || null };
      }),
    };
  };
  if (action === 'list') return { response: { project_id: pid, marches: marches.map(view), sans_marche: situations.filter(s => !s.marche_id).length, record_url: recordUrl } };

  const findMarche = (v: unknown): { m?: Json; erreur?: string } => {
    const w = norm(v);
    if (!w) return { erreur: 'marche est requis (marche_id ou nom de l\'entreprise).' };
    const m = marches.filter(x => String(x.id) === text(v) || norm(x.entreprise_nom) === w);
    if (m.length === 1) return { m: m[0] };
    return { erreur: m.length ? `plusieurs marchés pour « ${v} » : précise marche_id` : `marché « ${v} » introuvable : crée-le d'abord (marches_entreprises)`, };
  };
  const findSituation = (): { s?: Json; erreur?: string } => {
    if (text(args.id)) { const s = situations.find(x => String(x.id) === text(args.id)); return s ? { s } : { erreur: 'situation introuvable dans cette opération.' }; }
    if (args.numero !== undefined) {
      const { m, erreur } = findMarche(args.marche);
      if (!m) return { erreur: erreur || 'marche requis avec numero.' };
      const s = situations.find(x => x.marche_id === m.id && Number(x.numero_situation) === Number(args.numero));
      return s ? { s } : { erreur: `situation n° ${args.numero} introuvable pour ${m.entreprise_nom}.` };
    }
    return { erreur: 'id (ou marche + numero) est requis.' };
  };

  const fields = (): { patch?: Json; erreur?: string } => {
    const patch: Json = {};
    for (const k of ['montant_presente_ht', 'montant_admis_ht'] as const) {
      if (args[k] === undefined) continue;
      const n = money(args[k]);
      if (n === null) { patch[k] = null; continue; }
      if (Number.isNaN(n) || (n as number) < 0) return { erreur: `${k} invalide.` };
      patch[k] = n;
    }
    if (args.reference_entreprise !== undefined) patch.reference_entreprise = text(args.reference_entreprise) || null;
    if (args.notes_moe !== undefined) patch.notes_moe = text(args.notes_moe) || null;
    if (args.date_reception_situation !== undefined) {
      if (text(args.date_reception_situation) && !ISO_DATE.test(text(args.date_reception_situation))) return { erreur: 'date_reception_situation : YYYY-MM-DD.' };
      patch.date_reception_situation = text(args.date_reception_situation) || null;
    }
    return { patch };
  };
  const put = async (id: string, patch: Json) => request(`/api/situations/${encodeURIComponent(id)}`, 'PUT', patch);
  const fresh = async () => { const { json } = await request(`/api/situations/${encodeURIComponent(pid)}`); return Array.isArray(json) ? json : situations; };
  const ok = async (extra: Json, summary: string): Promise<Result> => {
    situations.splice(0, situations.length, ...(await fresh()));
    return { response: { success: true, ...extra, marches: marches.map(view), record_url: recordUrl }, summary };
  };

  if (action === 'add') {
    const { m, erreur } = findMarche(args.marche);
    if (!m) return failure(erreur!);
    const { patch, erreur: e2 } = fields();
    if (!patch) return failure(e2!);
    if (patch.montant_presente_ht === undefined || patch.montant_presente_ht === null) return failure('montant_presente_ht (cumul HT) est requis.');
    const previous = byMarche(m).at(-1);
    if (previous && Number(patch.montant_presente_ht) < admis(previous)) {
      return { response: { error: `Le cumul présenté (${patch.montant_presente_ht} €) est inférieur au cumul admis de la situation n° ${previous.numero_situation} (${admis(previous)} €) : une situation porte le cumul depuis le début du marché. Vérifie le montant avec l'utilisateur.` } };
    }
    const { res, json } = await request('/api/situations', 'POST', { project_id: pid, marche_id: m.id, ...patch });
    if (!res.ok) return failure(json?.error || `Création impossible (HTTP ${res.status}).`);
    return ok({ ajoutee: { id: json?.id, numero: json?.numero_situation, entreprise: m.entreprise_nom } }, `Situation n° ${json?.numero_situation} créée pour ${m.entreprise_nom}`);
  }

  if (action === 'update' || action === 'certify' || action === 'reopen' || action === 'mark_paid' || action === 'remove') {
    const { s, erreur } = findSituation();
    if (!s) return failure(erreur!);
    const label = `situation n° ${s.numero_situation}`;
    if (action === 'remove') {
      if (s.etat !== 'Brouillon') return failure(`La ${label} a un certificat établi : rouvre-la d'abord (reopen).`);
      if (args.confirm !== true) return confirmation({ id: s.id, numero: s.numero_situation, cumul_presente_ht: s.montant_presente_ht });
      const { res, json } = await request(`/api/situations/${encodeURIComponent(String(s.id))}`, 'DELETE');
      if (!res.ok) return failure(json?.error || `Suppression impossible (HTTP ${res.status}).`);
      return ok({ supprimee: { id: s.id, numero: s.numero_situation } }, `Situation n° ${s.numero_situation} supprimée`);
    }
    if (action === 'update') {
      if (s.etat !== 'Brouillon') return failure(`La ${label} a un certificat établi : ses montants sont verrouillés, rouvre-la d'abord (reopen).`);
      if (s.mode_saisie === 'detaille') return failure(`La ${label} est saisie ligne par ligne (DPGF) : modifie-la depuis l'écran.`);
      const { patch, erreur: e2 } = fields();
      if (!patch) return failure(e2!);
      if (!Object.keys(patch).length) return failure('Rien à modifier.');
      const { res, json } = await put(String(s.id), patch);
      if (!res.ok) return failure(json?.error || `Modification impossible (HTTP ${res.status}).`);
      return ok({ modifiee: { id: s.id, numero: s.numero_situation, ...patch } }, `Situation n° ${s.numero_situation} modifiée`);
    }
    if (action === 'certify') {
      if (s.etat !== 'Brouillon') return { response: { success: true, already_done: true, etat: ETAT_LABELS[s.etat] || s.etat } };
      const date = text(args.date_certificat) || today();
      if (!ISO_DATE.test(date)) return failure('date_certificat : YYYY-MM-DD.');
      const { res, json } = await put(String(s.id), { etat: 'Validée', date_certificat: date });
      if (!res.ok) return failure(json?.error || `Impossible d'établir le certificat (HTTP ${res.status}).`);
      return ok({ certificat: { id: s.id, numero: s.numero_situation, date }, rappel: "Le calcul du net à payer et le PDF se font depuis l'écran « Établir le certificat »." }, `Certificat établi pour la situation n° ${s.numero_situation}`);
    }
    if (action === 'reopen') {
      if (s.etat === 'Brouillon') return { response: { success: true, already_done: true } };
      if (args.confirm !== true) return confirmation({ id: s.id, numero: s.numero_situation, etat: ETAT_LABELS[s.etat] || s.etat }, { avertissement: 'Rouvrir une situation déverrouille ses montants et retire la date du certificat.' });
      const { res, json } = await put(String(s.id), { etat: 'Brouillon', date_certificat: null });
      if (!res.ok) return failure(json?.error || `Réouverture impossible (HTTP ${res.status}).`);
      return ok({ rouverte: { id: s.id, numero: s.numero_situation } }, `Situation n° ${s.numero_situation} rouverte`);
    }
    if (s.etat !== 'Validée') return failure(s.etat === 'Payée' ? `La ${label} est déjà payée.` : `La ${label} n'a pas de certificat établi : utilise certify d'abord.`);
    const { res, json } = await put(String(s.id), { etat: 'Payée' });
    if (!res.ok) return failure(json?.error || `Mise à jour impossible (HTTP ${res.status}).`);
    return ok({ payee: { id: s.id, numero: s.numero_situation } }, `Situation n° ${s.numero_situation} marquée payée`);
  }
  return failure('action doit valoir list, add, update, certify, reopen, mark_paid ou remove.');
}

// ── Notices ──────────────────────────────────────────────────────────────────

const NOTICE_KINDS = ['architectural', 'accessibility', 'security'];
const NOTICE_PHASES = ['ESQ', 'APS', 'APD', 'PC', 'PRO', 'DCE', 'ACT', 'VISA', 'DET', 'AOR'];

async function manageNotices(request: ToolRequest, pid: string, args: Json): Promise<Result> {
  const action = text(args.action);
  const base = `/api/projects/${encodeURIComponent(pid)}/notices`;
  const { res, json: notices } = await request(base);
  if (!res.ok || !Array.isArray(notices)) return failure(notices?.error || 'Lecture des notices impossible : opération introuvable ?');
  const recordUrl = buildRecordUrl('projects', { id: pid });
  const brief = (n: Json) => ({ type: n.kind, phase: n.phase, etat: n.status === 'redige' ? 'rédigée' : 'à rédiger', caracteres: String(n.content || '').length, modifiee_le: n.updated_at || null });
  if (action === 'list') return { response: { project_id: pid, notices: notices.map(brief), record_url: recordUrl } };

  const kind = text(args.kind); const phase = text(args.phase);
  if (!NOTICE_KINDS.includes(kind)) return failure(`kind doit valoir ${NOTICE_KINDS.join(', ')}.`);
  if (!NOTICE_PHASES.includes(phase)) return failure(`phase doit valoir ${NOTICE_PHASES.join(', ')}.`);
  const existing = notices.find(n => n.kind === kind && n.phase === phase);
  const path = `${base}/${kind}/${phase}`;
  if (action === 'read') {
    return { response: existing ? { ...brief(existing), contenu: existing.content || '', consignes: existing.instructions || '', note: kind === 'architectural' ? undefined : 'Brouillon réglementaire à vérifier par l\'architecte.', record_url: recordUrl } : { type: kind, phase, etat: 'à rédiger', contenu: '', record_url: recordUrl } };
  }
  const hasText = !!text(existing?.content);
  if (action === 'write') {
    const content = String(args.content ?? '');
    if (!content.trim()) return failure('content est requis.');
    if (existing && existing.content === content) return { response: { success: true, already_done: true, notice: brief(existing) } };
    if (hasText && args.confirm !== true) return confirmation({ ...brief(existing!) }, { avertissement: 'Le texte déjà rédigé sera remplacé.' });
    const { res: pr, json } = await request(path, 'PUT', { content, ...(args.instructions !== undefined ? { instructions: String(args.instructions) } : { instructions: existing?.instructions ?? '' }) });
    if (!pr.ok) return failure(json?.error || `Enregistrement impossible (HTTP ${pr.status}).`);
    return { response: { success: true, notice: brief(json), record_url: recordUrl }, summary: `Notice ${kind} ${phase} enregistrée` };
  }
  if (action === 'generate') {
    if (hasText && args.confirm !== true) return confirmation({ ...brief(existing!) }, { avertissement: 'La rédaction assistée remplace le texte existant et consomme des crédits IA.' });
    const { res: gr, json } = await request(`${path}/generate-ai`, 'POST', args.instructions !== undefined ? { instructions: String(args.instructions) } : {});
    if (!gr.ok) return failure(json?.error || `Rédaction impossible (HTTP ${gr.status}).`);
    return { response: { success: true, notice: brief(json), apercu: String(json?.content || '').slice(0, 1500), note: 'Brouillon généré : à relire et valider par l\'architecte, jamais présenté comme conforme.', record_url: recordUrl }, summary: `Notice ${kind} ${phase} rédigée (brouillon)` };
  }
  return failure('action doit valoir list, read, write ou generate.');
}

// ── Consultation ACT ─────────────────────────────────────────────────────────

const MIN_PER_LOT = 3;
const statutEntreprise = (e: Json): string => {
  if (e.ne_repond_pas) return 'Ne répond pas';
  if (e.offre_recue_le) return 'Offre reçue';
  if (e.offre_hors_archioffice) return 'Offre hors ArchiOffice';
  if (e.dce_transmis_le) return e.relance_le && e.relance_le <= today() ? 'À relancer' : 'DCE envoyé';
  return e.envoyer_dce ? 'DCE à envoyer' : 'DCE non prévu';
};
const EMPTY_CONSULTATION = { dce_documents: [], entreprises: [], criteres: [], pieces_admin: [], questions: [], offres: [], attributions: [], comparatif: [] };

/**
 * Écrit la consultation ENTIÈRE (lecture, modification, réécriture). L'écriture est conditionnelle à `updated_at` lu avec
 * elle (`base_updated_at`) : si la ligne a changé entre-temps (écran ouvert, autre agent), le serveur répond 409
 * `DOC_STALE` et RIEN n'est écrit. Le serveur refuse aussi (409 `EMPTY_REPLACE_REFUSED`) de vider une consultation non vide.
 */
const ecrireConsultation = (request: ToolRequest, pid: string, consultation: Json, baseUpdatedAt?: string) =>
  request(`/api/projects/${encodeURIComponent(pid)}/act`, 'PUT', { consultation, ...(baseUpdatedAt ? { base_updated_at: baseUpdatedAt } : {}) });

/** Distingue accès refusé, introuvable et panne : une erreur de lecture n'est JAMAIS rendue comme une liste vide. */
function erreurLecture(ar: Response, lr: Response, lots: unknown): { response: Json } | null {
  const bad = !ar.ok ? ar : !lr.ok ? lr : null;
  if (!bad && Array.isArray(lots)) return null;
  const status = bad?.status ?? 502;
  if (status === 401 || status === 403) return failure("Accès refusé à la consultation de cette opération (droits ou agence).", { code: 'ACCESS_DENIED', http_status: status });
  if (status === 404) return failure('Opération introuvable dans cette agence : vérifie project_id et agence active.', { code: 'PROJECT_NOT_FOUND', http_status: status });
  return failure('Lecture de la consultation impossible (erreur serveur). Ce n\'est PAS une consultation vide : réessaie, ne conclus rien.', { code: 'CONSULTATION_READ_FAILED', http_status: status });
}

async function manageConsultation(request: ToolRequest, pid: string, args: Json): Promise<Result> {
  const action = text(args.action);
  const [{ res: ar, json: act }, { res: lr, json: lots }] = await Promise.all([
    request(`/api/projects/${encodeURIComponent(pid)}/act`),
    request(`/api/projects/${encodeURIComponent(pid)}/lots`),
  ]);
  // Toute écriture de cet outil réécrit la consultation entière : si la lecture échoue, on ne continue JAMAIS.
  const echec = erreurLecture(ar, lr, lots);
  if (echec) return echec;
  // Pas de ligne (`null`) = première ouverture, consultation vide légitime. Une consultation PRÉSENTE mais illisible
  // (chaîne JSON invalide, tableau...) n'est jamais traitée comme vide : on la réécrirait par-dessus.
  let consultation: Json = {};
  if (act?.consultation !== undefined && act?.consultation !== null) {
    let lue: unknown = act.consultation;
    if (typeof lue === 'string') { try { lue = JSON.parse(lue); } catch { lue = null; } }
    if (!lue || typeof lue !== 'object' || Array.isArray(lue)) return failure('La consultation enregistrée est illisible : je ne la réécris pas pour ne rien écraser.');
    consultation = lue as Json;
  }
  const baseUpdatedAt = typeof act?.updated_at === 'string' ? act.updated_at : undefined;
  const current: Json[] = Array.isArray(consultation.entreprises) ? consultation.entreprises : [];
  const lotNum = (id: string) => lots.find(l => String(l.id) === id)?.lot_number ?? id;
  const recordUrl = `${buildRecordUrl('projects', { id: pid })}?tab=ACT`;
  const view = (e: Json) => ({ id: e.id, nom: e.nom, contact_id: e.contact_id || null, email: e.email || null, lots: (e.lots_ids || []).map(lotNum), statut: statutEntreprise(e), dce_transmis_le: e.dce_transmis_le || null, relance_le: e.relance_le || null, offre_recue_le: e.offre_recue_le || null });
  const couverture = (list: Json[] = current) => lots.map(l => ({ lot: `${l.lot_number} ${l.lot_title}`, entreprises: list.filter(e => !e.ne_repond_pas && (e.lots_ids || []).includes(l.id)).length })).map(c => ({ ...c, a_etoffer: c.entreprises < MIN_PER_LOT }));

  const validDay = (v: string) => ISO_DATE.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
  const validTime = (v: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
  const writePatch = async (patch: Json, result: Json, summary: string): Promise<Result> => {
    const { res, json } = await ecrireConsultation(request, pid, { ...EMPTY_CONSULTATION, ...consultation, ...patch }, baseUpdatedAt);
    if (!res.ok) return failure(json?.error || `Enregistrement impossible (HTTP ${res.status}).`, json?.code ? { code: json.code } : {});
    return { response: { success: true, project_id: pid, ...result, record_url: recordUrl }, summary };
  };
  if (action === 'get_echeance_rc' || action === 'set_echeance_rc') {
    const marche: Json = { ...(consultation.marche && typeof consultation.marche === 'object' ? consultation.marche : {}) };
    const echeance = (m: Json) => ({ rc_date_limite: m.rc_date_limite || null, rc_heure_limite: m.rc_heure_limite || null });
    if (action === 'get_echeance_rc') return { response: { project_id: pid, ...echeance(marche), record_url: recordUrl } };
    if (args.rc_date_limite === undefined && args.rc_heure_limite === undefined) return failure('Indique la date et/ou l’heure limite.');
    if (args.rc_date_limite !== undefined && !validDay(text(args.rc_date_limite))) return failure('Date invalide (YYYY-MM-DD).');
    if (args.rc_heure_limite !== undefined && !validTime(text(args.rc_heure_limite))) return failure('Heure invalide (HH:MM).');
    const avant = echeance(marche);
    if (args.rc_date_limite !== undefined) marche.rc_date_limite = text(args.rc_date_limite);
    if (args.rc_heure_limite !== undefined) marche.rc_heure_limite = text(args.rc_heure_limite);
    return writePatch({ marche }, { avant, ...echeance(marche), note: 'Le PDF précédent reste inchangé ; régénérer depuis ACT. Aucun envoi.' }, 'Échéance RC enregistrée');
  }
  if (['list_visites', 'add_visite', 'update_visite', 'remove_visite', 'set_visite_entreprises'].includes(action)) {
    if (consultation.creneaux_visite != null && !Array.isArray(consultation.creneaux_visite)) return failure('Créneaux enregistrés illisibles.');
    if (consultation.entreprises != null && !Array.isArray(consultation.entreprises)) return failure('Entreprises enregistrées illisibles.');
    const slots: Json[] = consultation.creneaux_visite || [];
    const slotView = (slot: Json, entreprises: Json[] = current) => ({
      id: slot.id, date_heure: slot.date_heure,
      entreprises: entreprises.filter(e => e.visite_creneau_id === slot.id).map(e => ({ ...view(e), visite_presence: e.visite_presence || 'prevue' })),
    });
    if (action === 'list_visites') return { response: { project_id: pid, creneaux: slots.map(c => slotView(c)), record_url: recordUrl } };
    const id = text(args.visite_id);
    const slot = slots.find(c => c.id === id);
    if (action === 'add_visite' || action === 'update_visite') {
      const d = text(args.date_heure);
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(d) || !validDay(d.slice(0,10)) || !validTime(d.slice(11))) return failure('Date et heure locales invalides (YYYY-MM-DDTHH:MM).');
      if (action === 'update_visite' && !slot) return failure('Créneau introuvable : appelle list_visites.');
      const duplicate = slots.find(c => c.date_heure === d && (action === 'add_visite' || c.id !== id));
      if (duplicate) {
        if (action === 'add_visite') return { response: { success: true, already_done: true, creneau: slotView(duplicate), record_url: recordUrl } };
        return failure('Ce créneau existe déjà.');
      }
      if (action === 'add_visite') {
        const added = { id: crypto.randomUUID(), date_heure: d };
        return writePatch({ creneaux_visite: [...slots, added] }, { creneau: slotView(added) }, 'Créneau de visite ajouté');
      }
      if (!slot) return failure('Créneau introuvable.');
      if (slot.date_heure === d) return { response: { success: true, already_done: true, creneau: slotView(slot), record_url: recordUrl } };
      const updated = { ...slot, date_heure: d };
      const entreprises = current.map(e => e.visite_creneau_id === id && e.visite_convoquee_creneau_id === id ? { ...e, visite_convoquee_creneau_id: undefined } : e);
      return writePatch({ creneaux_visite: slots.map(c => c.id === id ? updated : c), entreprises }, { creneau: slotView(updated, entreprises), note: 'Aucune convocation envoyée.' }, 'Créneau modifié');
    }
    if (!slot) return failure('Créneau introuvable : appelle list_visites.');
    if (action === 'remove_visite') {
      const concerne = slotView(slot);
      if (concerne.entreprises.length) return failure('Réaffecte ou désinscris les entreprises avant suppression.', { creneau: concerne });
      if (args.confirm !== true) return confirmation(concerne);
      return writePatch({ creneaux_visite: slots.filter(c => c.id !== id) }, { creneau_supprime: id }, 'Créneau supprimé');
    }
    const items = asItems(args.entreprises);
    if (!items.length) return failure('entreprises est requis.');
    const next = current.map(e => ({ ...e }));
    const changed: Json[] = [];
    for (const item of items) {
      const ref = text(item.entreprise) || text(item.contact_id) || text(item.nom);
      const matches = next.filter(e => ref && (String(e.id) === ref || e.contact_id === ref || norm(e.nom) === norm(ref)));
      if (matches.length !== 1) return failure('Entreprise consultée introuvable ou ambiguë : précise son id de consultation.', { entreprise: ref, candidats: matches.map(view) });
      const e = matches[0];
      if (item.retirer_visite === true) {
        if (e.visite_creneau_id !== id) return failure('Entreprise non inscrite à ce créneau.', { entreprise: e.nom });
        e.visite_creneau_id = undefined; e.visite_presence = undefined;
      } else {
        const presence = item.visite_presence === undefined ? (e.visite_creneau_id === id ? e.visite_presence || 'prevue' : 'prevue') : text(item.visite_presence);
        if (!['prevue', 'confirmee', 'presente', 'absente'].includes(presence)) return failure('Statut de présence invalide.');
        e.visite_creneau_id = id; e.visite_presence = presence;
      }
      changed.push({ id: e.id, nom: e.nom, visite_creneau_id: e.visite_creneau_id || null, visite_presence: e.visite_presence || null });
    }
    return writePatch({ entreprises: next }, { creneau: slotView(slot, next), entreprises_modifiees: changed, note: 'Aucune convocation envoyée.' }, 'Inscriptions et présences mises à jour');
  }
  const grille: CritereNote[] = Array.isArray(consultation.criteres) ? consultation.criteres : [];
  if (action === 'set_objet') {
    if (args.objet === undefined) return failure('objet est requis (texte vide pour effacer).');
    const objet = text(args.objet);
    const marche = { ...(consultation.marche && typeof consultation.marche === 'object' ? consultation.marche : {}), objet: objet || undefined };
    const { res, json } = await ecrireConsultation(request, pid, { ...EMPTY_CONSULTATION, ...consultation, marche }, baseUpdatedAt);
    if (!res.ok) return failure(json?.error || `Enregistrement impossible (HTTP ${res.status}).`, json?.code ? { code: json.code } : {});
    return { response: { success: true, project_id: pid, objet: objet || null, record_url: recordUrl }, summary: objet ? "objet du marché enregistré" : 'objet du marché effacé' };
  }
  if (action === 'set_analyse_lot') {
    const analyses = asItems(args.analyses);
    if (!analyses.length) return failure('analyses est requis : [{lot, negociations?, proposition_moe?, proposition_moe_texte?, proposition_commission?}].');
    const PROPOSITIONS = ['attribution', 'negociation', 'relance', 'infructueux', 'autre'];
    const actuelles: Json = consultation.analyses_lots && typeof consultation.analyses_lots === 'object' ? consultation.analyses_lots : {};
    const next: Json = { ...actuelles }; const changes: Json[] = []; const non_traites: Json[] = [];
    for (const a of analyses) {
      const lot = lots.find(l => String(l.id) === text(a.lot) || norm(l.lot_number) === norm(a.lot));
      if (!lot) { non_traites.push({ element: `lot ${text(a.lot) || '?'}`, raison: 'lot introuvable', lots_possibles: lots.map(l => l.lot_number) }); continue; }
      if (a.proposition_moe !== undefined && !PROPOSITIONS.includes(text(a.proposition_moe))) { non_traites.push({ element: `lot ${text(lot.lot_number)}`, raison: `proposition_moe : ${PROPOSITIONS.join(', ')}` }); continue; }
      const patch: Json = {};
      for (const k of ['negociations', 'proposition_moe', 'proposition_moe_texte', 'proposition_commission']) if (a[k] !== undefined) patch[k] = text(a[k]);
      if (!Object.keys(patch).length) { non_traites.push({ element: `lot ${text(lot.lot_number)}`, raison: 'rien à modifier' }); continue; }
      next[String(lot.id)] = { ...(next[String(lot.id)] || {}), ...patch };
      changes.push({ lot: lot.lot_number, ...patch });
    }
    if (!changes.length) return failure("Aucune modification n'a pu être faite.", { non_traites });
    const { res, json } = await ecrireConsultation(request, pid, { ...EMPTY_CONSULTATION, ...consultation, analyses_lots: next }, baseUpdatedAt);
    if (!res.ok) return failure(json?.error || `Enregistrement impossible (HTTP ${res.status}).`, json?.code ? { code: json.code } : {});
    return { response: { success: true, project_id: pid, enregistrees: changes, ...(non_traites.length ? { non_traites } : {}), record_url: recordUrl }, summary: plural(changes.length, 'analyse de lot enregistrée', 'analyses de lot enregistrées') };
  }
  if (action === 'list') {
    const base: Json = { project_id: pid, objet: consultation.marche?.objet || null, criteres: grille.map(c => ({ id: c.id, nom: c.nom, poids: c.poids, bareme: c.id === 'prix' ? null : baremeCritere(c) })) };
    const wantDetails = args.include_contact_details === true;
    const wantGeo = args.include_geographic_analysis === true;
    let contacts = new Map<string, Json>();
    if (wantDetails || wantGeo) {
      const { res: cr, json: cl } = await request('/api/contacts');
      if (!cr.ok || !Array.isArray(cl)) return failure('Lecture des fiches contacts impossible : la liste des entreprises consultées est inchangée, réessaie.', { code: 'CONTACTS_READ_FAILED', http_status: cr.status });
      contacts = new Map(cl.map((c: Json) => [String(c.id), c]));
    }
    const rayon = Number.isFinite(Number(args.local_radius_km)) && Number(args.local_radius_km) > 0 ? Number(args.local_radius_km) : DEFAULT_LOCAL_RADIUS_KM;
    let geo: Awaited<ReturnType<typeof analyseGeographique>> | null = null;
    if (wantGeo) {
      const { res: pr, json: proj } = await request(`/api/projects/${encodeURIComponent(pid)}/full`);
      if (!pr.ok) return failure("Lecture de l'affaire impossible : analyse géographique non calculée.", { code: 'PROJECT_READ_FAILED', http_status: pr.status });
      const geocoder: Geocoder = async q => {
        const { res, json } = await request(`/api/address-search?q=${encodeURIComponent(q)}`);
        const f = res.ok ? json?.features?.[0] : null;
        const c = f?.geometry?.coordinates;
        if (!f || !Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
        const type = String(f.properties?.type || '');
        return { lon: Number(c[0]), lat: Number(c[1]), score: Number(f.properties?.score ?? 0), label: f.properties?.label, precision: type === 'housenumber' || type === 'street' ? 'adresse' : 'commune' };
      };
      geo = await analyseGeographique({ entreprises: current, contacts, lotLabel: id => String(lotNum(id)), chantier: adresseDuProjet(proj), rayonKm: rayon, geocoder });
    }
    const viewList = current.map(e => {
      const contact = text(e.contact_id) ? contacts.get(text(e.contact_id)) : undefined;
      const offres = (Array.isArray(consultation.offres) ? consultation.offres : []).filter((o: Json) => String(o.entreprise_id) === String(e.id)).map((o: Json) => ({ lot: lotNum(String(o.lot_id)), montant_base_ht: o.montant_base ?? null }));
      const g = geo?.parEntreprise.get(cleEntreprise(e, contact));
      return {
        ...view(e),
        consultation_id: e.id,
        observation: e.observation || null,
        offres,
        montant_offre_ht: offres.reduce((s: number, o: Json) => s + (Number(o.montant_base_ht) || 0), 0) || null,
        ...(g ? { localisation: g.localisation, distance_km: g.distance_km, precision_geocodage: g.precision, ...(g.raison ? { raison_non_geolocalisee: g.raison } : {}) } : {}),
        ...(wantDetails ? { contact: detailContact(contact), fiche_contact: contact ? 'liee' : (text(e.contact_id) ? 'introuvable' : 'absente') } : {}),
      };
    });
    const etat = !act ? 'consultation_absente' : current.length ? 'ok' : 'consultation_vide';
    return { response: { ...base, etat_lecture: etat, nombre_entreprises: current.length, entreprises: viewList, ...(geo ? { geographic_analysis: geo.analyse } : {}), couverture_par_lot: couverture(), minimum_par_lot: MIN_PER_LOT, record_url: recordUrl } };
  }
  if (['list_offres', 'set_offre', 'remove_offre'].includes(action)) {
    return await manageOffres({ request, pid, action, args, consultation, current, lots, lotNum, recordUrl, baseUpdatedAt });
  }
  if (action === 'set_postes') {
    return await manageOffresPostes({
      request, pid, args, consultation, entreprises: current, lots, lotNum, recordUrl,
      ecrireConsultation: items => manageOffres({ request, pid, action: 'set_offre', args: { ...args, offres: items }, consultation, current, lots, lotNum, recordUrl, modePostes: true, baseUpdatedAt }),
    });
  }
  if (!['add', 'update', 'remove'].includes(action)) return failure('action doit valoir list, add, update, remove, list_offres, set_offre, set_postes, remove_offre, set_analyse_lot set_objet, get_echeance_rc, set_echeance_rc, list_visites, add_visite, update_visite, remove_visite ou set_visite_entreprises.');
  const items = asItems(args.entreprises);
  if (!items.length) return failure('entreprises est requis.');

  const resolve = createContactResolver(request);
  const next: Json[] = current.map(e => ({ ...e }));
  const lotIds = (refs: unknown): { ids: string[]; inconnus: string[] } => {
    const ids: string[] = []; const inconnus: string[] = [];
    for (const r of Array.isArray(refs) ? refs : []) {
      const l = lots.find(x => String(x.id) === text(r) || norm(x.lot_number) === norm(r));
      if (l) { if (!ids.includes(String(l.id))) ids.push(String(l.id)); } else inconnus.push(text(r));
    }
    return { ids, inconnus };
  };
  const changes: Json[] = []; const non_traites: Json[] = []; const cibles: Json[] = [];
  const dateOk = (v: unknown) => v === undefined || v === null || v === '' || ISO_DATE.test(text(v));

  for (const it of items) {
    const label = text(it.entreprise) || text(it.nom) || text(it.contact_id) || 'entreprise';
    const lt = lotIds(it.lots);
    if (lt.inconnus.length) { non_traites.push({ element: label, raison: `lot(s) introuvable(s) : ${lt.inconnus.join(', ')}`, lots_possibles: lots.map(l => l.lot_number) }); continue; }
    if (![it.dce_transmis_le, it.relance_le, it.offre_recue_le].every(dateOk)) { non_traites.push({ element: label, raison: 'dates : YYYY-MM-DD' }); continue; }

    if (action === 'add') {
      const r = await resolve(it);
      if (r.inconnu) { non_traites.push({ element: label, raison: 'contact_id introuvable dans ce cabinet' }); continue; }
      if (r.ambigu) { non_traites.push({ element: label, raison: 'plusieurs contacts portent ce nom : précise contact_id', candidats: r.ambigu }); continue; }
      if (!r.name) { non_traites.push({ element: label, raison: 'contact_id ou nom requis' }); continue; }
      const existing = next.find(e => (r.contact_id && e.contact_id === r.contact_id) || norm(e.nom) === norm(r.name));
      if (existing) {
        const added = lt.ids.filter(id => !(existing.lots_ids || []).includes(id));
        if (!added.length) { non_traites.push({ element: r.name, raison: 'déjà consultée pour ces lots' }); continue; }
        existing.lots_ids = [...(existing.lots_ids || []), ...added];
        changes.push({ nom: r.name, lots_ajoutes: added.map(lotNum) });
        continue;
      }
      next.push({ id: crypto.randomUUID(), ...(r.contact_id ? { contact_id: r.contact_id } : {}), nom: r.name, ...(text(it.email) ? { email: text(it.email) } : {}), lots_ids: lt.ids, envoyer_dce: it.envoyer_dce !== false });
      changes.push({ nom: r.name, lots: lt.ids.map(lotNum) });
      continue;
    }

    const target = next.find(e => String(e.id) === text(it.entreprise) || (text(it.contact_id) && e.contact_id === text(it.contact_id)) || norm(e.nom) === norm(it.entreprise || it.nom));
    if (!target) { non_traites.push({ element: label, raison: "ne fait pas partie des entreprises consultées" }); continue; }
    if (action === 'remove') { if (!cibles.includes(target)) cibles.push(target); continue; }
    const patch: Json = {};
    for (const k of ['dce_transmis_le', 'relance_le', 'offre_recue_le'] as const) if (it[k] !== undefined) patch[k] = text(it[k]) || undefined;
    if (it.ne_repond_pas !== undefined) patch.ne_repond_pas = !!it.ne_repond_pas;
    if (it.offre_hors_archioffice !== undefined) patch.offre_hors_archioffice = !!it.offre_hors_archioffice;
    // « Ne répond pas » et « Offre remise hors ArchiOffice » s'excluent, comme dans le menu de l'écran.
    if (patch.offre_hors_archioffice === true && it.ne_repond_pas === undefined) patch.ne_repond_pas = false;
    if (patch.ne_repond_pas === true && it.offre_hors_archioffice === undefined) patch.offre_hors_archioffice = false;
    if (it.envoyer_dce !== undefined) patch.envoyer_dce = !!it.envoyer_dce;
    if (text(it.email)) patch.email = text(it.email);
    if (Array.isArray(it.lots)) patch.lots_ids = lt.ids;
    if (!Object.keys(patch).length) { non_traites.push({ element: target.nom, raison: 'rien à modifier' }); continue; }
    Object.assign(target, patch);
    for (const k of Object.keys(patch)) if (patch[k] === undefined) delete target[k];
    changes.push({ nom: target.nom, ...patch });
  }

  if (action === 'remove') {
    if (!cibles.length) return failure('Aucune entreprise à retirer.', { non_traites });
    if (args.confirm !== true) return confirmation(cibles.map(view), non_traites.length ? { non_traites } : {});
    for (const c of cibles) { next.splice(next.indexOf(c), 1); changes.push({ nom: c.nom }); }
  }
  if (!changes.length) return failure("Aucune modification n'a pu être faite.", { non_traites, entreprises: current.map(view) });

  const { res, json } = await ecrireConsultation(request, pid, { ...EMPTY_CONSULTATION, ...consultation, entreprises: next }, baseUpdatedAt);
  if (!res.ok) return failure(json?.error || `Enregistrement impossible (HTTP ${res.status}).`, json?.code ? { code: json.code } : {});
  const verb = action === 'add' ? 'ajoutees' : action === 'update' ? 'modifiees' : 'retirees';
  const done = action === 'add' ? 'ajoutée' : action === 'update' ? 'modifiée' : 'retirée';
  return {
    response: { success: true, project_id: pid, [verb]: changes, ...(non_traites.length ? { non_traites } : {}), entreprises: next.map(view), couverture_par_lot: couverture(next), record_url: recordUrl },
    summary: `${plural(changes.length, `entreprise ${done}`, `entreprises ${done}s`)} (consultation)`,
  };
}

// ── Offres reçues par lot et par entreprise (phase « Collecte des offres ») ──

interface OffresCtx {
  request: ToolRequest; pid: string; action: string; args: Json; consultation: Json;
  current: Json[]; lots: Json[]; lotNum: (id: string) => unknown; recordUrl: string;
  /** `updated_at` lu avec la consultation : l'écriture est conditionnelle (voir `ecrireConsultation`). */
  baseUpdatedAt?: string;
  /** Appel interne de `set_postes` : le total est calculé d'après les prix, le lot passe en « postes ». */
  modePostes?: boolean;
}

/**
 * Prix reçus d'une entreprise pour un lot : `consultation.offres[]`, jamais le DPGF (l'estimation du cabinet).
 * Écrit seulement un TOTAL HT (`mode_saisie: 'total'`) ; les prix poste par poste restent à l'écran.
 */
async function manageOffres(c: OffresCtx): Promise<Result> {
  const { request, pid, action, args, consultation, current, lots, lotNum, recordUrl } = c;
  const offres: Json[] = Array.isArray(consultation.offres) ? consultation.offres : [];
  // Copie de travail : saisir une offre peut ajouter l'entreprise (et le lot) à la consultation.
  const nextEnt: Json[] = current.map(e => ({ ...e, lots_ids: [...(e.lots_ids || [])] }));
  const nomEntreprise = (id: string) => nextEnt.find(e => String(e.id) === id)?.nom ?? id;
  const view = (o: Json) => ({
    lot: lotNum(String(o.lot_id)), entreprise: nomEntreprise(String(o.entreprise_id)), montant_base_ht: o.montant_base ?? 0,
    mode_saisie: o.mode_saisie ?? (o.montant_base ? 'total' : null), conforme: o.conforme !== false, motif_non_conformite: o.motif_nc || null, note_technique: o.note_technique ?? 0,
    partielle: !!o.partielle, perimetre: o.partielle ? (o.perimetre || null) : null,
    ...(o.notes_criteres ? { notes_criteres: o.notes_criteres } : {}),
    ...Object.fromEntries(['analyse_financiere', 'analyse_technique', 'conclusion', 'pistes_economie'].filter(k => o[k]).map(k => [k, o[k]])),
  });
  const grille: CritereNote[] = Array.isArray(consultation.criteres) ? consultation.criteres : [];
  /** Notes calculées d'après la grille, par lot (le prix de référence est le moins-disant conforme du lot). */
  const notesDuLot = (lotId: string) => {
    const duLot = offres.filter(o => String(o.lot_id) === lotId);
    const notes = noterOffres(duLot as any, grille);
    return new Map(duLot.map((o, i) => [o, notes[i]]));
  };
  const resolveLot = (ref: unknown) => lots.find(l => String(l.id) === text(ref) || norm(l.lot_number) === norm(ref));
  const resolveEntreprise = (ref: unknown) => nextEnt.find(e => String(e.id) === text(ref) || (text(ref) && e.contact_id === text(ref)) || norm(e.nom) === norm(ref));
  const resolveContact = createContactResolver(request);

  if (action === 'list_offres') {
    const lot = args.lot !== undefined ? resolveLot(args.lot) : undefined;
    if (args.lot !== undefined && !lot) return failure(`lot introuvable : ${text(args.lot)}`, { lots_possibles: lots.map(l => l.lot_number) });
    const ent = args.entreprise !== undefined ? resolveEntreprise(args.entreprise) : undefined;
    if (args.entreprise !== undefined && !ent) return failure(`entreprise non consultée : ${text(args.entreprise)}`);
    const rows = offres.filter(o => (!lot || String(o.lot_id) === String(lot.id)) && (!ent || String(o.entreprise_id) === String(ent.id)));
    const parLot = new Map<string, ReturnType<typeof notesDuLot>>();
    const notees = rows.map(o => {
      const k = String(o.lot_id);
      if (!parLot.has(k)) parLot.set(k, notesDuLot(k));
      return { ...view(o), notes: parLot.get(k)!.get(o) };
    });
    return { response: { project_id: pid, offres: notees, nb_offres: rows.length, record_url: recordUrl } };
  }

  const items = asItems(args.offres);
  if (!items.length) return failure('offres est requis : [{lot, entreprise, montant_base_ht, conforme?, motif_non_conformite?, note_technique?}].');
  const next: Json[] = offres.map(o => ({ ...o }));
  const changes: Json[] = []; const non_traites: Json[] = []; const ecrasements: Json[] = []; const cibles: Json[] = [];
  const entreprises_ajoutees: Json[] = []; const lots_ajoutes: Json[] = []; const dates_posees: Json[] = []; const avertissements: Json[] = [];

  for (const it of items) {
    const label = `${text(it.entreprise) || text(it.contact_id) || '?'} / lot ${text(it.lot) || '?'}`;
    const lot = resolveLot(it.lot);
    if (!lot) { non_traites.push({ element: label, raison: 'lot introuvable', lots_possibles: lots.map(l => l.lot_number) }); continue; }

    if (action === 'remove_offre') {
      const ent = resolveEntreprise(it.entreprise ?? it.contact_id);
      const existing = ent && next.find(o => String(o.lot_id) === String(lot.id) && String(o.entreprise_id) === String(ent.id));
      if (!existing) { non_traites.push({ element: label, raison: 'aucune offre enregistrée' }); continue; }
      if (!cibles.includes(existing)) cibles.push(existing);
      continue;
    }

    const patch: Json = {};
    if (it.montant_base_ht !== undefined) {
      const m = typeof it.montant_base_ht === 'number' ? it.montant_base_ht : Number(String(it.montant_base_ht).replace(/\s/g, '').replace(',', '.'));
      if (!Number.isFinite(m) || m < 0) { non_traites.push({ element: label, raison: 'montant_base_ht : nombre positif ou nul, en euros HT' }); continue; }
      patch.montant_base = Math.round(m * 100) / 100;
      patch.mode_saisie = c.modePostes ? 'postes' : 'total';
    }
    if (it.note_technique !== undefined) {
      const n = Number(it.note_technique);
      if (!Number.isFinite(n) || n < 0 || n > 100) { non_traites.push({ element: label, raison: 'note_technique : entre 0 et 100' }); continue; }
      patch.note_technique = n;
    }
    if (it.notes_criteres !== undefined) {
      const brut = it.notes_criteres && typeof it.notes_criteres === 'object' ? it.notes_criteres as Json : null;
      if (!brut) { non_traites.push({ element: label, raison: 'notes_criteres : objet {critère: points}' }); continue; }
      const grilleSaisie: CritereNote[] = Array.isArray(consultation.criteres) ? consultation.criteres : [];
      const notes: Record<string, number> = {};
      let refus = '';
      for (const [cle, valeur] of Object.entries(brut)) {
        const critere = grilleSaisie.find(c => String(c.id) === cle || norm(c.nom) === norm(cle));
        if (!critere) { refus = `critère inconnu : ${cle}`; break; }
        if (critere.id === 'prix') { refus = 'le critère prix est calculé, il ne se saisit pas'; break; }
        if (critere.id === 'tech') { refus = 'la valeur technique se saisit avec note_technique (sur 100)'; break; }
        const n = Number(valeur);
        if (!Number.isFinite(n) || n < 0 || n > baremeCritere(critere)) { refus = `${critere.nom} : points entre 0 et ${baremeCritere(critere)}`; break; }
        notes[critere.id] = n;
      }
      if (refus) { non_traites.push({ element: label, raison: refus, criteres_possibles: grilleSaisie.filter(c => c.id !== 'prix' && c.id !== 'tech').map(c => ({ id: c.id, nom: c.nom, bareme: baremeCritere(c) })) }); continue; }
      const existantes = next.find(o => String(o.lot_id) === String(lot.id) && String(o.entreprise_id) === String(resolveEntreprise(it.entreprise ?? it.contact_id)?.id))?.notes_criteres;
      patch.notes_criteres = { ...(existantes && typeof existantes === 'object' ? existantes : {}), ...notes };
    }
    for (const k of ['analyse_financiere', 'analyse_technique', 'conclusion', 'pistes_economie']) if (it[k] !== undefined) patch[k] = text(it[k]);
    if (it.conforme !== undefined) patch.conforme = !!it.conforme;
    if (it.motif_non_conformite !== undefined) patch.motif_nc = text(it.motif_non_conformite);
    // Offre partielle (devis d'un spécialiste qui ne chiffre qu'une partie du lot) : jamais classée ni prise pour moins-disante.
    if (it.partielle !== undefined) patch.partielle = !!it.partielle;
    if (it.perimetre !== undefined) patch.perimetre = text(it.perimetre);
    if (patch.partielle === false) patch.perimetre = '';
    if (!Object.keys(patch).length) { non_traites.push({ element: label, raison: 'rien à modifier' }); continue; }
    if (it.offre_recue_le !== undefined && !ISO_DATE.test(text(it.offre_recue_le))) { non_traites.push({ element: label, raison: 'offre_recue_le : YYYY-MM-DD' }); continue; }

    // Saisir une offre fait entrer l'entreprise dans la consultation, et le lot dans ses lots.
    let ent = resolveEntreprise(it.entreprise ?? it.contact_id);
    let nouvelle = false;
    if (!ent) {
      const r = await resolveContact({ contact_id: it.contact_id, nom: text(it.entreprise) });
      if (r.inconnu) { non_traites.push({ element: label, raison: 'contact_id introuvable dans ce cabinet' }); continue; }
      if (r.ambigu) { non_traites.push({ element: label, raison: 'plusieurs contacts portent ce nom : précise contact_id', candidats: r.ambigu }); continue; }
      if (!r.name) { non_traites.push({ element: label, raison: 'entreprise (nom) ou contact_id requis' }); continue; }
      ent = nextEnt.find(e => (r.contact_id && e.contact_id === r.contact_id) || norm(e.nom) === norm(r.name));
      if (!ent) {
        // L'entreprise remet une offre : elle a déjà le dossier, aucun DCE n'est à lui envoyer.
        ent = { id: crypto.randomUUID(), ...(r.contact_id ? { contact_id: r.contact_id } : {}), nom: r.name, lots_ids: [], envoyer_dce: false };
        nextEnt.push(ent);
        nouvelle = true;
      }
    }
    const lotAjoute = !(ent.lots_ids || []).includes(lot.id);
    const existing = next.find(o => String(o.lot_id) === String(lot.id) && String(o.entreprise_id) === String(ent!.id));
    // Le montant donné est celui d'avant remise : la remise déjà saisie à l'écran s'y applique, comme à l'écran.
    if (patch.montant_base !== undefined) {
      const avantRemise = patch.montant_base as number;
      Object.assign(patch, montantsAvecRemise(avantRemise, existing?.remise));
      if (patch.montant_brut !== undefined) avertissements.push({ entreprise: ent.nom, lot: lotNum(String(lot.id)), message: `une remise commerciale est enregistrée sur cette offre : ${avantRemise} € HT avant remise, ${patch.montant_base} € HT après.` });
      else if (existing?.montant_brut === undefined) delete patch.montant_brut;
    }
    // Date de réception : celle donnée, sinon aujourd'hui quand un montant arrive et qu'aucune date n'est enregistrée (jamais écrasée d'office).
    const datePosee = text(it.offre_recue_le) || (patch.montant_base !== undefined && !ent.offre_recue_le ? today() : '');
    const dateAChanger = !!datePosee && ent.offre_recue_le !== datePosee;
    if (!nouvelle && !lotAjoute && !dateAChanger && existing && Object.keys(patch).every(k => JSON.stringify(existing[k]) === JSON.stringify(patch[k]))) { non_traites.push({ element: label, raison: 'déjà à jour' }); continue; }
    if (nouvelle) entreprises_ajoutees.push({ nom: ent.nom, contact_id: ent.contact_id || null });
    if (dateAChanger) { ent.offre_recue_le = datePosee; dates_posees.push({ entreprise: ent.nom, offre_recue_le: datePosee }); }
    if (ent.ne_repond_pas && !avertissements.some(a => a.entreprise === ent!.nom && !a.lot)) avertissements.push({ entreprise: ent.nom, message: 'marquée « ne répond pas » : son statut reste « Ne répond pas » tant que cette case n\'est pas décochée (update ne_repond_pas: false).' });
    if (lotAjoute) { ent.lots_ids = [...(ent.lots_ids || []), lot.id]; lots_ajoutes.push({ entreprise: ent.nom, lot: lotNum(String(lot.id)) }); }

    if (!c.modePostes && patch.montant_base !== undefined && existing?.mode_saisie === 'postes' && existing.montant_base !== patch.montant_base) {
      ecrasements.push({ lot: lotNum(String(lot.id)), entreprise: ent.nom, total_calcule_actuel: existing.montant_base, nouveau_total: patch.montant_base });
    }
    if (existing) Object.assign(existing, patch);
    else next.push({ id: crypto.randomUUID(), lot_id: String(lot.id), entreprise_id: String(ent.id), montant_base: 0, note_technique: 0, conforme: true, motif_nc: '', ...patch });
    changes.push({ lot: lotNum(String(lot.id)), entreprise: ent.nom, ...patch });
  }

  if (action === 'remove_offre') {
    if (!cibles.length) return failure('Aucune offre à retirer.', { non_traites });
    if (args.confirm !== true) return confirmation(cibles.map(view), { avertissement: 'Le montant et la conformité de ces offres sont effacés ; les lignes de négociation éventuelles et les prix poste par poste ne sont pas touchés.', ...(non_traites.length ? { non_traites } : {}) });
    for (const o of cibles) { changes.push(view(o)); next.splice(next.indexOf(o), 1); }
  } else if (ecrasements.length && args.confirm !== true) {
    return confirmation(ecrasements, { avertissement: "Ces offres sont saisies poste par poste : saisir un total remplace le montant calculé d'après les prix de chaque article (les prix restent enregistrés mais ne sont plus comptés).", ...(non_traites.length ? { non_traites } : {}) });
  }
  if (!changes.length) return failure("Aucune modification n'a pu être faite.", { non_traites, aucune_modification: true });

  const { res, json } = await ecrireConsultation(request, pid, { ...EMPTY_CONSULTATION, ...consultation, entreprises: nextEnt, offres: next }, c.baseUpdatedAt);
  if (!res.ok) return failure(json?.error || `Enregistrement impossible (HTTP ${res.status}).`, json?.code ? { code: json.code } : {});
  const done = action === 'set_offre' ? 'enregistrée' : 'retirée';
  return {
    response: {
      success: true, project_id: pid, [action === 'set_offre' ? 'enregistrees' : 'retirees']: changes,
      ...(entreprises_ajoutees.length ? { entreprises_ajoutees_a_la_consultation: entreprises_ajoutees } : {}),
      ...(lots_ajoutes.length ? { lots_ajoutes_aux_entreprises: lots_ajoutes } : {}),
      ...(dates_posees.length ? { offre_recue_le_posee: dates_posees } : {}),
      ...(avertissements.length ? { avertissements } : {}),
      ...(non_traites.length ? { non_traites } : {}), offres: next.map(view),
      ...(action === 'set_offre' ? { rappel: "Le DPGF n'est pas modifié : les prix reçus restent à part de l'estimation." } : {}),
      record_url: recordUrl,
    },
    summary: `${plural(changes.length, `offre ${done}`, `offres ${done}s`)} (consultation)`,
  };
}

// ── Facture d'une note d'honoraires ──────────────────────────────────────────

async function invoiceFromNote(request: ToolRequest, args: Json): Promise<Result> {
  const noteId = text(args.note_id);
  if (!noteId) return failure('note_id est requis.');
  const { res, json: notes } = await request('/api/notes_honoraires');
  if (!res.ok || !Array.isArray(notes)) return failure(notes?.error || "Lecture des notes d'honoraires impossible.");
  const note = notes.find(n => String(n.id) === noteId);
  if (!note) return failure("Note d'honoraires introuvable : utilise search_records sur notes_honoraires.");
  const summary = { id: note.id, numero: note.numero, objet: note.objet, montant_ht: note.montant_ht, montant_tva: note.montant_tva, montant_ttc: note.montant_ttc, deja_facturee: !!note.invoice_id };
  if (args.confirm !== true && !note.invoice_id) return confirmation(summary, { instruction: "Présente ces montants (HT, TVA, TTC) à l'utilisateur et ne rappelle l'outil avec confirm: true qu'après son accord. Seule la part de l'agence est facturée, pas celle des cotraitants." });
  const { res: pr, json } = await request(`/api/notes_honoraires/${encodeURIComponent(noteId)}/facture`, 'POST', {});
  if (!pr.ok) return failure(json?.error || `Génération impossible (HTTP ${pr.status}).`);
  const invoice = json?.invoice;
  return {
    response: { success: true, already_existed: !!json?.already_existed, note: summary, invoice: invoice ? { id: invoice.id, numero: invoice.invoice_number || null, statut: invoice.status, montant_ht: invoice.amount, montant_ttc: invoice.total_amount, echeance: invoice.due_date } : null, record_url: invoice ? buildRecordUrl('invoices', { id: invoice.id }) : null },
    summary: json?.already_existed ? 'Facture déjà générée pour cette note' : 'Facture brouillon générée',
  };
}

// ── Agenda ───────────────────────────────────────────────────────────────────

const MAX_DAYS = 92;

async function manageCalendar(request: ToolRequest, args: Json): Promise<Result> {
  const action = text(args.action);
  if (action === 'agenda') {
    const start = text(args.start); const end = text(args.end) || start;
    if (!ISO_DATE.test(start) || !ISO_DATE.test(end)) return failure('start et end (YYYY-MM-DD) sont requis.');
    if (end < start) return failure('end ne peut pas précéder start.');
    if ((Date.parse(end) - Date.parse(start)) / 86_400_000 > MAX_DAYS) return failure(`Période limitée à ${MAX_DAYS} jours.`);
    const inRange = (d: unknown) => typeof d === 'string' && d.slice(0, 10) >= start && d.slice(0, 10) <= end;
    const [g, m, ms, t] = await Promise.all([
      request(`/api/google-calendar/events?start=${start}&end=${end}`),
      request('/api/meetings'), request('/api/milestones'), request('/api/tasks'),
    ]);
    const items: Json[] = [];
    if (g.res.ok && Array.isArray(g.json)) for (const e of g.json) items.push({ source: 'google', id: e.id, titre: e.title, date: e.date, debut: e.start || null, fin: e.end || null, lieu: e.location || null });
    if (m.res.ok && Array.isArray(m.json)) for (const e of m.json) if (inRange(e.date)) items.push({ source: 'reunion', id: e.id, titre: e.title, date: String(e.date).slice(0, 10), projet: e.project_id || null });
    if (ms.res.ok && Array.isArray(ms.json)) for (const e of ms.json) if (inRange(e.due_date) && !e.completed) items.push({ source: 'jalon', id: e.id, titre: e.title, date: String(e.due_date).slice(0, 10), projet: e.project_id || null });
    if (t.res.ok && Array.isArray(t.json)) for (const e of t.json) if (e.status !== 'done' && inRange(e.due_date || e.end_date)) items.push({ source: 'tache', id: e.id, titre: e.title, date: String(e.due_date || e.end_date).slice(0, 10), projet: e.project_id || null });
    items.sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.debut || '').localeCompare(String(b.debut || '')));
    return { response: { periode: { start, end }, total: items.length, evenements: items.slice(0, 200), google_connecte: g.res.ok, ...(g.res.ok ? {} : { note_google: "Agenda Google non lu (non connecté ou en erreur) : seuls les éléments de l'application sont listés." }) } };
  }
  if (action === 'create_event') {
    const { res, json } = await request('/api/google-calendar/events', 'POST', { title: args.title, date: args.date, end_date: args.end_date, start_time: args.start_time, end_time: args.end_time, description: args.description, location: args.location });
    if (!res.ok) return failure(json?.error || `Création impossible (HTTP ${res.status}).`);
    return { response: { success: true, id: json.id, titre: json.title, lien: json.link }, summary: `Événement créé : ${text(args.title)}` };
  }
  const id = text(args.id);
  if (!id.startsWith('google-')) return failure("id est requis : celui d'un événement « google-… » rendu par agenda.");
  if (action === 'update_event') {
    const { res, json } = await request(`/api/google-calendar/events/${encodeURIComponent(id)}`, 'PATCH', { title: args.title, date: args.date, end_date: args.end_date, start_time: args.start_time, end_time: args.end_time, description: args.description, location: args.location });
    if (!res.ok) return failure(json?.error || `Modification impossible (HTTP ${res.status}).`);
    return { response: { success: true, id }, summary: 'Événement modifié' };
  }
  if (action === 'delete_event') {
    if (args.confirm !== true) return confirmation({ id, titre: text(args.title) || undefined });
    const { res, json } = await request(`/api/google-calendar/events/${encodeURIComponent(id)}`, 'DELETE');
    if (!res.ok) return failure(json?.error || `Suppression impossible (HTTP ${res.status}).`);
    return { response: { success: true }, summary: 'Événement supprimé' };
  }
  return failure('action doit valoir agenda, create_event, update_event ou delete_event.');
}

// ── Accords-cadres et marchés subséquents ────────────────────────────────────

async function manageAccordCadre(request: ToolRequest, pid: string, args: Json): Promise<Result> {
  const action = text(args.action);
  const { res: mr, json: marches } = await request(`/api/marches-entreprises/${encodeURIComponent(pid)}`);
  if (!mr.ok || !Array.isArray(marches)) return failure('Lecture des marchés impossible : opération introuvable ?');
  const accords = marches.filter(m => m.type_marche === 'accord_cadre');
  const recordUrl = buildRecordUrl('marches_entreprises', { id: pid, project_id: pid });
  const findTitulaire = (v: unknown): { m?: Json; erreur?: string } => {
    const w = norm(v);
    if (!w) return { erreur: "marche est requis (marche_id ou nom de l'entreprise titulaire)." };
    const m = accords.filter(x => String(x.id) === text(v) || norm(x.entreprise_nom) === w);
    if (m.length === 1) return { m: m[0] };
    return { erreur: m.length ? `plusieurs accords-cadres pour « ${v} » : précise marche_id` : `accord-cadre « ${v} » introuvable pour cette opération` };
  };
  const articleId = (l: Json) => text(l.article_id) || text(l.articleId);
  const lignesDe = (brut: unknown) => asItems(brut).map(l => ({
    articleId: articleId(l), refBpu: text(l.ref) || undefined, designation: text(l.designation), unite: text(l.unite),
    quantite: Number(l.quantite), prixUnitaire: l.prix_unitaire === undefined ? undefined : Number(l.prix_unitaire),
  }));

  if (action === 'list') {
    const tetes = accords.filter(a => !a.accord_cadre_groupe_id);
    const vues = await Promise.all(tetes.map(async t => {
      const { res, json } = await request(`/api/marches-entreprises/${encodeURIComponent(t.id)}/subsequents`);
      if (!res.ok || !json) return { accord_cadre_id: t.id, erreur: json?.error || `HTTP ${res.status}` };
      return {
        accord_cadre_id: t.id, mode: t.mode_execution, maximum_ht: t.montant_maxi_ht ?? null, minimum_ht: t.montant_mini_ht ?? null, fin: t.date_fin_accord_cadre ?? null,
        titulaires: (json.titulaires ?? [t]).map((x: Json) => ({ marche_id: x.id, entreprise: x.entreprise_nom, lot: x.lot_numero, signe: x.statut_signature === 'signe' })),
        consomme_ht: json.consommation?.cumulHT, reste_ht: json.consommation?.resteMaxiHT, statut_plafond: json.consommation?.statut,
        subsequents: (json.subsequents ?? []).map((s: Json) => ({ id: s.id, numero: s.numero_subsequent, titulaire: s.entreprise_nom, objet: s.objet, montant_ht: s.montant_ht, signe: s.statut_signature === 'signe' })),
      };
    }));
    return { response: { project_id: pid, accords_cadres: vues, record_url: recordUrl } };
  }

  if (action === 'emit') {
    const { m, erreur } = findTitulaire(args.marche);
    if (!m) return failure(erreur!);
    const lignes = lignesDe(args.lignes);
    if (!lignes.length) return failure('lignes est requis.');
    const { json: bordereau } = await request(`/api/marches-entreprises/${encodeURIComponent(m.id)}/subsequents`);
    const prix = m.offre_snapshot?.prix ?? {};
    const completes = lignes.map(l => ({ ...l, prixUnitaire: l.prixUnitaire ?? (typeof prix[l.articleId] === 'number' ? prix[l.articleId] : undefined) }));
    if (completes.some(l => l.prixUnitaire === undefined)) return failure("prix_unitaire manquant et absent du bordereau du titulaire : précise article_id ou le prix.");
    const total = Math.round(completes.reduce((t, l) => t + l.quantite * (l.prixUnitaire as number), 0) * 100) / 100;
    const reste = bordereau?.consommation?.resteMaxiHT ?? null;
    if (args.confirm !== true) return confirmation({ titulaire: m.entreprise_nom, objet: text(args.objet) || undefined, lignes: completes.length, montant_ht: total, reste_disponible_ht: reste });
    const { res, json } = await request(`/api/marches-entreprises/${encodeURIComponent(m.id)}/subsequents`, 'POST', {
      objet: text(args.objet), lignes: completes, date_notification: text(args.date_notification) || undefined,
    });
    if (!res.ok) return failure(json?.error || `Émission impossible (HTTP ${res.status}).`);
    return { response: { success: true, subsequent: { id: json.id, numero: json.numero_subsequent, montant_ht: json.montant_ht }, record_url: recordUrl }, summary: `Marché subséquent n° ${json.numero_subsequent} émis pour ${m.entreprise_nom}` };
  }

  // Remise en concurrence : toutes les actions passent par la tête du groupe.
  const tete = (accords.find(a => !a.accord_cadre_groupe_id && (!args.marche || String(a.id) === text(args.marche) || norm(a.entreprise_nom) === norm(args.marche)))) ?? accords[0];
  const groupe = (m: Json) => accords.find(a => a.id === (m.accord_cadre_groupe_id ?? m.id));
  const base = findTitulaire(args.marche).m ?? tete;
  const head = base ? groupe(base) : undefined;
  if (!head) return failure("Aucun accord-cadre dans cette opération.");
  const listUrl = `/api/marches-entreprises/${encodeURIComponent(head.id)}/consultations`;
  const nomDe = (id: string) => accords.find(a => a.id === id)?.entreprise_nom ?? id;
  const resume = (c: Json) => ({
    id: c.id, numero: c.numero, objet: c.objet, statut: c.statut, date_limite: c.date_limite ?? null, lignes: (c.lignes ?? []).length,
    offres: (c.offres ?? []).map((o: Json) => ({ titulaire: nomDe(o.marche_id), declinee: !!o.declinee, delai_jours: o.delai_jours ?? null })),
    retenue: c.retenue_marche_id ? nomDe(c.retenue_marche_id) : null, subsequent_id: c.subsequent_id ?? null,
  });

  if (action === 'consult_list') {
    const { res, json } = await request(listUrl);
    if (!res.ok || !Array.isArray(json)) return failure(json?.error || 'Lecture des remises en concurrence impossible.');
    return { response: { consultations: json.map(resume), record_url: recordUrl } };
  }
  if (action === 'consult_create') {
    const lignes = asItems(args.lignes).map(l => ({ articleId: articleId(l), refBpu: text(l.ref) || undefined, designation: text(l.designation), unite: text(l.unite), quantite: Number(l.quantite) }));
    if (!lignes.length) return failure('lignes est requis.');
    const { res, json } = await request(listUrl, 'POST', { objet: text(args.objet), date_limite: text(args.date_limite) || undefined, lignes });
    if (!res.ok) return failure(json?.error || `Création impossible (HTTP ${res.status}).`);
    return { response: { success: true, consultation: resume(json), record_url: recordUrl }, summary: `Remise en concurrence n° ${json.numero} ouverte` };
  }
  const cid = text(args.consultation_id);
  if (!cid) return failure('consultation_id est requis.');
  if (action === 'consult_offers') {
    const { json: existantes } = await request(listUrl);
    const c = Array.isArray(existantes) ? existantes.find((x: Json) => x.id === cid) : undefined;
    if (!c) return failure('remise en concurrence introuvable.');
    const offres: Json[] = [...(c.offres ?? [])];
    for (const o of asItems(args.offres)) {
      const { m, erreur } = findTitulaire(o.marche);
      if (!m) return failure(erreur!);
      const nouvelle = { marche_id: m.id, prix: o.prix ?? {}, delai_jours: o.delai_jours ?? null, remarques: text(o.remarques), declinee: !!o.declinee, recue_le: today() };
      const i = offres.findIndex(x => x.marche_id === m.id);
      if (i >= 0) offres[i] = { ...offres[i], ...nouvelle }; else offres.push(nouvelle);
    }
    const { res, json } = await request(`/api/accord-cadre-consultations/${encodeURIComponent(cid)}`, 'PUT', { offres });
    if (!res.ok) return failure(json?.error || `Enregistrement impossible (HTTP ${res.status}).`, json?.code ? { code: json.code } : {});
    return { response: { success: true, consultation: resume(json) }, summary: 'Offres enregistrées' };
  }
  if (action === 'consult_award') {
    const { m, erreur } = findTitulaire(args.marche);
    if (!m) return failure(erreur!);
    if (args.confirm !== true) return confirmation({ consultation_id: cid, titulaire_retenu: m.entreprise_nom, motif_choix: text(args.motif_choix) || undefined });
    const { res, json } = await request(`/api/accord-cadre-consultations/${encodeURIComponent(cid)}/attribuer`, 'POST', { marche_id: m.id, motif_choix: text(args.motif_choix), date_notification: text(args.date_notification) || undefined });
    if (!res.ok) return failure(json?.error || `Attribution impossible (HTTP ${res.status}).`);
    return { response: { success: true, subsequent: { id: json.subsequent?.id, numero: json.subsequent?.numero_subsequent, montant_ht: json.subsequent?.montant_ht }, record_url: recordUrl }, summary: `Marché subséquent attribué à ${m.entreprise_nom}` };
  }
  if (action === 'consult_abandon') {
    if (args.confirm !== true) return confirmation({ consultation_id: cid, motif: text(args.motif_choix) || undefined });
    const { res, json } = await request(`/api/accord-cadre-consultations/${encodeURIComponent(cid)}/abandonner`, 'POST', { motif: text(args.motif_choix) });
    if (!res.ok) return failure(json?.error || `Abandon impossible (HTTP ${res.status}).`);
    return { response: { success: true, consultation: resume(json) }, summary: 'Remise en concurrence abandonnée' };
  }
  return failure('action inconnue pour manage_accord_cadre.');
}

// ── Dispatch ─────────────────────────────────────────────────────────────────

export async function executeBusinessTool(baseUrl: string, auth: InternalAuth, name: string, args: Json): Promise<Result> {
  const request = makeRequest(baseUrl, auth);
  try {
    if (name === 'create_invoice_from_note') return await invoiceFromNote(request, args);
    if (name === 'manage_calendar') return await manageCalendar(request, args);
    if (name === 'manage_award_notices') return await manageAwardNotices(request, args);
    if (name === 'manage_stagiaires') return await manageStagiaires(request, args);
    const pid = text(args.project_id);
    if (!pid) return failure('project_id est requis.');
    switch (name) {
      case 'manage_situations': return await manageSituations(request, pid, args);
      case 'manage_accord_cadre': return await manageAccordCadre(request, pid, args);
      case 'manage_project_notices': return await manageNotices(request, pid, args);
      case 'manage_consultation': return await manageConsultation(request, pid, args);
      case 'manage_visas': return await manageVisas(request, pid, args);
      default: return failure(`Fonction inconnue : ${name}`);
    }
  } catch (e: any) {
    return failure(e?.message || 'Action impossible.');
  }
}
