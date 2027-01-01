import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  IconPlus, IconTrash, IconCheck, IconChevronRight, IconChevronLeft,
  IconFileText, IconBuilding, IconUsers, IconScale, IconTrophy,
  IconDownload, IconMessageDots, IconMail, IconAlertTriangle,
  IconClipboardList, IconCurrencyEuro, IconPercentage, IconStar,
  IconX, IconEdit, IconEye, IconSend, IconCircleCheck, IconSearch, IconArrowsExchange, IconAdjustments, IconGavel,
  IconChevronDown,
} from '@tabler/icons-react';
import { apiFetch, fetchJson } from '../lib/api';
import { useLectureGarantie } from '../hooks/useLectureGarantie';
import { cn } from '../lib/utils';
import type { Contact, ProjectLot } from '../types';
import type { Referentiels, CorpsEtat } from '../types/library';
import { useSettings } from '../hooks/useSettings';
import { generateRAO, generateRAODetaille, generateComparatifExcel } from '../lib/actAnalysisExport';
import {
  exportEntreprisesConsulteesToExcel, exportEntreprisesConsulteesToPDF, groupByLot,
  exportLotsToExcel, exportLotsToPDF,
} from '../lib/actExport';
import { EntrepriseAutocomplete } from './EntrepriseAutocomplete';
import ACTEntreprisesTable from './ACTEntreprisesTable';
import { completerEmailsContact, completerTelephoneContact, destinatairesEntreprise, todayIso } from '../lib/actEntreprises';
import { EntrepriseSearchDialog, type EntrepriseChoisie } from './EntrepriseSearchDialog';
import { EntrepriseAddForm, type NouvelleEntreprise } from './EntrepriseAddForm';
import { useQualifications } from '../hooks/useQualifications';
import { ContactModal } from './ContactModal';
import { isEntrepriseContact, CONTACT_CATEGORY_ENTREPRISE } from '../lib/contactCategories';
import NegociationPhase from './act/NegociationPhase';
import LignesOffreEditor from './act/LignesOffreEditor';
import { RemiseInput } from './act/negociationUi';
import TitulairesPanel from './act/TitulairesPanel';
import OffreRegularite from './act/OffreRegularite';
import PiecesOffrePanel from './act/PiecesOffrePanel';
import RecapitulatifPanel from './act/RecapitulatifPanel';
import RaoIndicesPanel from './act/RaoIndicesPanel';
import RelanceLotsPanel from './act/RelanceLotsPanel';
import SousCriteresEditor from './act/SousCriteresEditor';
import { aDejaVisite } from '../lib/actVisites';
import { controlerOffre } from '../lib/actDateLimite';
import { controlerTitulaire, codeVerdict, motifVerdict, type TitulaireListing } from '../lib/accordCadreTitulaires';
import { lireListingServeur } from '../lib/actJournalApi';
import { signaler, retirerSignalementAuto, aIrregulariteActive, irregularitesActives } from '../lib/actRegularite';
import RegularisationPanel from './act/RegularisationPanel';
import { lireRegularisations } from '../lib/actRegularisationsApi';
import { controlerCompletude, motifIncomplete } from '../lib/actCompletude';
import { brutDeOffre, libelleRemise, montantRemise, montantsAvecRemise, remiseActive, type RemiseCommerciale } from '../lib/remiseCommerciale';
import {
  montantAttribution, offresAuPrixCourant, trouverNegociation,
  type DonneesNegociation,
} from '../lib/actNegociation';
import { genererPVOuverture } from '../lib/actNegociationExport';
import MarcheDocumentsPanel, { type OperationMarche } from './act/MarcheDocumentsPanel';
import MarchesPhase from './act/MarchesPhase';
import AttributionDirecte from './act/AttributionDirecte';
import { useMiseEnPageExport } from './act/MiseEnPageExportDialog';
import { AnalyseLotDetail, AnalyseOffreDetail } from './act/AnalyseDetailEditors';
import { classerOffres } from '../lib/actNotation';
import type { AnalyseLot, AnalyseOffre } from '../lib/actAnalyseDetail';
import { attribuerSansOffre, estAttributionDirecte, retirerAttribution } from '../lib/attributionDirecte';
import { objetDuMarche, type ParametresMarche } from '../lib/actMarche';
import { useConsultationDepot } from '../hooks/useConsultationDepot';
import { marquageEnvoi } from '../lib/dceEnvoiGroupe';
import { entreprisesDeLaReponse, marquerDiffusee, questionsAReprendre, reponseDiffusable, type QuestionRecue } from '../lib/depotQuestions';
import DceEnvoiGroupeDialog from './act/DceEnvoiGroupeDialog';
import DceAdditifPanel from './act/DceAdditifPanel';
import DceEnvoiDocumentsPanel from './act/DceEnvoiDocumentsPanel';
import { marquerRevisionNotifiee, type DceRevision } from '../lib/dceRevisions';
import {
  ecartsQuantites, quantitesAcceptees, quantitesEntreprise, totalLotQuantites, type BaseQuantites,
} from '../lib/quantitesEntreprise';
import { quantitesApresReponses, type LotQuantitesAConfirmer, type ReponseQuantite } from '../lib/quantitesConfirmation';
import { totauxSaisisEntreprise } from '../lib/quantitesOffre';
import DepotsRecusPanel from './act/DepotsRecusPanel';
import OffresHorsPlateformePanel from './act/OffresHorsPlateformePanel';
import { getAccessToken } from '../lib/authToken';
import {
  ajouterOffresRecues, CATEGORIE_OFFRES_RECUES, classerOffreRecue, marquerOffreRecue, marquerOffresRecues, offresRecues, retirerOffreRecue, type OffreFichierRecu, type PieceRecue,
} from '../lib/offresRecues';
import { classerPiece } from '../lib/piecesOffreClassement';
import type { ContexteDocumentsRecus } from './pro/OffreImportDialog';
import DepotSettingsDialog from './act/DepotSettingsDialog';
import InviterDepotDialog from './act/InviterDepotDialog';
import OffrePostesDialog from './act/OffrePostesDialog';
import ComparatifPrixUnitaires, { type ChangementRattachement } from './act/ComparatifPrixUnitaires';
import { rattacherPoste } from '../lib/postesAjoutes';
import { OffreImportDialog } from './pro/OffreImportDialog';
import { useOffresDocument, type CibleDocument } from '../hooks/useOffresDocument';
import {
  aDesPrix, ajoutsEntreprise, chapitresDuLot, comparatifDepuisOffres, modeEffectif, prixEntreprise,
  type EntrepriseComparee, type ModeSaisie, type PrixSaisi,
} from '../lib/comparatifPrix';
import type { Lot as LotDocument, OffreDocument } from '../types/dpgf';
import { lignesIndices, type DocumentDce } from '../lib/dceIndices';
import DceMatrice from './act/DceMatrice';
import DceVersementPro from './act/DceVersementPro';
import { genererPiecesMarchePdf } from '../lib/marchePieces';
import { rattacherPieces, type SpecPieceDce } from '../lib/dceVersement';
import { partagerParRemise, type SaisieLot } from '../lib/actOffresRemises';

// ── Types ─────────────────────────────────────────────────────────────────────

interface DCEDocument {
  id: string;
  nom: string;
  type_doc: 'RC' | 'CCAP' | 'CCTP' | 'DPGF' | 'BPU' | 'DQE' | 'Plans' | 'Autre';
  tous_lots: boolean;
  lots_ids: string[];
  /** Documents de l'affaire joints à cette pièce (indice lu sur leur fiche). */
  document_ids?: string[];
  /**
   * Dossier partagé (zip, document ou lien externe) : accessible sur la page de dépôt de l'entreprise,
   * jamais joint au mail ni repris dans le tableau d'indices.
   */
  partage?: boolean;
  /** Liens externes (https) d'un dossier partagé. */
  liens_externes?: Array<{ libelle: string; url: string }>;
}

interface EntrepriseConsultee {
  id: string;
  contact_id?: string;
  nom: string;
  email?: string;
  emails_supplementaires?: string;
  lots_ids: string[];
  envoyer_dce: boolean;
  /** Codes de la nomenclature FFB (ref_corps_etat, Bibliothèque d'ouvrages) — une entreprise en couvre souvent plusieurs. */
  corps_etat_codes?: string[];
  dce_transmis_le?: string;
  relance_le?: string;
  offre_recue_le?: string;
  ne_repond_pas?: boolean;
  /** Offre remise en dehors d'ArchiOffice, déclarée à la main (menu de la pastille de statut). */
  offre_hors_archioffice?: boolean;
  visite_creneau_id?: string;
  visite_presence?: import('../lib/actVisites').PresenceVisite;
  /** Créneau cité dans le dernier message de convocation (ou d'envoi du DCE) et date de ce message. */
  visite_convoquee_creneau_id?: string;
  visite_convoquee_le?: string;
  /** Date du message « quantités à confirmer » (ouvre la confirmation sur la page de dépôt de l'entreprise). */
  quantites_demandees_le?: string;
  observation?: string;
}

interface CritereNotation {
  id: string;
  nom: string;
  poids: number;
  /** Barème en points d'un critère noté par offre (5 par défaut) ; la valeur technique est sur 100 (voir actNotation.ts). */
  points_max?: number;
  /** Sous-critères réglés par consultation (jamais codés en dur), voir src/lib/actSousCriteres.ts. */
  sous_criteres?: import('../lib/actSousCriteres').SousCritere[];
}

interface PieceAdmin {
  id: string;
  nom: string;
}

interface QuestionReponse {
  id: string;
  entreprise_id: string;
  entreprise_nom: string;
  question: string;
  date_question: string;
  reponse?: string;
  date_reponse?: string;
  publique: boolean;
  /** Question posée depuis la page de dépôt : objet, lot visé et origine. */
  objet?: string;
  lot_id?: string;
  source?: 'depot';
  /** Diffusion par mail d'une réponse publique : entreprises déjà destinataires et date du dernier envoi. */
  diffusee_a?: string[];
  diffusee_le?: string;
}

interface Offre extends AnalyseOffre {
  id: string;
  lot_id: string;
  entreprise_id: string;
  montant_base: number;
  note_technique: number;
  /** Points obtenus par critère (hors prix et valeur technique), de 0 à son barème (voir actNotation.ts). */
  notes_criteres?: Record<string, number>;
  /** Notes du mémoire par sous-critère (clé `critère:sous-critère`), hors bonus de visite, voir actSousCriteres.ts. */
  notes_sous_criteres?: Record<string, number>;
  conforme: boolean;
  motif_nc?: string;
  /** Signalements d'irrégularité (non titulaire, hors secteur, tardive...) ; `conforme` et `motif_nc` en sont synchronisés (actRegularite.ts). */
  irregularites?: import('../lib/actRegularite').Irregularite[];
  /** État de `conforme` / `motif_nc` avant le premier signalement, pour le rétablir quand tous sont levés. */
  avant_irregularite?: { conforme: boolean; motif_nc?: string };
  /** Pièces de l'offre avec leur horodatage (contrôle de la date limite, actDateLimite.ts). */
  pieces?: import('../lib/actDateLimite').PieceOffre[];
  /** Devis qui ne chiffre qu'une partie du lot (spécialiste en chape, par exemple) : jamais classé ni noté. */
  partielle?: boolean;
  /** Ce que couvre l'offre partielle, en clair (« Chape liquide uniquement »). */
  perimetre?: string;
  /**
   * Comment l'offre de ce lot a été saisie. « total » : montant_base est tapé.
   * « postes » : les prix unitaires sont dans les offres du document de
   * référence et montant_base en est déduit. Absent : voir modeEffectif.
   */
  mode_saisie?: ModeSaisie;
  /**
   * Remise commerciale consentie sur le prix de l'offre. `montant_base` reste LE prix final (celui que lisent le
   * classement, la négociation et l'attribution) ; `montant_brut` mémorise le prix avant remise, seulement quand une
   * remise s'applique (voir src/lib/remiseCommerciale.ts).
   */
  remise?: RemiseCommerciale;
  montant_brut?: number;
}

interface Attribution {
  lot_id: string;
  entreprise_id: string;
  montant: number;
  /** Entreprise désignée sans offre ni montant (voir src/lib/attributionDirecte.ts). */
  directe?: boolean;
}

interface ComparatifArticle {
  id: string;
  code: string;
  titre: string;
  unite?: string;
  quantite?: number;
  estimatif?: number;
  prix: Record<string, number>;
  is_section_header?: boolean;
  is_subtotal?: boolean;
  /** Entreprise qui a ajouté ce poste, absent du marché : la ligne est colorée. */
  ajoute_par?: string;
  /** Propositions d'entreprises rattachées à cet article (leur montant est déjà dans `prix`). */
  propositions?: { entrepriseId: string; entrepriseNom: string; designation: string; montant: number }[];
}

interface ComparatifLot {
  lot_id: string;
  articles: ComparatifArticle[];
}

interface Consultation extends DonneesNegociation {
  dce_documents: DCEDocument[];
  /** Additifs au DCE : pièces modifiées, motif, entreprises prévenues (jsonb). */
  dce_revisions?: DceRevision[];
  /** Base du total et du classement des offres « poste par poste » : quantités du MOE (sauf acceptées) ou de chaque entreprise. */
  base_quantites?: BaseQuantites;
  entreprises: EntrepriseConsultee[];
  creneaux_visite?: import('../lib/actVisites').CreneauVisite[];
  /** Lieu et consignes de la visite de site, cités dans le mail d'envoi du DCE. */
  visite_site?: import('../lib/actVisites').VisiteSite;
  criteres: CritereNotation[];
  pieces_admin: PieceAdmin[];
  questions: QuestionReponse[];
  /** Fin des questions des entreprises (page de dépôt) : au-delà, elles sont refusées. */
  date_limite_questions?: string;
  offres: Offre[];
  attributions: Attribution[];
  comparatif: ComparatifLot[];
  /** Réglages des documents du marché (RC, CCAP, acte d'engagement). */
  marche?: ParametresMarche;
  /** Document dont les articles et l'estimation servent à comparer les offres (DPGF par défaut). */
  document_reference?: CibleDocument;
  /** Pièces d'offre remises hors plateforme (PDF, contenu d'un ZIP), rangées dans les documents de l'affaire. */
  offres_recues_fichiers?: OffreFichierRecu[];
  /** Négociations à mener, propositions de la maîtrise d'œuvre et de la commission, par lot (version détaillée du RAO). */
  analyses_lots?: Record<string, AnalyseLot>;
  /** Listing des titulaires de l'accord-cadre (table accord_cadre_listings) et secteur de la consultation (« LN10 »). */
  accord_cadre_listing_id?: string;
  secteur?: string;
}

type Phase = 'preparation' | 'criteres' | 'portail' | 'collecte' | 'negociation' | 'analyse' | 'marches';

const PHASES: { id: Phase; label: string; short: string; icon: React.ElementType }[] = [
  { id: 'preparation', label: 'Préparation de la consultation', short: 'Préparation', icon: IconFileText },
  { id: 'criteres', label: 'Critères d\'analyse', short: 'Critères', icon: IconScale },
  { id: 'portail', label: 'Portail entreprises / Q&R', short: 'Q & R', icon: IconMessageDots },
  { id: 'collecte', label: 'Collecte des offres', short: 'Offres', icon: IconCurrencyEuro },
  { id: 'negociation', label: 'Négociation des offres', short: 'Négociation', icon: IconArrowsExchange },
  { id: 'analyse', label: 'Analyse & Attribution', short: 'Attribution', icon: IconTrophy },
  { id: 'marches', label: 'Marchés de travaux', short: 'Marchés', icon: IconGavel },
];

const TYPE_DOC_LABELS: Record<string, string> = {
  RC: 'Règlement de la Consultation',
  CCAP: 'CCAP',
  CCTP: 'CCTP',
  DPGF: 'DPGF',
  BPU: 'BPU — Bordereau de Prix Unitaires',
  DQE: 'DQE — Détail Quantitatif Estimatif',
  Plans: 'Plans',
  Autre: 'Autre document',
};

/** Identifiant de « ligne » donné à la création d'une fiche lancée depuis le formulaire d'ajout. */
const NOUVELLE_LIGNE = '__nouvelle__';

/** Délai entre la dernière modification et l'enregistrement automatique. */
const AUTOSAVE_DELAY_MS = 1200;
const AUTOSAVE_RETRY_MS = 5000;

const EMPTY_CONSULTATION: Consultation = {
  dce_documents: [],
  entreprises: [],
  criteres: [
    { id: 'prix', nom: 'Prix (offre financière)', poids: 60 },
    { id: 'tech', nom: 'Valeur technique (mémoire)', poids: 40 },
  ],
  pieces_admin: [
    { id: 'kbis', nom: 'Extrait Kbis ou équivalent' },
    { id: 'dc1', nom: 'DC1 — Lettre de candidature' },
    { id: 'dc2', nom: 'DC2 — Déclaration du candidat' },
    { id: 'assurance', nom: 'Attestation assurance décennale' },
    { id: 'urssaf', nom: 'Attestation de vigilance URSSAF' },
  ],
  questions: [],
  offres: [],
  attributions: [],
  comparatif: [],
};

function fmt(n?: number) {
  if (n == null) return '—';
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n);
}

// ── Main Component ─────────────────────────────────────────────────────────────

interface ACTModuleProps {
  projectId: string;
  projectName: string;
  /** Photo du projet, imprimée sur la page de garde du CCTP et du DPGF des marchés. */
  projectImageUrl?: string;
  lots: ProjectLot[];
  contacts: Contact[];
  /** Données de l'affaire reprises dans les documents du marché. */
  operation?: Omit<OperationMarche, 'nom'>;
  /** Maître d'ouvrage public : une attribution sans offre est alors signalée par un avertissement. */
  isPublicClient?: boolean;
}

export default function ACTModule({ projectId, projectName, projectImageUrl, lots: lotsDuProjet, contacts, operation, isPublicClient }: ACTModuleProps) {
  const { t } = useTranslation();
  // Les lots s'affichent toujours par numéro (01, 02, 10...), quel que soit l'ordre de la liste reçue.
  const lots = useMemo(
    () => [...lotsDuProjet].sort((a, b) =>
      String(a.lot_number ?? '').localeCompare(String(b.lot_number ?? ''), 'fr', { numeric: true })
      || String(a.lot_title ?? '').localeCompare(String(b.lot_title ?? ''), 'fr')),
    [lotsDuProjet],
  );
  const [phase, setPhase] = useState<Phase>('preparation');
  const [consultation, setConsultation] = useState<Consultation>(EMPTY_CONSULTATION);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  // Enregistrement automatique : rien n'est écrit avant que la LECTURE ait réussi (`useLectureGarantie`, plus bas :
  // `loaded` n'est vrai qu'alors). Une lecture en échec ne pose JAMAIS la consultation vide par défaut comme si elle
  // avait été lue : c'est ce qui a effacé la consultation SELIA le 11/12/2026. Un échec d'ÉCRITURE relance une
  // tentative plus tard, sauf un refus du serveur (conflit, vidage), qui demande un choix à la personne.
  /** `stale` : la consultation a changé ailleurs depuis sa lecture ; `empty` : l'envoi viderait une consultation non vide. */
  const [blocage, setBlocage] = useState<null | 'stale' | 'empty'>(null);
  /** `updated_at` lu avec la consultation : l'écriture n'a lieu que si la ligne n'a pas changé depuis. */
  const baseUpdatedAt = useRef<string | null>(null);
  /** Question dont la réponse publique est en cours de diffusion par mail. */
  const [diffusionPour, setDiffusionPour] = useState<string | null>(null);
  /** Fenêtre « demander la confirmation des quantités » ouverte. */
  const [confirmationQuantites, setConfirmationQuantites] = useState(false);
  /** Réponses des entreprises aux quantités à confirmer (page de dépôt). */
  const [reponsesQuantites, setReponsesQuantites] = useState<Array<ReponseQuantite & { entrepriseId: string }>>([]);
  const [saveError, setSaveError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const editVersion = useRef(0);
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  const { settings } = useSettings();
  const [corpsEtat, setCorpsEtat] = useState<CorpsEtat[]>([]);

  useEffect(() => {
    fetchJson<Referentiels>('/api/referentiels')
      .then(r => setCorpsEtat(r.corpsEtat || []))
      .catch(() => { /* le classement par corps d'état reste facultatif */ });
  }, []);

  // Contacts créés ou modifiés (corps d'état) depuis ce module : superposés à
  // la liste reçue du parent, qui ne se resynchronise pas toute seule tant que
  // la fiche projet n'est pas rechargée.
  const [extraContacts, setExtraContacts] = useState<Contact[]>([]);
  const allContacts = useMemo(() => {
    const byId = new Map(contacts.map(c => [c.id, c]));
    for (const c of extraContacts) byId.set(c.id, { ...byId.get(c.id), ...c });
    return [...byId.values()];
  }, [contacts, extraContacts]);
  const entrepriseContacts = useMemo(() => allContacts.filter(isEntrepriseContact), [allContacts]);

  const { parContactId: qualificationsParContact, reload: rechargerQualifications } = useQualifications();

  // Espace de dépôt des offres : lecture de l'éligibilité et des remises reçues,
  // invitation d'une entreprise (lien personnel) et réglages de la consultation.
  const depot = useConsultationDepot(projectId);
  const [inviterPour, setInviterPour] = useState<string | null>(null);
  const [reglagesDepotOuverts, setReglagesDepotOuverts] = useState(false);
  const [rechercheOuverte, setRechercheOuverte] = useState(false);
  // Formulaire d'ajout au-dessus du tableau, et ligne à mettre en avant une fois classée.
  const [ajoutOuvert, setAjoutOuvert] = useState(false);
  const [ficheCreee, setFicheCreee] = useState<Contact | null>(null);
  const [miseEnAvant, setMiseEnAvant] = useState<{ id: string; n: number } | null>(null);

  // Nouvelle fiche entreprise à créer depuis la saisie de la consultation.
  const [contactModalFor, setContactModalFor] = useState<{ rowId: string; name: string } | null>(null);
  // Entreprise manquante créée depuis l'attribution directe d'un lot.
  const [creationPourLot, setCreationPourLot] = useState<{ lotId: string; name: string } | null>(null);

  /** Codes FFB déjà déclarés sur la fiche contact, pour préremplir la consultation à la sélection. */
  const corpsEtatCodesFromContact = useCallback((contact: Contact): string[] => {
    const libelles = new Set((contact.corps_etat || []).map(l => l.trim().toLowerCase()));
    return corpsEtat.filter(ce => libelles.has(ce.libelle.trim().toLowerCase())).map(ce => ce.code);
  }, [corpsEtat]);

  /**
   * Répercute la sélection de corps d'état de cette consultation sur la fiche
   * contact — sans jamais toucher aux étiquettes qui ne viennent pas de la
   * nomenclature FFB (des tags libres saisis ailleurs sur ce même champ).
   */
  const syncCorpsEtatToContact = useCallback(async (contactId: string, codes: string[]) => {
    const contact = allContacts.find(c => c.id === contactId);
    if (!contact) return;
    const ffbLibelles = new Set(corpsEtat.map(ce => ce.libelle));
    const autresTags = (contact.corps_etat || []).filter(tag => !ffbLibelles.has(tag));
    const selectedLibelles = codes.map(code => corpsEtat.find(ce => ce.code === code)?.libelle).filter((l): l is string => !!l);
    const next = [...autresTags, ...selectedLibelles];
    const unchanged = next.length === (contact.corps_etat || []).length && next.every(l => (contact.corps_etat || []).includes(l));
    if (unchanged) return;
    try {
      await apiFetch(`/api/contacts/${contactId}`, { method: 'PUT', body: JSON.stringify({ corps_etat: next }) });
      setExtraContacts(prev => [...prev.filter(c => c.id !== contactId), { ...contact, corps_etat: next }]);
    } catch (err) { console.error('Échec de la synchronisation du corps d\'état vers le contact:', err); }
  }, [allContacts, corpsEtat]);

  // Lignes dont la fiche est en cours de création : évite deux fiches si l'on quitte deux champs d'affilée.
  const fichesEnCreation = useRef(new Set<string>());

  /**
   * Reporte sur la fiche contact les adresses saisies sur la ligne (e-mail et autres adresses) :
   * une adresse corrigée remplace l'ancienne, les nouvelles complètent les champs vides.
   * Une ligne sans fiche en reçoit une : celle d'une entreprise déjà connue (même adresse,
   * puis même nom) est reprise, sinon une fiche « Entreprise » est créée.
   */
  const syncEmailsToContact = useCallback(async (e: EntrepriseConsultee, avant: string[]) => {
    const adresses = destinatairesEntreprise(e);
    if (!e.contact_id) {
      const nom = (e.nom || '').trim();
      if (!nom || adresses.length === 0 || fichesEnCreation.current.has(e.id)) return;
      const cle = (a?: string | null) => (a ?? '').trim().toLowerCase();
      const connue = entrepriseContacts.find(c =>
        [c.email, c.email_work, c.email_home, c.email_other].some(a => cle(a) && adresses.some(x => cle(x) === cle(a))))
        ?? entrepriseContacts.find(c => cle(c.company_name) === cle(nom));
      if (connue) {
        updateEntreprise(e.id, { contact_id: connue.id, corps_etat_codes: e.corps_etat_codes?.length ? e.corps_etat_codes : corpsEtatCodesFromContact(connue) });
        const patch = completerEmailsContact(connue, e);
        if (patch) {
          try {
            await apiFetch(`/api/contacts/${connue.id}`, { method: 'PUT', body: JSON.stringify(patch) });
            setExtraContacts(prev => [...prev.filter(c => c.id !== connue.id), { ...connue, ...patch }]);
          } catch (err) { console.error('Échec de la synchronisation des adresses vers le contact:', err); }
        }
        return;
      }
      fichesEnCreation.current.add(e.id);
      try {
        const id = crypto.randomUUID();
        const emails = completerEmailsContact({}, e) ?? {};
        const corps = (e.corps_etat_codes || []).map(code => corpsEtat.find(ce => ce.code === code)?.libelle).filter((l): l is string => !!l);
        const fiche = {
          id, first_name: '', last_name: '', company_name: nom, category: CONTACT_CATEGORY_ENTREPRISE,
          ...emails, ...(corps.length > 0 ? { corps_etat: corps } : {}),
        };
        await apiFetch('/api/contacts', { method: 'POST', body: JSON.stringify(fiche) });
        setExtraContacts(prev => [...prev, { ...fiche, email: emails.email || emails.email_work || '', phone: '' } as unknown as Contact]);
        updateEntreprise(e.id, { contact_id: id });
      } catch (err) {
        console.error('Échec de la création de la fiche entreprise:', err);
      } finally {
        fichesEnCreation.current.delete(e.id);
      }
      return;
    }
    const contact = allContacts.find(c => c.id === e.contact_id);
    if (!contact) return;
    const patch = completerEmailsContact(contact, e, avant);
    if (!patch) return;
    try {
      await apiFetch(`/api/contacts/${contact.id}`, { method: 'PUT', body: JSON.stringify(patch) });
      setExtraContacts(prev => [...prev.filter(c => c.id !== contact.id), { ...contact, ...patch }]);
    } catch (err) { console.error('Échec de la synchronisation des adresses vers le contact:', err); }
  }, [allContacts, entrepriseContacts, corpsEtat, corpsEtatCodesFromContact]);

  /** Reporte sur la fiche contact le numéro saisi sur la ligne (voir completerTelephoneContact). */
  const syncTelephoneToContact = useCallback(async (e: EntrepriseConsultee, numero: string) => {
    const contact = allContacts.find(c => c.id === e.contact_id);
    if (!contact) return;
    const patch = completerTelephoneContact(contact, numero);
    if (!patch) return;
    try {
      await apiFetch(`/api/contacts/${contact.id}`, { method: 'PUT', body: JSON.stringify(patch) });
      setExtraContacts(prev => [...prev.filter(c => c.id !== contact.id), { ...contact, ...patch }]);
    } catch (err) { console.error('Échec de la synchronisation du téléphone vers le contact:', err); }
  }, [allContacts]);

  // Q&R form
  const [showQRForm, setShowQRForm] = useState(false);
  const [qrForm, setQrForm] = useState({ entreprise_id: '', question: '', reponse: '', publique: false });
  const [repondreId, setRepondreId] = useState<string | null>(null);

  // Lignes « options / variantes » dépliées dans la collecte (clé lot:entreprise).
  // Blocs « par lot » de la collecte repliés (les lots sont dépliés par défaut).
  const [lotsReplies, setLotsReplies] = useState<Set<string>>(new Set());
  const basculerLot = (lotId: string) => setLotsReplies(prev => {
    const n = new Set(prev);
    if (n.has(lotId)) n.delete(lotId); else n.add(lotId);
    return n;
  });
  // Lots de la collecte où l'on affiche aussi les entreprises consultées qui n'ont pas remis d'offre.
  const [lotsTousConsultes, setLotsTousConsultes] = useState<Set<string>>(new Set());
  const basculerTousConsultes = (lotId: string) => setLotsTousConsultes(prev => {
    const n = new Set(prev);
    if (n.has(lotId)) n.delete(lotId); else n.add(lotId);
    return n;
  });
  const [lignesOuvertes, setLignesOuvertes] = useState<Set<string>>(new Set());
  const basculerLignes = (cle: string) => setLignesOuvertes(prev => {
    const n = new Set(prev);
    if (n.has(cle)) n.delete(cle); else n.add(cle);
    return n;
  });

  // Comparatif
  const [showComparatif, setShowComparatif] = useState(false);
  const [expandedComparatifLots, setExpandedComparatifLots] = useState<Set<string>>(new Set());

  // ── Load ──────────────────────────────────────────────────────────────────

  const lire = useCallback(() => apiFetch<any>(`/api/projects/${projectId}/act`), [projectId]);
  const lecture = useLectureGarantie<any>(lire, data => {
    baseUpdatedAt.current = typeof data?.updated_at === 'string' ? data.updated_at : null;
    if (data?.consultation && Object.keys(data.consultation).length > 0) {
      // Une consultation enregistrée avant le passage à plusieurs corps
      // d'état par entreprise ne porte que l'ancien champ singulier : migré
      // à la lecture plutôt que perdu, jamais réécrit tant que rien d'autre
      // ne change (l'enregistrement suivant l'actera).
      const entreprises = (data.consultation.entreprises || []).map((e: any) =>
        e.corps_etat_codes ? e : { ...e, corps_etat_codes: e.corps_etat_code ? [e.corps_etat_code] : [] }
      );
      setConsultation({ ...EMPTY_CONSULTATION, ...data.consultation, entreprises });
    }
    if (data?.act_phase) setPhase(data.act_phase as Phase);
  });
  /** Vrai seulement après une lecture RÉUSSIE (ou une première ouverture : ligne absente) : la condition pour écrire. */
  const loaded = lecture.pret;

  // Questions posées par les entreprises depuis la page de dépôt : reprises dans la consultation, où la
  // réponse est saisie. Comparées par identifiant, donc rejouables sans doublon ; reprises aussi au retour
  // sur l'onglet, une question pouvant arriver pendant que l'écran est ouvert.
  useEffect(() => {
    if (!loaded) return;
    let vivant = true;
    const reprendre = async () => {
      try {
        const recues = await apiFetch<QuestionRecue[]>(`/api/projects/${projectId}/depot/questions`);
        if (!vivant || !Array.isArray(recues)) return;
        setConsultation(prev => {
          const nouvelles = questionsAReprendre(prev.questions, recues);
          if (nouvelles.length === 0) return prev;
          editVersion.current += 1;
          setDirty(true);
          return { ...prev, questions: [...prev.questions, ...nouvelles] };
        });
      } catch { /* boîte de réception indisponible : rien à reprendre */ }
    };
    void reprendre();
    window.addEventListener('focus', reprendre);
    return () => { vivant = false; window.removeEventListener('focus', reprendre); };
  }, [loaded, projectId]);

  const save = useCallback((c: Consultation, p: Phase, opts?: { confirmEmpty?: boolean }): Promise<void> => {
    // Les écritures partent l'une après l'autre : deux requêtes en vol
    // pourraient sinon se doubler, et la plus ancienne gagner.
    const version = editVersion.current;
    const run = async () => {
      // Garde ultime : rien ne s'écrit tant que la lecture n'a pas réussi, ni tant qu'un refus du serveur attend un choix.
      if (!lectureReussie.current || (blocageRef.current && !opts?.confirmEmpty)) return;
      setSaving(true);
      try {
        const ecrit = await apiFetch<any>(`/api/projects/${projectId}/act${opts?.confirmEmpty ? '?confirmEmpty=1' : ''}`, {
          method: 'PUT',
          body: JSON.stringify({ consultation: c, act_phase: p, base_updated_at: baseUpdatedAt.current ?? undefined }),
          // Une requête qui ne répond jamais finit en échec (nouvel essai), au lieu de bloquer la chaîne d'écritures.
          signal: AbortSignal.timeout(30_000),
        });
        if (typeof ecrit?.updated_at === 'string') baseUpdatedAt.current = ecrit.updated_at;
        setSaveError(false);
        setBlocage(null);
        // Une modification faite pendant l'écriture reste à enregistrer.
        if (editVersion.current === version) setDirty(false);
      } catch (e: any) {
        console.error(e);
        const code = (e as { code?: string } | null)?.code;
        if (code === 'DOC_STALE') { setBlocage('stale'); setSaveError(true); }
        else if (code === 'EMPTY_REPLACE_REFUSED') { setBlocage('empty'); setSaveError(true); }
        else {
          setSaveError(true);
          setTimeout(() => setRetryTick(t => t + 1), AUTOSAVE_RETRY_MS);
        }
      } finally { setSaving(false); }
    };
    saveChain.current = saveChain.current.then(run, run);
    return saveChain.current;
  }, [projectId]);

  const update = (c: Consultation) => {
    editVersion.current += 1;
    setConsultation(c);
    setDirty(true);
  };

  // ── Contrôle des titulaires : listing de l'accord-cadre lu depuis le serveur ─────────────────────────────────
  const [listingTitulaires, setListingTitulaires] = useState<TitulaireListing[] | null>(null);
  const listingId = consultation.accord_cadre_listing_id;
  useEffect(() => {
    if (!listingId) { setListingTitulaires(null); return; }
    let annule = false;
    lireListingServeur(listingId)
      .then(d => { if (!annule) setListingTitulaires(d.titulaires.map(t => ({ ...t }))); })
      // Listing illisible : aucun contrôle (jamais de signalement posé sur une lecture en échec).
      .catch(() => { if (!annule) setListingTitulaires(null); });
    return () => { annule = true; };
  }, [listingId]);

  // Pose ou retire les signalements AUTOMATIQUES (non titulaire, hors secteur) des offres chiffrées. Un signalement levé
  // par écrit n'est jamais reposé. Idempotent : n'écrit que si une offre change.
  useEffect(() => {
    if (!loaded || !listingTitulaires) return;
    let change = false;
    const offres = consultation.offres.map(o => {
      if (!(o.montant_base > 0)) return o;
      const ent = consultation.entreprises.find(e => e.id === o.entreprise_id);
      const lot = lots.find(l => l.id === o.lot_id);
      if (!ent || !lot) return o;
      const siret = contacts.find(c => c.id === ent.contact_id)?.siret;
      const v = controlerTitulaire({ listing: listingTitulaires, entreprise: { nom: ent.nom, siret }, lot: String(lot.lot_number ?? lot.lot_title ?? ''), secteur: consultation.secteur });
      const code = codeVerdict(v);
      let n: Offre = o;
      for (const autre of ['non_titulaire', 'hors_secteur'] as const) if (autre !== code) n = retirerSignalementAuto(n, autre);
      if (code) {
        const motif = motifVerdict(v, { lotLibelle: `lot ${lot.lot_number}`, secteur: consultation.secteur });
        if (motif) n = signaler(n, { code, motif, source: 'auto' });
      }
      if (JSON.stringify([n.irregularites, n.conforme, n.motif_nc]) !== JSON.stringify([o.irregularites, o.conforme, o.motif_nc])) change = true;
      return n;
    });
    if (change) update({ ...consultation, offres });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, listingTitulaires, consultation.offres, consultation.entreprises, consultation.secteur, lots, contacts]);

  // Pièces hors délai : signalement AUTOMATIQUE « tardive » tant qu'une pièce reste bloquée (sans décision d'acceptation
  // motivée), retiré quand la cause disparaît. Une date limite absente ne bloque jamais.
  useEffect(() => {
    if (!loaded) return;
    const limite = { date: consultation.marche?.rc_date_limite, heure: consultation.marche?.rc_heure_limite };
    let change = false;
    const offres = consultation.offres.map(o => {
      if (!o.pieces?.length && !o.irregularites?.some(i => i.code === 'tardive')) return o;
      const { signalement } = controlerOffre(o.pieces, limite);
      const n: Offre = signalement ? signaler(o, signalement) : retirerSignalementAuto(o, 'tardive');
      if (JSON.stringify([n.irregularites, n.conforme, n.motif_nc]) !== JSON.stringify([o.irregularites, o.conforme, o.motif_nc])) change = true;
      return n;
    });
    if (change) update({ ...consultation, offres });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, consultation.offres, consultation.marche?.rc_date_limite, consultation.marche?.rc_heure_limite]);

  // Enregistrement automatique, quelques instants après la dernière modification :
  // ajouter une entreprise ou changer un lot n'exige plus d'appuyer sur « Sauvegarder ».
  useEffect(() => {
    if (!dirty || !loaded || blocage) return;
    const timer = setTimeout(() => { void save(consultation, phase); }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [consultation, phase, dirty, loaded, blocage, retryTick, save]);

  // Fermer ou recharger la page avec une saisie non envoyée (délai de 1,2 s, ou échec en cours de nouvel
  // essai) : confirmation du navigateur. Le démontage ci-dessous ne s'exécute pas sur un rechargement.
  useEffect(() => {
    if (!dirty && !saveError) return;
    const avertir = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', avertir);
    return () => window.removeEventListener('beforeunload', avertir);
  }, [dirty, saveError]);

  // Quitter l'onglet avant l'échéance du délai ne perd pas la dernière saisie.
  const latest = useRef({ consultation, phase, dirty, loaded, blocage, save });
  latest.current = { consultation, phase, dirty, loaded, blocage, save };
  // Lus par `save` (garde ultime) : la lecture réussie et le blocage en cours, sans fermeture périmée.
  const lectureReussie = useRef(false);
  lectureReussie.current = loaded;
  const blocageRef = useRef<null | 'stale' | 'empty'>(null);
  blocageRef.current = blocage;
  useEffect(() => () => {
    const { consultation: c, phase: p, dirty: d, loaded: l, blocage: b, save: doSave } = latest.current;
    if (d && l && !b) void doSave(c, p);
  }, []);

  const updateEntreprise = (id: string, patch: Partial<EntrepriseConsultee>) => {
    update({ ...consultation, entreprises: consultation.entreprises.map(e => e.id === id ? { ...e, ...patch } : e) });
  };

  // Attribution directe (sans offre ni montant) : l'entreprise est posée sur le lot du projet
  // d'abord, d'où le chantier la lit ; la consultation n'est modifiée qu'ensuite, pour qu'un
  // échec n'en laisse pas une moitié.
  const [directeEnCours, setDirecteEnCours] = useState<string | null>(null);
  const [directeErreurs, setDirecteErreurs] = useState<Record<string, string>>({});
  const poserEntrepriseDuLot = async (lotId: string, contactId: string | null) => {
    setDirecteEnCours(lotId);
    setDirecteErreurs(prev => { const { [lotId]: _ancienne, ...reste } = prev; return reste; });
    try {
      await apiFetch(`/api/lots/${encodeURIComponent(lotId)}`, { method: 'PUT', body: JSON.stringify({ contact_id: contactId }) });
      return true;
    } catch (e: any) {
      setDirecteErreurs(prev => ({ ...prev, [lotId]: e?.message || 'Impossible d\'enregistrer l\'entreprise sur le lot.' }));
      return false;
    } finally {
      setDirecteEnCours(null);
    }
  };
  const attribuerDirectement = async (lotId: string, contact: Contact) => {
    if (!(await poserEntrepriseDuLot(lotId, contact.id))) return;
    const r = attribuerSansOffre(consultation, lotId, contact, () => crypto.randomUUID());
    update({ ...consultation, attributions: r.attributions, entreprises: r.entreprises });
  };
  const retirerAttributionDirecte = async (lotId: string) => {
    if (!(await poserEntrepriseDuLot(lotId, null))) return;
    update({ ...consultation, attributions: retirerAttribution(consultation.attributions, lotId) });
  };

  const patchNegociation = (patch: Partial<DonneesNegociation>) => update({ ...consultation, ...patch });

  /** Pièces manquantes : marque non conformes les offres de l'entreprise, avec ce motif (geste explicite de l'architecte). */
  const marquerNonConforme = (entrepriseId: string, motif: string) => {
    update({
      ...consultation,
      offres: consultation.offres.map(o => (o.entreprise_id === entrepriseId ? { ...o, conforme: false, motif_nc: motif } : o)),
    });
  };

  const changeCorpsEtat = (e: EntrepriseConsultee, next: string[]) => {
    updateEntreprise(e.id, { corps_etat_codes: next });
    if (e.contact_id) void syncCorpsEtatToContact(e.contact_id, next);
  };

  /**
   * Ajoute l'entreprise du formulaire. Une fiche déjà consultée n'est pas
   * dupliquée : les lots choisis s'ajoutent à sa ligne. La ligne se classe
   * d'elle-même sous son lot (le tableau est regroupé par lot), et on la met en
   * avant pour qu'on la voie arriver.
   */
  const enregistrerNouvelleEntreprise = (v: NouvelleEntreprise, continuer: boolean) => {
    const existante = consultation.entreprises.find(e => e.contact_id === v.contact_id);
    const id = existante?.id ?? crypto.randomUUID();
    const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
    const codes = union(existante?.corps_etat_codes, v.corps_etat_codes);
    const ligne: EntrepriseConsultee = existante
      ? {
          ...existante,
          email: existante.email || v.email,
          lots_ids: union(existante.lots_ids, v.lots_ids),
          corps_etat_codes: codes,
          dce_transmis_le: existante.dce_transmis_le || v.dce_transmis_le,
          relance_le: existante.relance_le || v.relance_le,
          offre_recue_le: existante.offre_recue_le || v.offre_recue_le,
        }
      : {
          id, contact_id: v.contact_id, nom: v.nom, email: v.email, lots_ids: v.lots_ids,
          envoyer_dce: v.envoyer_dce, corps_etat_codes: v.corps_etat_codes,
          dce_transmis_le: v.dce_transmis_le, relance_le: v.relance_le, offre_recue_le: v.offre_recue_le,
        };
    update({
      ...consultation,
      entreprises: existante
        ? consultation.entreprises.map(e => (e.id === id ? ligne : e))
        : [...consultation.entreprises, ligne],
    });
    if (v.corps_etat_codes.length > 0) void syncCorpsEtatToContact(v.contact_id, codes);
    setMiseEnAvant({ id, n: Date.now() });
    if (!continuer) setAjoutOuvert(false);
  };

  /** Une entreprise choisie dans la recherche rejoint la consultation, éventuellement sur un lot. */
  const ajouterDepuisRecherche = (choix: EntrepriseChoisie) => {
    if (consultation.entreprises.some(e => e.contact_id === choix.contactId)) return;
    const fiche = {
      id: choix.contactId, first_name: '', last_name: '', company_name: choix.nom,
      category: CONTACT_CATEGORY_ENTREPRISE, siret: choix.siret,
    } as unknown as Contact;
    setExtraContacts(prev => [...prev.filter(c => c.id !== choix.contactId), fiche]);
    update({
      ...consultation,
      entreprises: [...consultation.entreprises, {
        id: crypto.randomUUID(), contact_id: choix.contactId, nom: choix.nom, email: choix.email,
        lots_ids: choix.lotId ? [choix.lotId] : [], envoyer_dce: true, corps_etat_codes: [],
      }],
    });
  };

  const corpsEtatOptions = useMemo(
    () => corpsEtat.map(ce => ({ value: ce.code, label: ce.libelle })),
    [corpsEtat],
  );
  const lotOptions = useMemo(
    () => lots.map(l => ({ value: l.id, label: `Lot ${l.lot_number} — ${l.lot_title}`, shortLabel: `Lot ${l.lot_number}` })),
    [lots],
  );

  // Les dossiers partagés (zip, liens) n'entrent ni dans les pièces jointes du mail ni dans le tableau d'indices.
  const dcePieces = useMemo(
    () => consultation.dce_documents.filter(d => !d.partage).map(d => ({
      id: d.id,
      libelle: d.nom || TYPE_DOC_LABELS[d.type_doc] || d.type_doc,
      tous_lots: d.tous_lots,
      lots_ids: d.lots_ids,
      document_ids: d.document_ids ?? [],
      type_doc: d.type_doc,
    })),
    [consultation.dce_documents],
  );
  const dcePartages = useMemo(
    () => consultation.dce_documents.filter(d => d.partage).map(d => ({
      id: d.id,
      libelle: d.nom,
      tous_lots: d.tous_lots,
      lots_ids: d.lots_ids,
      document_ids: d.document_ids ?? [],
      liens_externes: d.liens_externes ?? [],
    })),
    [consultation.dce_documents],
  );

  /** Crée la pièce d'un dossier partagé pour les lots de l'entreprise (vide : tous les lots). */
  const ajouterPartage = (partage: { libelle: string; documentId?: string; url?: string }, lotsIds: string[]): string => {
    const id = crypto.randomUUID();
    const piece: DCEDocument = {
      id, nom: partage.libelle, type_doc: 'Autre', partage: true,
      tous_lots: lotsIds.length === 0, lots_ids: lotsIds,
      document_ids: partage.documentId ? [partage.documentId] : [],
      liens_externes: partage.url ? [{ libelle: partage.libelle, url: partage.url }] : [],
    };
    update({ ...consultation, dce_documents: [...consultation.dce_documents, piece] });
    return id;
  };
  const retirerPartage = (id: string) => {
    update({ ...consultation, dce_documents: consultation.dce_documents.filter(d => d.id !== id) });
  };

  // Documents de l'affaire proposés pour composer le DCE. Un échec de lecture
  // laisse la liste vide : les pièces restent des intitulés, comme avant.
  const [documentsAffaire, setDocumentsAffaire] = useState<DocumentDce[]>([]);
  const [docsVersion, setDocsVersion] = useState(0);
  useEffect(() => {
    let vivant = true;
    apiFetch<DocumentDce[]>(`/api/documents?project_id=${encodeURIComponent(projectId)}`)
      .then(d => { if (vivant) setDocumentsAffaire(Array.isArray(d) ? d : []); })
      .catch(() => {});
    return () => { vivant = false; };
  }, [projectId, docsVersion]);

  /** Rattache les documents versés au DCE à leur pièce (créée si besoin) et rafraîchit la liste des documents. */
  const verserAuDce = (versements: Array<{ spec: SpecPieceDce; documentId: string }>) => {
    update({ ...consultation, dce_documents: rattacherPieces(consultation.dce_documents, versements) });
    setDocsVersion(v => v + 1);
  };

  const telechargerTableauIndices = async () => {
    const { genererTableauIndicesPdf } = await import('../lib/dceIndicesPdf');
    const fichier = await genererTableauIndicesPdf({ projectName, lignes: lignesIndices(dcePieces, documentsAffaire) });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(fichier);
    a.download = fichier.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  // ── Offres poste par poste (document de référence : DPGF ou bordereau) ─────
  // Les offres des entreprises restent dans leur colonne séparée du document ;
  // l'ACT les saisit, les importe et les compare. Une offre « poste par poste »
  // ne porte pas de montant saisi : montant_base en est déduit à chaque écriture.
  const cibleDocument: CibleDocument = consultation.document_reference ?? 'dpgf';
  const docs = useOffresDocument(projectId, cibleDocument);
  const lotsDocument = useMemo<LotDocument[]>(() => docs.document?.lots ?? [], [docs.document]);
  const libelleDocument = cibleDocument === 'dpgf' ? 'DPGF' : 'bordereau';
  const autreCible: CibleDocument = cibleDocument === 'dpgf' ? 'bpu' : 'dpgf';
  const libelleAutre = autreCible === 'dpgf' ? 'DPGF' : 'bordereau';
  // L'autre document existe-t-il pour cette affaire ? (null : inconnu). Sans lui, on ne propose pas d'y basculer.
  const [autreExiste, setAutreExiste] = useState<boolean | null>(null);
  useEffect(() => {
    let annule = false;
    setAutreExiste(null);
    apiFetch<any>(`/api/projects/${projectId}/${autreCible}`)
      .then(r => { if (!annule) setAutreExiste(!!(autreCible === 'dpgf' ? r?.lots?.length : r?.document?.lots?.length)); })
      .catch(() => { if (!annule) setAutreExiste(null); });
    return () => { annule = true; };
  }, [projectId, autreCible]);
  // Pourquoi la saisie poste par poste est indisponible : le réglage est partagé par toute l'équipe, donc le dire clairement.
  const problemeDocument: string | null = docs.chargement ? null
    : docs.erreur ? `Le ${libelleDocument} de référence n’a pas pu être lu (${docs.erreur}). Vérifiez vos droits d’accès à cette affaire.`
      : !docs.document ? `Le document de référence de la consultation est le ${libelleDocument}, mais cette affaire n’a pas de ${libelleDocument} renseigné (onglet PRO), ou il ne contient aucun lot.`
        : null;
  const [saisieOuverte, setSaisieOuverte] = useState<{ lotId: string; entreprise: EntrepriseConsultee } | null>(null);
  const [importOuvert, setImportOuvert] = useState<{ entreprise?: EntrepriseConsultee; lotId?: string } | null>(null);

  const lotDocumentDe = useCallback(
    (lotId: string) => lotsDocument.find(l => l.projectLotId === lotId),
    [lotsDocument],
  );

  /** Mode de saisie d'un couple lot x entreprise : celui enregistré, sinon déduit des données reçues. */
  const modeDe = useCallback((lotId: string, entrepriseId: string): ModeSaisie => {
    const offre = consultation.offres.find(o => o.lot_id === lotId && o.entreprise_id === entrepriseId);
    const lotDoc = lotsDocument.find(l => l.projectLotId === lotId);
    const aPrix = lotDoc ? aDesPrix(lotDoc, prixEntreprise(docs.offres, entrepriseId)) : false;
    return modeEffectif(offre?.mode_saisie, offre?.montant_base ?? 0, aPrix);
  }, [consultation.offres, docs.offres, lotsDocument]);

  const entreprisesDuLot = useCallback((lotId: string): EntrepriseComparee[] =>
    consultation.entreprises
      .filter(e => e.lots_ids.includes(lotId) && !e.ne_repond_pas)
      .map(e => ({
        id: e.id, nom: e.nom, mode: modeDe(lotId, e.id),
        totalSaisi: consultation.offres.find(o => o.lot_id === lotId && o.entreprise_id === e.id)?.montant_base ?? 0,
      })),
  [consultation.entreprises, consultation.offres, modeDe]);

  /**
   * Entreprises du lot ayant remis une offre (dépôt ArchiOffice, remise hors ArchiOffice, réception datée)
   * et les autres. Une entreprise dont des prix sont déjà saisis compte toujours comme ayant remis.
   */
  const remisesDuLot = useCallback((lotId: string) => {
    const lotDoc = lotsDocument.find(l => l.projectLotId === lotId);
    const saisieDe = (entrepriseId: string): SaisieLot => {
      const neg = trouverNegociation(consultation.negociations, lotId, entrepriseId);
      return {
        montant: consultation.offres.find(o => o.lot_id === lotId && o.entreprise_id === entrepriseId)?.montant_base ?? 0,
        aPrixPostes: lotDoc ? aDesPrix(lotDoc, prixEntreprise(docs.offres, entrepriseId)) : false,
        aNegociation: !!neg && (neg.lignes.length > 0 || (neg.tours?.length ?? 0) > 0),
      };
    };
    return partagerParRemise(consultation.entreprises, lotId, depot.depots, saisieDe);
  }, [consultation.entreprises, consultation.offres, consultation.negociations, lotsDocument, docs.offres, depot.depots]);

  /** Colonnes du comparatif des prix unitaires : seulement les entreprises ayant remis une offre. */
  const entreprisesAvecOffreDuLot = useCallback((lotId: string): EntrepriseComparee[] => {
    const ids = new Set(remisesDuLot(lotId).avecOffre.map(e => e.id));
    return entreprisesDuLot(lotId).filter(e => ids.has(e.id));
  }, [remisesDuLot, entreprisesDuLot]);

  // Le comparatif lu par l'analyse, la négociation et l'export Excel se déduit
  // des offres pour les lots rattachés au document ; les autres gardent leur saisie manuelle.
  const comparatifEffectif = useMemo(
    () => comparatifDepuisOffres(lotsDocument, docs.offres, entreprisesDuLot, consultation.comparatif, consultation.base_quantites ?? 'moe'),
    [lotsDocument, docs.offres, entreprisesDuLot, consultation.comparatif, consultation.base_quantites],
  );
  const lotsSansDocument = useMemo(
    () => lots.filter(l => !lotsDocument.some(d => d.projectLotId === l.id)),
    [lots, lotsDocument],
  );

  // Offre incomplète : signalement AUTOMATIQUE tant qu'une offre « poste par poste » laisse des postes de base du document
  // de référence sans réponse (prix ou « pour mémoire »). Jamais posé ni retiré sans lecture réussie du document, ni sur
  // une offre saisie au total ; un signalement levé par écrit n'est pas reposé. Idempotent.
  useEffect(() => {
    if (!loaded || docs.chargement || docs.erreur || !docs.document) return;
    let change = false;
    const offres = consultation.offres.map(o => {
      const lotDoc = lotsDocument.find(l => l.projectLotId === o.lot_id);
      if (!lotDoc) return o;
      const prix = prixEntreprise(docs.offres, o.entreprise_id);
      const mode = modeEffectif(o.mode_saisie, o.montant_base, aDesPrix(lotDoc, prix));
      const c = mode === 'postes' ? controlerCompletude(lotDoc, prix) : null;
      let n: Offre = o;
      if (c && c.incomplete && !c.aucunPrix) {
        n = signaler(o, { code: 'incomplete', motif: motifIncomplete(c, `lot ${lotDoc.numero}`), source: 'auto' });
      } else {
        n = retirerSignalementAuto(o, 'incomplete');
      }
      if (JSON.stringify([n.irregularites, n.conforme, n.motif_nc]) !== JSON.stringify([o.irregularites, o.conforme, o.motif_nc])) change = true;
      return n;
    });
    if (change) update({ ...consultation, offres });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, docs.chargement, docs.erreur, docs.document, docs.offres, lotsDocument, consultation.offres]);

  const totalPostesLot = (lotId: string, entrepriseId: string, offres: OffreDocument[]): number => {
    const lotDoc = lotsDocument.find(l => l.projectLotId === lotId);
    if (!lotDoc) return 0;
    // Le total suit la base de quantités choisie : c'est lui qui nourrit le classement de l'analyse.
    return totalLotQuantites(
      lotDoc, prixEntreprise(offres, entrepriseId), ajoutsEntreprise(offres, entrepriseId, lotDoc.id),
      latest.current.consultation.base_quantites ?? 'moe', quantitesEntreprise(offres, entrepriseId), quantitesAcceptees(offres, entrepriseId),
    ) ?? 0;
  };

  /** Change la base de comparaison : les offres « poste par poste » sont recalculées par l'effet de lecture ci-dessous. */
  const changerBaseQuantites = (base_quantites: BaseQuantites) => {
    const c = latest.current.consultation;
    if ((c.base_quantites ?? 'moe') === base_quantites) return;
    update({ ...c, base_quantites });
  };

  /** Modifie (ou crée) l'offre d'un lot x entreprise sur la consultation la plus récente. */
  const patchOffre = (lotId: string, entrepriseId: string, patch: Partial<Offre>) => {
    const c = latest.current.consultation;
    const existe = c.offres.some(o => o.lot_id === lotId && o.entreprise_id === entrepriseId);
    const offres = existe
      ? c.offres.map(o => (o.lot_id === lotId && o.entreprise_id === entrepriseId ? { ...o, ...patch } : o))
      : [...c.offres, { id: crypto.randomUUID(), lot_id: lotId, entreprise_id: entrepriseId, montant_base: 0, note_technique: 0, conforme: true, ...patch }];
    update({ ...c, offres });
  };

  /** Remise commerciale déjà saisie sur l'offre d'un lot x entreprise (le prix poste par poste est brut, la remise s'y applique). */
  const remiseDe = (lotId: string, entrepriseId: string): RemiseCommerciale | undefined =>
    latest.current.consultation.offres.find(o => o.lot_id === lotId && o.entreprise_id === entrepriseId)?.remise;

  const changerMode = (lotId: string, entrepriseId: string, mode: ModeSaisie) => {
    if (mode === 'postes') {
      patchOffre(lotId, entrepriseId, { mode_saisie: 'postes', ...montantsAvecRemise(totalPostesLot(lotId, entrepriseId, docs.offres), remiseDe(lotId, entrepriseId)) });
    } else {
      // Le dernier total calculé reste dans montant_base : il sert de point de départ à la saisie du total.
      patchOffre(lotId, entrepriseId, { mode_saisie: 'total' });
    }
  };

  const enregistrerSaisie = async (
    lotId: string, entreprise: EntrepriseConsultee, lotDoc: LotDocument,
    prix: Parameters<typeof docs.ecrireSaisie>[0]['prix'], ajouts: Parameters<typeof docs.ecrireSaisie>[0]['postesAjoutes'],
    quantites?: Parameters<typeof docs.ecrireSaisie>[0]['quantites'], acceptees?: Parameters<typeof docs.ecrireSaisie>[0]['acceptees'],
    totauxSaisis?: Parameters<typeof docs.ecrireSaisie>[0]['totauxSaisis'],
  ) => {
    const idsLot = chapitresDuLot(lotDoc).flatMap(c => c.lignes.map(l => l.id));
    const suivantes = await docs.ecrireSaisie({
      entreprise: { id: entreprise.id, nom: entreprise.nom }, lotId: lotDoc.id, idsLot, prix, postesAjoutes: ajouts, quantites, acceptees, totauxSaisis,
    });
    patchOffre(lotId, entreprise.id, { mode_saisie: 'postes', ...montantsAvecRemise(totalPostesLot(lotId, entreprise.id, suivantes), remiseDe(lotId, entreprise.id)) });
  };

  /**
   * Accepte (ou retire l'acceptation de) la quantité qu'une entreprise a remise sur un poste. Ne modifie QUE son
   * offre : le DPGF / DQE reste celui du maître d'œuvre. Les prix et postes ajoutés de l'entreprise sont réécrits tels quels.
   */
  const accepterQuantite = async (lotId: string, entrepriseId: string, ligneId: string, accepte: boolean) => {
    const lotDoc = lotsDocument.find(l => l.projectLotId === lotId);
    const entreprise = latest.current.consultation.entreprises.find(e => e.id === entrepriseId);
    if (!lotDoc || !entreprise) return;
    const idsLot = chapitresDuLot(lotDoc).flatMap(c => c.lignes.map(l => l.id));
    const quantites = quantitesEntreprise(docs.offres, entrepriseId);
    const acceptees = new Set(quantitesAcceptees(docs.offres, entrepriseId));
    if (accepte) acceptees.add(ligneId); else acceptees.delete(ligneId);
    const prixTous = prixEntreprise(docs.offres, entrepriseId);
    const prix: Record<string, PrixSaisi> = {};
    for (const id of idsLot) prix[id] = prixTous[id];
    await enregistrerSaisie(lotId, entreprise, lotDoc, prix, ajoutsEntreprise(docs.offres, entrepriseId, lotDoc.id), quantites, acceptees);
  };


  /**
   * Rattache (ou détache) des postes ajoutés par des entreprises à un article du document. Ne modifie que leurs offres :
   * les prix et quantités saisis sont réécrits tels quels, le DPGF / DQE reste celui du maître d'œuvre. Un lot à la fois,
   * une écriture par entreprise, calculées depuis les offres lues UNE fois (plusieurs changements d'un coup ne se
   * marchent donc pas dessus) ; une entreprise qui échoue arrête la série et l'erreur remonte à l'écran.
   */
  const rattacherPostes = async (lotId: string, changements: ChangementRattachement[]) => {
    const lotDoc = lotsDocument.find(l => l.projectLotId === lotId);
    if (!lotDoc) throw new Error('Ce lot n’est pas rattaché à un lot du document.');
    const idsLot = new Set(chapitresDuLot(lotDoc).flatMap(c => c.lignes.map(l => l.id)));
    if (changements.some(c => c.ligneId !== null && !idsLot.has(c.ligneId))) throw new Error('Le poste choisi n’existe plus dans le document.');
    const parEntreprise = new Map<string, ChangementRattachement[]>();
    for (const c of changements) parEntreprise.set(c.entrepriseId, [...(parEntreprise.get(c.entrepriseId) ?? []), c]);
    for (const [entrepriseId, liste] of parEntreprise) {
      const entreprise = latest.current.consultation.entreprises.find(e => e.id === entrepriseId);
      if (!entreprise) continue;
      const avant = ajoutsEntreprise(docs.offres, entrepriseId, lotDoc.id);
      const apres = liste.reduce((postes, c) => rattacherPoste(postes, c.posteId, c.ligneId), avant);
      if (apres === avant) continue;
      const prixTous = prixEntreprise(docs.offres, entrepriseId);
      const prix: Record<string, PrixSaisi> = {};
      for (const id of idsLot) prix[id] = prixTous[id];
      await enregistrerSaisie(lotId, entreprise, lotDoc, prix, apres);
    }
  };

  /** Par entreprise, ses postes dont la quantité diffère du dossier et n'est pas déjà acceptée (à lui faire confirmer). */
  const quantitesAConfirmerParEntreprise = useMemo(() => {
    const out: Record<string, LotQuantitesAConfirmer[]> = {};
    for (const e of consultation.entreprises) {
      const quantites = quantitesEntreprise(docs.offres, e.id);
      if (Object.keys(quantites).length === 0) continue;
      const acceptees = quantitesAcceptees(docs.offres, e.id);
      const prix = prixEntreprise(docs.offres, e.id);
      const groupes: LotQuantitesAConfirmer[] = [];
      for (const lotDoc of lotsDocument) {
        if (!lotDoc.projectLotId || !e.lots_ids.includes(lotDoc.projectLotId)) continue;
        const lignes = ecartsQuantites(lotDoc, prix, quantites, acceptees).filter(x => !x.acceptee).map(x => ({
          ligneId: x.ligneId, code: x.code, titre: x.titre, unite: x.unite, quantiteDossier: x.quantiteMoe, quantiteEntreprise: x.quantiteEntreprise,
        }));
        const lot = lots.find(l => l.id === lotDoc.projectLotId);
        if (lignes.length) groupes.push({ lot: lot ? `Lot ${lot.lot_number} ${lot.lot_title}` : `Lot ${lotDoc.numero} ${lotDoc.titre}`, lignes });
      }
      if (groupes.length) out[e.id] = groupes;
    }
    return out;
  }, [consultation.entreprises, docs.offres, lotsDocument, lots]);

  const chargerReponsesQuantites = useCallback(() => {
    if (!projectId) return;
    apiFetch<Array<{ entreprise_id: string; ligne_id: string; choix: ReponseQuantite['choix']; quantite: number | null }>>(
      `/api/projects/${encodeURIComponent(projectId)}/depot/quantites/reponses`,
    ).then(r => setReponsesQuantites((r || []).map(x => ({
      entrepriseId: x.entreprise_id, ligneId: x.ligne_id, choix: x.choix, ...(x.quantite != null ? { quantite: x.quantite } : {}),
    })))).catch(() => {});
  }, [projectId]);
  useEffect(() => { chargerReponsesQuantites(); }, [chargerReponsesQuantites]);

  /**
   * Applique à l'offre d'une entreprise les réponses qu'elle a données sur la page de dépôt. Ne modifie QUE son
   * offre (jamais le DPGF / DQE) et jamais d'elle-même : c'est l'architecte qui déclenche.
   */
  const appliquerReponsesQuantites = async (lotId: string, entrepriseId: string) => {
    const lotDoc = lotsDocument.find(l => l.projectLotId === lotId);
    const entreprise = latest.current.consultation.entreprises.find(e => e.id === entrepriseId);
    if (!lotDoc || !entreprise) return;
    const dossier = new Map<string, number>();
    for (const c of chapitresDuLot(lotDoc)) for (const l of c.lignes) dossier.set(l.id, l.quantite || 0);
    const idsLot = [...dossier.keys()];
    const reponses = reponsesQuantites.filter(r => r.entrepriseId === entrepriseId && dossier.has(r.ligneId));
    const suite = quantitesApresReponses(quantitesEntreprise(docs.offres, entrepriseId), reponses, dossier);
    const quantites: Record<string, number> = {};
    for (const [id, q] of Object.entries(suite)) if (typeof q === 'number') quantites[id] = q;
    const prixTous = prixEntreprise(docs.offres, entrepriseId);
    const prix: Record<string, PrixSaisi> = {};
    for (const id of idsLot) prix[id] = prixTous[id];
    await enregistrerSaisie(lotId, entreprise, lotDoc, prix, ajoutsEntreprise(docs.offres, entrepriseId, lotDoc.id), quantites, quantitesAcceptees(docs.offres, entrepriseId));
  };

  /**
   * Range les documents d'une offre remise hors plateforme dans les documents de l'affaire (catégorie
   * « Consultation - offres reçues ») et les référence dans la consultation. Rend les pièces NON envoyées :
   * la fenêtre ne garde que celles-là, un nouvel essai ne crée donc aucun doublon.
   */
  const enregistrerDocumentsRecus = async (pieces: PieceRecue[], ctx: ContexteDocumentsRecus): Promise<PieceRecue[]> => {
    const token = await getAccessToken();
    const entreprise = ctx.entrepriseId ? latest.current.consultation.entreprises.find(e => e.id === ctx.entrepriseId) : undefined;
    const nouvelles: OffreFichierRecu[] = [];
    const restantes: PieceRecue[] = [];
    for (const p of pieces) {
      try {
        const form = new FormData();
        form.append('file', p.file);
        form.append('project_id', projectId);
        form.append('name', `${ctx.entrepriseNom} - ${p.file.name}`);
        form.append('category', CATEGORIE_OFFRES_RECUES);
        form.append('phase', 'ACT');
        form.append('description', `Offre remise hors plateforme par ${ctx.entrepriseNom}${p.archive ? ` (archive ${p.archive}, ${p.chemin})` : ''}`);
        form.append('uploaded_by', 'ACT');
        const r = await fetch('/api/documents', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
        const doc = await r.json().catch(() => ({}));
        if (!r.ok || !doc?.id) throw new Error(doc?.error || 'envoi refusé');
        nouvelles.push({
          id: crypto.randomUUID(), entreprise_id: ctx.entrepriseId, entreprise_nom: ctx.entrepriseNom,
          lots_ids: entreprise?.lots_ids ?? [], document_id: doc.id, file_url: doc.file_url, nom: p.file.name,
          chemin: p.chemin !== p.file.name ? p.chemin : undefined, archive: p.archive, taille: p.file.size,
          recu_le: ctx.dateReception, statut: p.traitee ? 'traite' : 'recu', origine: 'hors_plateforme',
          nature: p.nature ?? classerPiece(p.chemin),
        });
      } catch {
        restantes.push(p);
      }
    }
    if (nouvelles.length > 0) update(ajouterOffresRecues(latest.current.consultation, nouvelles));
    if (nouvelles.length === 0 && restantes.length > 0) throw new Error("Aucun document n'a pu être enregistré : vérifiez le format et la taille (50 Mo au plus par fichier), puis réessayez.");
    return restantes;
  };

  /** Un bordereau importé passe en « poste par poste » les lots de l'entreprise qu'il chiffre. */
  const confirmerImport = async (offre: Omit<OffreDocument, 'id' | 'importedAt'>) => {
    const { offres: suivantes, saved } = await docs.enregistrer(offre);
    const c = latest.current.consultation;
    const entreprise = c.entreprises.find(e => e.id === saved.entrepriseId);
    if (!entreprise) return;
    let offresConsultation = c.offres;
    for (const lotId of entreprise.lots_ids) {
      const lotDoc = lotsDocument.find(l => l.projectLotId === lotId);
      if (!lotDoc || !aDesPrix(lotDoc, saved.prix)) continue;
      const remise = offresConsultation.find(o => o.lot_id === lotId && o.entreprise_id === entreprise.id)?.remise;
      const patch = { mode_saisie: 'postes' as const, ...montantsAvecRemise(totalPostesLot(lotId, entreprise.id, suivantes), remise) };
      offresConsultation = offresConsultation.some(o => o.lot_id === lotId && o.entreprise_id === entreprise.id)
        ? offresConsultation.map(o => (o.lot_id === lotId && o.entreprise_id === entreprise.id ? { ...o, ...patch } : o))
        : [...offresConsultation, { id: crypto.randomUUID(), lot_id: lotId, entreprise_id: entreprise.id, note_technique: 0, conforme: true, ...patch }];
    }
    update({ ...c, offres: offresConsultation });
  };

  // Un bordereau reçu par le portail de dépôt (ou modifié ailleurs) change les
  // prix sans passer par la saisie ci-dessus : le montant des offres « poste par
  // poste » est recalculé à la lecture pour que l'analyse lise le bon total.
  useEffect(() => {
    if (!loaded || docs.chargement || !docs.document) return;
    const c = latest.current.consultation;
    let offres = c.offres;
    let change = false;
    for (const e of c.entreprises) {
      for (const lotId of e.lots_ids) {
        if (!lotsDocument.some(l => l.projectLotId === lotId)) continue;
        const offre = offres.find(o => o.lot_id === lotId && o.entreprise_id === e.id);
        const mode = modeEffectif(offre?.mode_saisie, offre?.montant_base ?? 0, aDesPrix(lotsDocument.find(l => l.projectLotId === lotId)!, prixEntreprise(docs.offres, e.id)));
        if (mode !== 'postes') continue;
        const montants = montantsAvecRemise(totalPostesLot(lotId, e.id, docs.offres), offre?.remise);
        if (offre && offre.mode_saisie === 'postes' && offre.montant_base === montants.montant_base && offre.montant_brut === montants.montant_brut) continue;
        change = true;
        const patch = { mode_saisie: 'postes' as const, ...montants };
        offres = offre
          ? offres.map(o => (o === offre ? { ...o, ...patch } : o))
          : [...offres, { id: crypto.randomUUID(), lot_id: lotId, entreprise_id: e.id, note_technique: 0, conforme: true, ...patch }];
      }
    }
    if (change) update({ ...c, offres });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, docs.chargement, docs.document, docs.offres, consultation.base_quantites]);

  // ── Phase helpers ─────────────────────────────────────────────────────────

  const goPhase = (p: Phase) => {
    if (loaded) void save(consultation, p);
    setPhase(p);
  };

  const phaseIdx = PHASES.findIndex(p => p.id === phase);

  // L'analyse, l'attribution et les exports lisent les prix de la négociation en
  // cours (dernier tour, sinon prix vérifié), pas ceux de l'ouverture des plis.
  const offresCourantes = useMemo(
    () => offresAuPrixCourant(consultation.offres, consultation.negociations),
    [consultation.offres, consultation.negociations],
  );
  // Analyse détaillée : offres et lots dont le volet de notes et de commentaires est ouvert.
  const [detailsOuverts, setDetailsOuverts] = useState<Set<string>>(new Set());
  const basculerDetail = (cle: string) => setDetailsOuverts(prev => {
    const suite = new Set(prev);
    if (suite.has(cle)) suite.delete(cle); else suite.add(cle);
    return suite;
  });
  // Fenêtre de mise en page (vertical ou horizontal, saut de page) commune au RAO et au PV d'ouverture.
  const { demander: demanderMiseEnPage, dialogue: dialogueMiseEnPage } = useMiseEnPageExport();
  const consultationCourante = useMemo(
    () => ({ ...consultation, offres: offresCourantes, comparatif: comparatifEffectif }),
    [consultation, offresCourantes, comparatifEffectif],
  );

  // Mettre sa version de côté : copie locale + fichier téléchargé, AVANT de recharger la version enregistrée.
  // Jamais d'écrasement silencieux dans un sens ni dans l'autre.
  const mettreDeCoteEtRecharger = () => {
    const contenu = JSON.stringify({ projet: projectId, mis_de_cote_le: new Date().toISOString(), act_phase: phase, consultation }, null, 2);
    try { localStorage.setItem(`archioffice_act_version_de_cote_${projectId}`, contenu); } catch { /* stockage plein ou indisponible */ }
    try {
      const url = URL.createObjectURL(new Blob([contenu], { type: 'application/json' }));
      const lien = document.createElement('a');
      lien.href = url;
      lien.download = `consultation-act-version-de-cote-${new Date().toISOString().slice(0, 10)}.json`;
      lien.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch { /* la copie locale ci-dessus reste */ }
    editVersion.current += 1;
    setBlocage(null);
    setSaveError(false);
    setDirty(false);
    lecture.reessayer();
  };
  const confirmerVidage = () => { void save(consultation, phase, { confirmEmpty: true }); };

  // ── RENDER ────────────────────────────────────────────────────────────────

  // Tant que la lecture n'a pas réussi, on n'affiche PAS la consultation vide par défaut : une saisie faite dessus
  // serait écrasée par la lecture, ou pire, enregistrée par-dessus la vraie consultation.
  if (lecture.etat === 'chargement') {
    return (
      <div className="flex items-center gap-2 p-8 text-[var(--tblr-muted)]" role="status">
        <div className="w-4 h-4 border-2 border-[var(--tblr-primary)] border-t-transparent rounded-full animate-spin" />
        Chargement de la consultation…
      </div>
    );
  }
  if (lecture.etat === 'erreur') {
    return (
      <div role="alert" className="rounded-lg p-8 text-center space-y-3" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
        <p className="font-bold text-[var(--tblr-text)]">Impossible de lire la consultation : rien n'a été modifié.</p>
        <p className="text-sm text-[var(--tblr-muted)] max-w-xl mx-auto">
          La lecture a échoué. Pour ne jamais remplacer la consultation enregistrée par une consultation vide, la saisie et
          l'enregistrement sont désactivés tant que la lecture n'a pas réussi.
        </p>
        {lecture.erreur?.message && <p className="text-xs text-[var(--tblr-muted)]">{lecture.erreur.message}</p>}
        <button type="button" onClick={lecture.reessayer} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700">
          Réessayer
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {dialogueMiseEnPage}
      {blocage && (
        <div role="alert" className="rounded-lg p-4 space-y-2 text-sm" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
          {blocage === 'stale' ? (
            <>
              <p className="font-bold text-[var(--tblr-text)]">La consultation a été modifiée ailleurs depuis sa lecture : rien n'a été enregistré.</p>
              <p className="text-[var(--tblr-muted)]">Autre onglet, collègue ou agent IA : pour ne rien écraser, l'enregistrement automatique est suspendu. Votre version est mise de côté (copie locale et fichier téléchargé), puis la version enregistrée est rechargée.</p>
              <button type="button" onClick={mettreDeCoteEtRecharger} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700">
                Mettre ma version de côté et recharger
              </button>
            </>
          ) : (
            <>
              <p className="font-bold text-[var(--tblr-text)]">Enregistrement refusé : la consultation envoyée est vide.</p>
              <p className="text-[var(--tblr-muted)]">Le serveur contient une consultation avec des éléments (entreprises, offres, documents) et l'envoi n'en contient aucun. Rien n'a été écrit. Si la page s'est mal chargée, rechargez la version enregistrée. Si vous avez bien tout retiré, confirmez.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={mettreDeCoteEtRecharger} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700">Recharger la version enregistrée</button>
                <button type="button" onClick={confirmerVidage} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-[var(--tblr-text)]">Oui, j'ai tout retiré : enregistrer vide</button>
              </div>
            </>
          )}
        </div>
      )}

      {/* Stepper */}
      <div className="rounded-lg p-4" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
          <label className="xl:hidden flex min-w-0 flex-col gap-1 text-xs font-semibold text-[var(--tblr-text)]">
            Étape de consultation
            <select aria-label="Étape de consultation" value={phase} onChange={event => goPhase(event.target.value as Phase)}
              className="w-full min-w-0 min-h-11 rounded-lg border border-[var(--tblr-border)] bg-[var(--tblr-surface)] px-3 text-sm text-[var(--tblr-text)] focus-visible:ring-2 focus-visible:ring-blue-500">
              {PHASES.map((p, i) => <option key={p.id} value={p.id}>{i + 1}/{PHASES.length} — {p.label}</option>)}
            </select>
          </label>
          <nav aria-label="Étapes ACT" className="hidden xl:flex flex-1 min-w-0 flex-wrap items-center gap-y-1">
          {PHASES.map((p, i) => {
            const Icon = p.icon;
            const active = p.id === phase;
            const done = i < phaseIdx;
            return (
              <React.Fragment key={p.id}>
                <button
                  type="button" onClick={() => goPhase(p.id)}
                  aria-current={active ? 'step' : undefined}
                  title={p.label}
                  className={cn(
                    'flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-bold transition flex-shrink-0',
                    active ? 'bg-blue-600 text-white shadow-sm' :
                    done ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 hover:bg-green-100' :
                    'text-[var(--tblr-muted)] hover:bg-zinc-100 dark:hover:bg-zinc-800'
                  )}
                >
                  {done && !active ? <IconCircleCheck size={14} /> : <Icon size={14} />}
                  <span>{p.short}</span>
                </button>
                {i < PHASES.length - 1 && (
                  <IconChevronRight size={14} className="flex-shrink-0 mx-1 text-zinc-300 dark:text-zinc-600" />
                )}
              </React.Fragment>
            );
          })}
          </nav>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 xl:justify-end">
            <span
              role="status" aria-live="polite"
              className={cn('min-w-0 text-[0.6875rem] font-bold', saveError ? 'text-red-600' : 'text-[var(--tblr-muted)]')}
            >
              {saveError
                ? "Échec de l'enregistrement, nouvel essai…"
                : saving ? 'Enregistrement…'
                : dirty ? 'Modifications en attente'
                : 'Enregistré'}
            </span>
            <button
              type="button" onClick={() => save(consultation, phase)}
              disabled={saving || !!blocage}
              className="flex min-h-11 xl:min-h-0 items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 transition"
            >
              <IconCheck size={12} />
              {saving ? 'Enregistrement…' : 'Sauvegarder'}
            </button>
          </div>
        </div>
      </div>

      {/* ── Phase 1 : Préparation ─────────────────────────────────────── */}
      {phase === 'preparation' && (
        <div className="space-y-6">

          <TitulairesPanel
            listingId={consultation.accord_cadre_listing_id}
            secteur={consultation.secteur}
            onChange={patch => update({ ...consultation, ...patch })}
          />

          {/* Lots */}
          <div className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
            <div className="p-5 border-b border-[var(--tblr-border)] flex items-center justify-between flex-wrap gap-3">
              <div>
                <h3 className="text-sm font-bold text-[var(--tblr-text)] uppercase tracking-wider flex items-center gap-2">
                  <IconClipboardList size={15} /> Lots de travaux
                </h3>
                <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5">Repris de l'onglet PRO — créez ou modifiez les lots depuis PRO / DPGF</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => settings && exportLotsToExcel(lots, settings, projectName)}
                  disabled={!settings || lots.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 transition"
                >
                  <IconDownload size={13} /> Excel
                </button>
                <button
                  onClick={() => settings && exportLotsToPDF(lots, settings, projectName)}
                  disabled={!settings || lots.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-700 text-white hover:bg-zinc-800 disabled:opacity-50 transition"
                >
                  <IconDownload size={13} /> PDF
                </button>
              </div>
            </div>
            <div role="region" aria-label="Tableau des lots de travaux" tabIndex={0} className="relative min-w-0 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-blue-500">
            <table className="w-full min-w-[32rem] text-sm">
              <thead className="bg-[var(--tblr-surface-2)]">
                <tr>
                  <th className="px-4 py-2.5 text-left text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)] w-16">N°</th>
                  <th className="px-4 py-2.5 text-left text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Désignation</th>
                  <th className="px-4 py-2.5 text-left text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Entreprise attribuée</th>
                  <th className="px-4 py-2.5 text-right text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Montant HT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--tblr-border)]">
                {lots.map(lot => {
                  const attr = consultation.attributions.find(a => a.lot_id === lot.id);
                  const entreprise = attr ? consultation.entreprises.find(e => e.id === attr.entreprise_id) : null;
                  return (
                    <tr key={lot.id} className="hover:bg-zinc-50 dark:hover:bg-zinc-800/30">
                      <td className="px-4 py-3 font-bold text-zinc-700 dark:text-zinc-300">{lot.lot_number}</td>
                      <td className="px-4 py-3 font-medium text-[var(--tblr-text)]">{lot.lot_title}</td>
                      <td className="px-4 py-3 text-[var(--tblr-muted)]">{entreprise?.nom || lot.contact_name || '—'}</td>
                      <td className="px-4 py-3 text-right font-bold text-zinc-700 dark:text-zinc-300">
                        {attr?.montant ? fmt(attr.montant) : fmt((lot.base_amount || 0) + (lot.options_amount || 0))}
                      </td>
                    </tr>
                  );
                })}
                {lots.length === 0 && (
                  <tr><td colSpan={4} className="px-4 py-8 text-center text-[var(--tblr-muted)] italic text-sm">Aucun lot défini. Créez les lots de travaux dans l'onglet PRO.</td></tr>
                )}
              </tbody>
            </table>
            </div>
          </div>

          {/* DCE Documents */}
          <div className="rounded-lg overflow-hidden min-w-0" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
            <div className="p-4 sm:p-5 border-b border-[var(--tblr-border)] flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 flex-1 basis-full sm:basis-auto">
                <h3 className="text-sm font-bold text-[var(--tblr-text)] uppercase tracking-wider flex items-center gap-2">
                  <IconFileText size={15} /> Dossier de Consultation des Entreprises (DCE)
                </h3>
                <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5">Listez les pièces du DCE, joignez-y les documents de l'affaire et précisez leur disponibilité par lot. Les fichiers et le tableau d'indices partent avec le mail d'invitation.</p>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
              {consultation.dce_documents.length > 0 && (
                <button onClick={telechargerTableauIndices}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition">
                  <IconFileText size={13} /> Tableau d'indices (PDF)
                </button>
              )}
              <button onClick={() => {
                const newDoc: DCEDocument = { id: crypto.randomUUID(), nom: '', type_doc: 'RC', tous_lots: true, lots_ids: [] };
                update({ ...consultation, dce_documents: [...consultation.dce_documents, newDoc] });
              }} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition">
                <IconPlus size={13} /> Ajouter
              </button>
              </div>
            </div>
            <DceVersementPro projectId={projectId} projectName={projectName} codeAffaire={operation?.code || projectName} lots={lots} dce={consultation.dce_documents}
              documentsAffaire={documentsAffaire} onVerser={verserAuDce} />
            <div className="p-5">
              <DceMatrice
                pieces={consultation.dce_documents}
                lots={lots}
                documentsAffaire={documentsAffaire}
                typeLabels={TYPE_DOC_LABELS}
                onChange={dce_documents => update({ ...consultation, dce_documents })}
                onAjouter={() => {
                  const newDoc: DCEDocument = { id: crypto.randomUUID(), nom: '', type_doc: 'RC', tous_lots: true, lots_ids: [] };
                  update({ ...consultation, dce_documents: [...consultation.dce_documents, newDoc] });
                }}
              />
            </div>
            <DceEnvoiDocumentsPanel
              pieces={consultation.dce_documents.map(d => ({
                id: d.id, libelle: d.nom || TYPE_DOC_LABELS[d.type_doc] || d.type_doc,
                tous_lots: d.tous_lots, lots_ids: d.lots_ids, document_ids: d.document_ids, partage: d.partage,
              }))}
              documents={documentsAffaire}
              entreprises={consultation.entreprises}
              contexte={{ projectId, projectName, lots, pieces: dcePieces, documents: documentsAffaire, depotActif: false }}
            />
            <DceAdditifPanel
              projectId={projectId}
              pieces={consultation.dce_documents.map(d => ({
                id: d.id, nom: d.nom, libelle: d.nom || TYPE_DOC_LABELS[d.type_doc] || d.type_doc,
                tous_lots: d.tous_lots, lots_ids: d.lots_ids, document_ids: d.document_ids, partage: d.partage,
              }))}
              documents={documentsAffaire}
              revisions={consultation.dce_revisions ?? []}
              entreprises={consultation.entreprises}
              contexte={{ projectId, projectName, lots, pieces: dcePieces, documents: documentsAffaire, depotActif: false }}
              onChangeRevisions={dce_revisions => update({ ...consultation, dce_revisions })}
              // Mise à jour fonctionnelle : la fenêtre d'envoi reste ouverte pendant plusieurs envois et plusieurs rendus.
              onNotifiee={(revisionId, entrepriseId) => {
                editVersion.current += 1;
                setDirty(true);
                setConsultation(prev => ({
                  ...prev,
                  dce_revisions: (prev.dce_revisions ?? []).map(r => (r.id === revisionId ? marquerRevisionNotifiee(r, entrepriseId, todayIso()) : r)),
                }));
              }}
            />
          </div>

          {/* Entreprises consultées */}
          <section aria-label="Suivi des entreprises consultées" className="rounded-lg overflow-hidden min-w-0" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
            <div className="p-4 sm:p-5 border-b border-[var(--tblr-border)] flex items-center justify-between flex-wrap gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-[var(--tblr-text)] uppercase tracking-wider flex items-center gap-2">
                  <IconBuilding size={15} /> Entreprises consultées
                </h3>
                <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5">Sélectionnez les entreprises, affectez-leur les lots et leur corps d'état (nomenclature FFB)</p>
              </div>
              <div role="group" aria-label="Commandes des entreprises consultées" className="flex w-full sm:w-auto min-w-0 flex-wrap items-center gap-2">
                <button
                  onClick={() => settings && exportEntreprisesConsulteesToExcel(consultation.entreprises, lots, settings, projectName, consultation.creneaux_visite, allContacts)}
                  disabled={!settings}
                  className="flex min-h-11 lg:min-h-0 items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-green-600 text-white hover:bg-green-700 disabled:opacity-50 transition"
                >
                  <IconDownload size={13} /> Excel
                </button>
                <button
                  onClick={() => settings && exportEntreprisesConsulteesToPDF(consultation.entreprises, lots, settings, projectName, consultation.creneaux_visite, allContacts)}
                  disabled={!settings}
                  className="flex min-h-11 lg:min-h-0 items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-700 text-white hover:bg-zinc-800 disabled:opacity-50 transition"
                >
                  <IconDownload size={13} /> PDF
                </button>
                <button
                  onClick={() => setRechercheOuverte(true)}
                  className="flex min-h-11 lg:min-h-0 items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition"
                >
                  <IconSearch size={13} /> Rechercher
                </button>
                <button
                  onClick={() => setAjoutOuvert(o => !o)}
                  aria-expanded={ajoutOuvert}
                  className={cn(
                    'flex min-h-11 lg:min-h-0 items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition',
                    ajoutOuvert
                      ? 'bg-blue-600 text-white hover:bg-blue-700'
                      : 'bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700',
                  )}
                >
                  <IconPlus size={13} /> Ajouter
                </button>
              </div>
            </div>
            {ajoutOuvert && (
              <EntrepriseAddForm
                contacts={entrepriseContacts}
                lots={lots}
                corpsEtatOptions={corpsEtatOptions}
                lotOptions={lotOptions}
                corpsEtatCodesFromContact={corpsEtatCodesFromContact}
                libellesDeCodes={codes => codes.map(c => corpsEtat.find(ce => ce.code === c)?.libelle).filter((l): l is string => !!l)}
                ficheCreee={ficheCreee}
                onFicheConsommee={() => setFicheCreee(null)}
                onCreateContact={name => setContactModalFor({ rowId: NOUVELLE_LIGNE, name })}
                onSave={enregistrerNouvelleEntreprise}
                onCancel={() => setAjoutOuvert(false)}
              />
            )}
            <ACTEntreprisesTable
              miseEnAvant={miseEnAvant}
              projectName={projectName}
              lots={lots}
              depot={{ actif: !!depot.eligibilite?.eligible, indisponible: depot.eligibilite?.message }}
              depotRecuLe={depot.depotRecuLe}
              onInviterDepot={e => setInviterPour(e.id)}
              entreprises={consultation.entreprises}
              creneauxVisite={consultation.creneaux_visite || []}
              settings={settings}
              onChangeCreneaux={creneaux_visite => update({ ...consultation, creneaux_visite })}
              visiteSite={consultation.visite_site}
              onChangeVisiteSite={visite_site => update({ ...consultation, visite_site })}
              onChange={next => update({ ...consultation, entreprises: next as EntrepriseConsultee[] })}
              dcePieces={dcePieces}
              dcePartages={dcePartages}
              onAjouterPartage={ajouterPartage}
              onRetirerPartage={retirerPartage}
              onDocumentDepose={() => setDocsVersion(v => v + 1)}
              documentsAffaire={documentsAffaire}
              projectId={projectId}
              depotDeadlineAt={depot.deadlineAt}
              genererPiecesMarche={() => genererPiecesMarchePdf({ consultation: consultation as any, lots, operation: { nom: projectName, ...operation } })}
              entrepriseContacts={entrepriseContacts}
              contactsTelephone={allContacts}
              corpsEtatOptions={corpsEtatOptions}
              lotOptions={lotOptions}
              onChangeCorpsEtat={changeCorpsEtat}
              corpsEtatCodesFromContact={corpsEtatCodesFromContact}
              qualifications={qualificationsParContact}
              onSelectContact={(rowId, c) => {
                const nom = c.company_name || `${c.first_name || ''} ${c.last_name || ''}`.trim();
                const email = c.email_work || c.email || '';
                updateEntreprise(rowId, { contact_id: c.id, nom, email, corps_etat_codes: corpsEtatCodesFromContact(c) });
              }}
              onCreateContact={(rowId, name) => setContactModalFor({ rowId, name })}
              onSyncEmails={(e, avant) => void syncEmailsToContact(e as EntrepriseConsultee, avant)}
              onSyncTelephone={(e, numero) => void syncTelephoneToContact(e as EntrepriseConsultee, numero)}
            />
          </section>
        </div>
      )}

      {rechercheOuverte && (
        <EntrepriseSearchDialog
          lots={lots}
          dejaConsultes={new Set(consultation.entreprises.map(e => e.contact_id).filter((x): x is string => !!x))}
          onClose={() => setRechercheOuverte(false)}
          onAddToConsultation={ajouterDepuisRecherche}
          onContactReady={() => void rechargerQualifications()}
        />
      )}

      {/* ── Phase 2 : Critères ────────────────────────────────────────── */}
      {phase === 'criteres' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

          {/* Critères de notation */}
          <div className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
            <div className="p-5 border-b border-[var(--tblr-border)] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[var(--tblr-text)] uppercase tracking-wider flex items-center gap-2">
                  <IconPercentage size={15} /> Critères de notation
                </h3>
                <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5">Total : {consultation.criteres.reduce((s, c) => s + c.poids, 0)} % (doit être 100 %)</p>
              </div>
              <button onClick={() => {
                const nc: CritereNotation = { id: crypto.randomUUID(), nom: '', poids: 0 };
                update({ ...consultation, criteres: [...consultation.criteres, nc] });
              }} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700">
                <IconPlus size={13} /> Ajouter
              </button>
            </div>
            <div className="p-5 space-y-2">
              {consultation.criteres.map((c, idx) => (
                <div key={c.id}>
                <div className="flex items-center gap-3">
                  <input className="flex-1 text-sm px-3 py-2 border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="Nom du critère" value={c.nom}
                    onChange={e => { const cr = [...consultation.criteres]; cr[idx] = { ...c, nom: e.target.value }; update({ ...consultation, criteres: cr }); }} />
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <input type="number" min={0} max={100}
                      className="w-16 text-sm text-center px-2 py-2 border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none focus:ring-2 focus:ring-blue-500"
                      value={c.poids}
                      onChange={e => { const cr = [...consultation.criteres]; cr[idx] = { ...c, poids: parseInt(e.target.value) || 0 }; update({ ...consultation, criteres: cr }); }} />
                    <span className="text-xs text-[var(--tblr-muted)]">%</span>
                  </div>
                  {c.id !== 'prix' && c.id !== 'tech' && (
                    <div className="flex items-center gap-1.5 flex-shrink-0" title="Barème de notation de ce critère : les points saisis par offre vont de 0 à ce nombre">
                      <input type="number" min={1} max={100} aria-label={`Barème en points du critère ${c.nom || 'sans nom'}`}
                        className="w-14 text-sm text-center px-2 py-2 border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none focus:ring-2 focus:ring-blue-500"
                        value={c.points_max ?? 5}
                        onChange={e => { const cr = [...consultation.criteres]; cr[idx] = { ...c, points_max: Math.max(1, parseInt(e.target.value) || 5) }; update({ ...consultation, criteres: cr }); }} />
                      <span className="text-xs text-[var(--tblr-muted)]">pts</span>
                    </div>
                  )}
                  <button onClick={() => update({ ...consultation, criteres: consultation.criteres.filter(x => x.id !== c.id) })} className="p-1 text-zinc-300 hover:text-red-500"><IconTrash size={13} /></button>
                </div>
                {c.id !== 'prix' && (
                  <SousCriteresEditor critere={c}
                    onChange={sous => { const cr = [...consultation.criteres]; cr[idx] = { ...c, sous_criteres: sous }; update({ ...consultation, criteres: cr }); }} />
                )}
                </div>
              ))}
              {(() => {
                const total = consultation.criteres.reduce((s, c) => s + c.poids, 0);
                if (total !== 100) return (
                  <div className="flex items-center gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 text-amber-700 dark:text-amber-400 text-xs mt-3">
                    <IconAlertTriangle size={14} />
                    Total actuel : {total} % — Le total doit être égal à 100 %
                  </div>
                );
                return <p className="text-xs text-green-600 dark:text-green-400 font-bold flex items-center gap-1 mt-3"><IconCheck size={12} /> Total : 100 %</p>;
              })()}
            </div>
          </div>

          {/* Pièces administratives obligatoires */}
          <div className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
            <div className="p-5 border-b border-[var(--tblr-border)] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[var(--tblr-text)] uppercase tracking-wider flex items-center gap-2">
                  <IconClipboardList size={15} /> Pièces administratives obligatoires
                </h3>
                <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5">Documents requis pour la conformité de l'offre</p>
              </div>
              <button onClick={() => {
                const np: PieceAdmin = { id: crypto.randomUUID(), nom: '' };
                update({ ...consultation, pieces_admin: [...consultation.pieces_admin, np] });
              }} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700">
                <IconPlus size={13} /> Ajouter
              </button>
            </div>
            <div className="p-5 space-y-2">
              {consultation.pieces_admin.map((p, idx) => (
                <div key={p.id} className="flex items-center gap-2">
                  <IconCheck size={14} className="text-green-500 flex-shrink-0" />
                  <input className="flex-1 text-sm px-3 py-2 border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none focus:ring-2 focus:ring-blue-500"
                    value={p.nom}
                    onChange={e => { const ps = [...consultation.pieces_admin]; ps[idx] = { ...p, nom: e.target.value }; update({ ...consultation, pieces_admin: ps }); }}
                    placeholder="ex : Attestation URSSAF" />
                  <button onClick={() => update({ ...consultation, pieces_admin: consultation.pieces_admin.filter(x => x.id !== p.id) })} className="p-1 text-zinc-300 hover:text-red-500"><IconTrash size={13} /></button>
                </div>
              ))}
            </div>
          </div>

          {/* Documents du marché : RC, CCAP, acte d'engagement */}
          <div className="lg:col-span-2">
            <MarcheDocumentsPanel
              consultation={consultation as any}
              lots={lots}
              contacts={allContacts}
              operation={{ nom: projectName, ...operation }}
              onChange={marche => update({ ...consultation, marche })}
              projectId={projectId}
              documentsAffaire={documentsAffaire}
              onVerserAuDce={verserAuDce}
              onImporterOffres={res => update({ ...consultation, entreprises: res.entreprises as EntrepriseConsultee[], offres: res.offres as Offre[] })}
            />
          </div>
        </div>
      )}

      {/* ── Phase 3 : Portail / Q&R ──────────────────────────────────── */}
      {phase === 'portail' && (
        <div className="space-y-6">
          {/* Récapitulatif DCE */}
          <div className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
            <div className="p-5 border-b border-[var(--tblr-border)]">
              <h3 className="text-sm font-bold text-[var(--tblr-text)] uppercase tracking-wider flex items-center gap-2">
                <IconEye size={15} /> Documents DCE disponibles
              </h3>
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {consultation.dce_documents.map(doc => (
                <div key={doc.id} className="flex items-start gap-3 p-3 rounded-lg border border-[var(--tblr-border)] bg-[var(--tblr-surface-2)]/30">
                  <IconFileText size={16} className="text-blue-500 flex-shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-zinc-700 dark:text-zinc-300">{doc.nom || TYPE_DOC_LABELS[doc.type_doc]}</p>
                    <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5">
                      {doc.tous_lots ? 'Tous les lots' : `Lots : ${doc.lots_ids.map(lid => lots.find(l => l.id === lid)?.lot_number).filter(Boolean).join(', ')}`}
                    </p>
                  </div>
                </div>
              ))}
              {consultation.dce_documents.length === 0 && <p className="text-sm text-[var(--tblr-muted)] italic col-span-3">Aucun document DCE défini à la phase 1.</p>}
            </div>
          </div>

          {/* Questions / Réponses */}
          <div className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
            <div className="p-5 border-b border-[var(--tblr-border)] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[var(--tblr-text)] uppercase tracking-wider flex items-center gap-2">
                  <IconMessageDots size={15} /> Questions / Réponses
                </h3>
                <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5">Centralisez les questions des entreprises et les réponses publiques. Celles posées depuis la page de dépôt arrivent ici.</p>
                <label className="mt-2 flex items-center gap-2 text-[0.6875rem] text-[var(--tblr-muted)]">
                  Date limite des questions
                  <input type="datetime-local" aria-label="Date limite des questions des entreprises"
                    className="text-xs px-2 py-1 border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none"
                    value={consultation.date_limite_questions || ''}
                    onChange={e => update({ ...consultation, date_limite_questions: e.target.value || undefined })} />
                  {consultation.date_limite_questions && (
                    <button type="button" className="underline" onClick={() => update({ ...consultation, date_limite_questions: undefined })}>Retirer</button>
                  )}
                </label>
              </div>
              <button onClick={() => setShowQRForm(!showQRForm)} className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700">
                <IconPlus size={13} /> Nouvelle question
              </button>
            </div>

            {showQRForm && (
              <div className="p-5 bg-[var(--tblr-surface-2)] border-b border-[var(--tblr-border)] space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <select className="text-sm px-3 py-2 border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none"
                    value={qrForm.entreprise_id}
                    onChange={e => setQrForm({ ...qrForm, entreprise_id: e.target.value })}>
                    <option value="">— Entreprise —</option>
                    {consultation.entreprises.map(e => <option key={e.id} value={e.id}>{e.nom}</option>)}
                  </select>
                  <label className="flex items-center gap-2 text-xs text-[var(--tblr-muted)] cursor-pointer">
                    <input type="checkbox" checked={qrForm.publique} onChange={e => setQrForm({ ...qrForm, publique: e.target.checked })} className="rounded w-4 h-4" />
                    Réponse publique (visible par tous)
                  </label>
                </div>
                <textarea className="w-full text-sm px-3 py-2 border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none resize-none h-20"
                  placeholder="Question de l'entreprise…"
                  value={qrForm.question} onChange={e => setQrForm({ ...qrForm, question: e.target.value })} />
                <textarea className="w-full text-sm px-3 py-2 border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none resize-none h-16"
                  placeholder="Réponse (optionnel pour l'instant)…"
                  value={qrForm.reponse} onChange={e => setQrForm({ ...qrForm, reponse: e.target.value })} />
                <div className="flex gap-2 justify-end">
                  <button onClick={() => setShowQRForm(false)} className="px-3 py-1.5 text-xs text-[var(--tblr-muted)]">Annuler</button>
                  <button onClick={() => {
                    if (!qrForm.question.trim()) return;
                    const entreprise = consultation.entreprises.find(e => e.id === qrForm.entreprise_id);
                    const newQ: QuestionReponse = {
                      id: crypto.randomUUID(),
                      entreprise_id: qrForm.entreprise_id,
                      entreprise_nom: entreprise?.nom || 'Anonyme',
                      question: qrForm.question,
                      date_question: new Date().toISOString().split('T')[0],
                      reponse: qrForm.reponse || undefined,
                      date_reponse: qrForm.reponse ? new Date().toISOString().split('T')[0] : undefined,
                      publique: qrForm.publique,
                    };
                    update({ ...consultation, questions: [...consultation.questions, newQ] });
                    setQrForm({ entreprise_id: '', question: '', reponse: '', publique: false });
                    setShowQRForm(false);
                  }} className="px-4 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-bold">Enregistrer</button>
                </div>
              </div>
            )}

            <div className="divide-y divide-[var(--tblr-border)]">
              {consultation.questions.map(q => (
                <div key={q.id} className="p-5">
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className="text-xs font-bold text-zinc-700 dark:text-zinc-300">{q.entreprise_nom}</span>
                        <span className="text-[0.6875rem] text-[var(--tblr-muted)]">{new Date(q.date_question).toLocaleDateString('fr-FR')}</span>
                        {q.publique && <span className="text-[0.6875rem] px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 font-bold">Publique</span>}
                        {q.source === 'depot' && <span className="text-[0.6875rem] px-1.5 py-0.5 rounded-full bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 font-bold">Page de dépôt</span>}
                        {q.lot_id && (() => { const l = lots.find(x => x.id === q.lot_id); return l ? <span className="text-[0.6875rem] text-[var(--tblr-muted)]">Lot {l.lot_number}</span> : null; })()}
                      </div>
                      {q.objet && <p className="text-xs font-semibold mb-1">{q.objet}</p>}
                      <p className="text-sm text-zinc-700 dark:text-zinc-300 bg-[var(--tblr-surface-2)] rounded-lg px-3 py-2 whitespace-pre-line">{q.question}</p>
                      <label className="mt-1.5 inline-flex items-center gap-1.5 text-[0.6875rem] text-[var(--tblr-muted)] cursor-pointer">
                        <input type="checkbox" className="rounded w-3.5 h-3.5" checked={q.publique}
                          onChange={e => update({ ...consultation, questions: consultation.questions.map(x => (x.id === q.id ? { ...x, publique: e.target.checked } : x)) })} />
                        Réponse communiquée à toutes les entreprises du lot (sans citer l'auteur)
                      </label>
                      {q.reponse ? (
                        <div className="mt-2 ml-4 pl-3 border-l-2 border-blue-300">
                          <p className="text-xs text-[var(--tblr-muted)] mb-0.5">Réponse — {q.date_reponse && new Date(q.date_reponse).toLocaleDateString('fr-FR')}</p>
                          <p className="text-sm text-blue-700 dark:text-blue-300">{q.reponse}</p>
                          {reponseDiffusable(q) && (
                            <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                              <button type="button" onClick={() => setDiffusionPour(q.id)}
                                className="text-xs px-2.5 py-1 rounded-lg font-bold border border-[var(--tblr-border)] hover:bg-zinc-50 dark:hover:bg-zinc-800 flex items-center gap-1">
                                <IconSend size={11} /> Diffuser par mail
                              </button>
                              {q.diffusee_le && (
                                <span className="text-[0.6875rem] text-[var(--tblr-muted)]">
                                  Diffusée le {new Date(q.diffusee_le).toLocaleDateString('fr-FR')} à {(q.diffusee_a ?? []).length} entreprise{(q.diffusee_a ?? []).length > 1 ? 's' : ''}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        repondreId === q.id ? (
                          <div className="mt-2 ml-4 space-y-2">
                            <textarea className="w-full text-sm px-3 py-2 border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none resize-none h-16"
                              placeholder="Votre réponse…"
                              onChange={e => {
                                const qs = consultation.questions.map(x => x.id === q.id ? { ...x, _draft: e.target.value } : x);
                                setConsultation({ ...consultation, questions: qs });
                              }} />
                            <div className="flex gap-2">
                              <button onClick={() => setRepondreId(null)} className="text-xs text-[var(--tblr-muted)] px-2 py-1">Annuler</button>
                              <button onClick={() => {
                                const qs = consultation.questions.map(x => {
                                  if (x.id !== q.id) return x;
                                  const { _draft, ...rest } = x as any;
                                  return { ...rest, reponse: _draft || '', date_reponse: new Date().toISOString().split('T')[0] };
                                });
                                update({ ...consultation, questions: qs });
                                setRepondreId(null);
                              }} className="text-xs px-3 py-1 bg-blue-600 text-white rounded-lg font-bold">Répondre</button>
                            </div>
                          </div>
                        ) : (
                          <button onClick={() => setRepondreId(q.id)} className="mt-2 ml-4 text-xs text-blue-500 hover:text-blue-700 flex items-center gap-1">
                            <IconSend size={11} /> Répondre
                          </button>
                        )
                      )}
                    </div>
                    <button onClick={() => {
                      update({ ...consultation, questions: consultation.questions.filter(x => x.id !== q.id) });
                      // Une question de la page de dépôt quitte aussi la boîte de réception, sinon elle serait reprise au prochain chargement.
                      if (q.source === 'depot') void apiFetch(`/api/projects/${projectId}/depot/questions/${encodeURIComponent(q.id)}`, { method: 'DELETE' }).catch(() => {});
                    }} className="p-1 text-zinc-300 hover:text-red-500 flex-shrink-0" aria-label="Supprimer la question"><IconTrash size={13} /></button>
                  </div>
                </div>
              ))}
              {consultation.questions.length === 0 && <div className="px-4 py-8 text-center text-[var(--tblr-muted)] italic text-sm">Aucune question enregistrée.</div>}
            </div>
            {(() => {
              const q = consultation.questions.find(x => x.id === diffusionPour);
              if (!q || !reponseDiffusable(q)) return null;
              return (
                <DceEnvoiGroupeDialog
                  titre="Diffuser la réponse par mail"
                  mode="reponse"
                  dejaDiffusee={new Set(q.diffusee_a ?? [])}
                  entreprises={entreprisesDeLaReponse(consultation.entreprises, q)}
                  contexte={{
                    projectId, projectName, lots, pieces: [], documents: [], depotActif: false,
                    questionReponse: { objet: q.objet, question: q.question, reponse: q.reponse as string },
                  }}
                  // Mise à jour fonctionnelle : la fenêtre reste ouverte pendant plusieurs envois et plusieurs rendus.
                  onEnvoye={entrepriseId => {
                    editVersion.current += 1;
                    setDirty(true);
                    setConsultation(prev => ({
                      ...prev,
                      questions: prev.questions.map(x => (x.id === q.id ? marquerDiffusee(x, entrepriseId, todayIso()) : x)),
                    }));
                  }}
                  onClose={() => setDiffusionPour(null)}
                />
              );
            })()}
          </div>
        </div>
      )}

      {/* ── Phase 4 : Collecte des offres ─────────────────────────────── */}
      {phase === 'collecte' && (
        <div className="space-y-6">
          <DepotsRecusPanel
            projectId={projectId}
            depot={depot}
            lots={lots}
            contacts={allContacts}
            consultation={consultation as any}
            onChangeConsultation={next => update(next as Consultation)}
            onImporterActe={res => update({ ...consultation, entreprises: res.entreprises as EntrepriseConsultee[], offres: res.offres as Offre[] })}
            onOpenSettings={() => setReglagesDepotOuverts(true)}
            onImporterOffre={() => setImportOuvert({})}
            importIndisponible={docs.document ? undefined : docs.chargement ? 'Lecture du document de référence…' : (problemeDocument ?? `Le ${libelleDocument} n’est pas disponible (onglet PRO)`)}
            onSaisirDetail={(entrepriseId, lotId) => {
              const e = consultation.entreprises.find(x => x.id === entrepriseId);
              if (!e) return;
              if (!lotDocumentDe(lotId)) { window.alert(`Aucun lot du ${libelleDocument} n’est rattaché à ce lot (onglet PRO) : la saisie poste par poste est impossible.`); return; }
              setSaisieOuverte({ lotId, entreprise: e });
            }}
          />
          <OffresHorsPlateformePanel
            projectId={projectId}
            offres={offresRecues(consultation)}
            lots={lots}
            consultation={consultation as any}
            onChangeConsultation={next => update(next as Consultation)}
            onMarquer={(id, statut) => update(marquerOffreRecue(consultation, id, statut))}
            onMarquerPlusieurs={(ids, statut) => update(marquerOffresRecues(consultation, ids, statut))}
            onClasser={(id, nature) => update(classerOffreRecue(consultation, id, nature))}
            onRetirer={id => update(retirerOffreRecue(consultation, id))}
          />
          <RegularisationPanel
            projectId={projectId}
            candidats={consultation.offres.flatMap(o => {
              const entreprise = consultation.entreprises.find(e => e.id === o.entreprise_id);
              const lot = lots.find(l => l.id === o.lot_id);
              if (!entreprise || !lot) return [];
              return irregularitesActives(o).map(i => ({
                lotId: lot.id, lotLibelle: `Lot ${lot.lot_number ?? ''}`.trim(), entrepriseId: entreprise.id,
                entrepriseNom: entreprise.nom, offreId: o.id, code: i.code, motif: i.motif,
              }));
            })}
            nomEntreprise={id => consultation.entreprises.find(e => e.id === id)?.nom ?? 'Entreprise'}
            libelleLot={id => { const l = lots.find(x => x.id === id); return l ? `Lot ${l.lot_number ?? ''}`.trim() : 'Lot'; }}
          />
          {/* Document de référence : ses articles et son estimation servent à saisir et comparer les offres poste par poste. */}
          <div className="rounded-lg p-4 flex flex-wrap items-center justify-between gap-3" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
            <div className="min-w-0">
              <p className="text-sm font-bold text-[var(--tblr-text)]">Saisie poste par poste</p>
              <p className="text-[0.6875rem] text-[var(--tblr-muted)]">
                {docs.chargement
                  ? 'Lecture du document de référence…'
                  : docs.document
                    ? `Les prix unitaires se saisissent ou s’importent sur les articles du ${libelleDocument}, et se comparent à son estimation.`
                    : 'Seul le total du lot peut être saisi tant que le document de référence n’est pas disponible.'}
              </p>
              {problemeDocument && (
                <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs font-bold text-red-600 dark:text-red-400">
                  <IconAlertTriangle size={13} className="shrink-0" />
                  <span>{problemeDocument}</span>
                  {autreExiste !== false && (
                    <button
                      type="button" onClick={() => update({ ...consultation, document_reference: autreCible })}
                      className="px-2.5 py-1 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 text-[var(--tblr-text)] hover:bg-zinc-200 dark:hover:bg-zinc-700"
                    >
                      Passer au {libelleAutre}
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg overflow-hidden border border-[var(--tblr-border)]" role="group" aria-label="Document de référence">
                {(['dpgf', 'bpu'] as const).map(c => (
                  <button
                    key={c} type="button" aria-pressed={cibleDocument === c}
                    disabled={c === autreCible && autreExiste === false}
                    title={c === autreCible && autreExiste === false ? `Cette affaire n’a pas de ${libelleAutre} (onglet PRO)` : undefined}
                    onClick={() => cibleDocument !== c && update({ ...consultation, document_reference: c })}
                    className={cn('px-3 py-1.5 text-xs font-bold', c === 'bpu' && 'border-l border-[var(--tblr-border)]', cibleDocument === c ? 'bg-[var(--tblr-primary-lt)] text-[var(--tblr-primary)]' : 'bg-[var(--tblr-surface)]')}
                  >
                    {c === 'dpgf' ? 'DPGF' : 'Bordereau'}
                  </button>
                ))}
              </div>
              <button
                type="button" disabled={!docs.document} onClick={() => setImportOuvert({})}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-50 transition"
              >
                <IconDownload size={13} className="rotate-180" /> Importer un bordereau chiffré
              </button>
            </div>
          </div>
          {lots.map(lot => {
            const lotDoc = lotDocumentDe(lot.id);
            // Seules les entreprises ayant remis une offre (dépôt ArchiOffice, remise hors ArchiOffice,
            // réception datée) figurent au détail ; une entreprise dont des prix sont saisis n'en sort jamais.
            const { avecOffre, sansOffre } = remisesDuLot(lot.id);
            const tousAffiches = lotsTousConsultes.has(lot.id);
            const entreprisesLot = tousAffiches ? [...avecOffre, ...sansOffre] : avecOffre;
            const nbConsultees = avecOffre.length + sansOffre.length;
            return (
              <div key={lot.id} className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
                <div className={cn('p-5', !lotsReplies.has(lot.id) && 'border-b border-[var(--tblr-border)]')}>
                  <h3 className="text-sm font-bold text-[var(--tblr-text)]">
                    <button
                      type="button" aria-expanded={!lotsReplies.has(lot.id)} onClick={() => basculerLot(lot.id)}
                      className="flex items-center gap-2 w-full text-left"
                    >
                      <IconChevronDown size={16} className={cn('shrink-0 transition-transform', lotsReplies.has(lot.id) && '-rotate-90')} />
                      <span className="px-2 py-0.5 rounded-lg bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 text-[0.6875rem] font-black">Lot {lot.lot_number}</span>
                      {lot.lot_title}
                    </button>
                  </h3>
                  <div className="flex items-center justify-between gap-3 mt-0.5">
                    <p className="text-[0.6875rem] text-[var(--tblr-muted)]">
                      {avecOffre.length} offre(s) remise(s) sur {nbConsultees} entreprise(s) consultée(s)
                      {sansOffre.length > 0 && (
                        <button type="button" onClick={() => basculerTousConsultes(lot.id)} className="ml-2 font-bold text-[var(--tblr-primary)] hover:underline">
                          {tousAffiches ? 'Masquer les entreprises sans offre' : `Afficher aussi les ${sansOffre.length} sans offre`}
                        </button>
                      )}
                    </p>
                    <button
                      onClick={() => demanderMiseEnPage({
                        document: 'pv', titre: `PV d'ouverture, lot ${lot.lot_number}`, sautPour: 'chaque lot',
                        action: m => genererPVOuverture(lots, consultation, projectName, settings ?? {}, lot.id, m),
                      })}
                      className="flex items-center gap-1.5 px-3 py-1 rounded-lg text-[0.6875rem] font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition"
                    >
                      <IconDownload size={12} /> PV d'ouverture
                    </button>
                  </div>
                </div>
                {!lotsReplies.has(lot.id) && (<div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[600px]">
                    <thead className="bg-[var(--tblr-surface-2)]">
                      <tr>
                        <th className="px-4 py-2.5 text-left text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Entreprise</th>
                        <th className="px-4 py-2.5 text-left text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Mode de saisie</th>
                        <th className="px-4 py-2.5 text-right text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Montant HT (€)</th>
                        <th className="px-4 py-2.5 text-center text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Note technique /100</th>
                        <th className="px-4 py-2.5 text-center text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Conforme</th>
                        <th className="px-4 py-2.5 text-left text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Motif NC</th>
                        <th className="px-4 py-2.5 text-left text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Offre partielle</th>
                        <th className="px-4 py-2.5 text-center text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">Options / variantes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--tblr-border)]">
                      {entreprisesLot.map(entreprise => {
                        const offre = consultation.offres.find(o => o.lot_id === lot.id && o.entreprise_id === entreprise.id)
                          || { id: crypto.randomUUID(), lot_id: lot.id, entreprise_id: entreprise.id, montant_base: 0, note_technique: 0, conforme: true, motif_nc: '' };
                        const updateOffre = (updates: Partial<Offre>) => {
                          const existing = consultation.offres.find(o => o.lot_id === lot.id && o.entreprise_id === entreprise.id);
                          let newOffres;
                          if (existing) {
                            newOffres = consultation.offres.map(o => o.lot_id === lot.id && o.entreprise_id === entreprise.id ? { ...o, ...updates } : o);
                          } else {
                            newOffres = [...consultation.offres, { ...offre, ...updates }];
                          }
                          update({ ...consultation, offres: newOffres });
                        };
                        const modeLigne = modeDe(lot.id, entreprise.id);
                        const cleLignes = `${lot.id}:${entreprise.id}`;
                        const negOffre = trouverNegociation(consultation.negociations, lot.id, entreprise.id);
                        const nbLignes = negOffre?.lignes.length ?? 0;
                        return (
                          <React.Fragment key={entreprise.id}>
                          <tr className={cn('hover:bg-zinc-50 dark:hover:bg-zinc-800/30', !offre.conforme && 'bg-red-50/50 dark:bg-red-900/10')}>
                            <td className="px-4 py-3 font-medium text-zinc-800 dark:text-zinc-200">{entreprise.nom}</td>
                            <td className="px-4 py-3">
                              <div className="inline-flex rounded-lg overflow-hidden border border-[var(--tblr-border)]" role="group" aria-label={`Mode de saisie de ${entreprise.nom}`}>
                                <button
                                  type="button" aria-pressed={modeLigne === 'total'} onClick={() => modeLigne !== 'total' && changerMode(lot.id, entreprise.id, 'total')}
                                  className={cn('px-2.5 py-1 text-xs font-bold', modeLigne === 'total' ? 'bg-[var(--tblr-primary-lt)] text-[var(--tblr-primary)]' : 'bg-[var(--tblr-surface)]')}
                                >Total du lot</button>
                                <button
                                  type="button" aria-pressed={modeLigne === 'postes'} disabled={!lotDoc}
                                  title={lotDoc ? undefined : (problemeDocument ?? `Aucun lot du ${libelleDocument} n’est rattaché à ce lot (onglet PRO)`)}
                                  onClick={() => modeLigne !== 'postes' && changerMode(lot.id, entreprise.id, 'postes')}
                                  className={cn('px-2.5 py-1 text-xs font-bold border-l border-[var(--tblr-border)] disabled:opacity-40', modeLigne === 'postes' ? 'bg-[var(--tblr-primary-lt)] text-[var(--tblr-primary)]' : 'bg-[var(--tblr-surface)]')}
                                >Poste par poste</button>
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              {modeLigne === 'postes' ? (
                                <div className="text-right">
                                  <div className="font-bold tabular-nums text-sm">{offre.montant_base ? fmt(offre.montant_base) : <span className="text-[var(--tblr-muted)]">·</span>}</div>
                                  <div className="text-[0.6875rem] text-[var(--tblr-muted)]">{remiseActive(offre.remise) ? 'après remise, d’après les postes' : 'calculé d’après les postes'}</div>
                                  <div className="flex justify-end gap-1.5 mt-1.5">
                                    <button type="button" onClick={() => setSaisieOuverte({ lotId: lot.id, entreprise })}
                                      className="px-2.5 py-1 rounded-lg text-xs font-bold bg-[var(--tblr-primary)] text-white hover:opacity-90">Saisir les postes</button>
                                    <button type="button" onClick={() => setImportOuvert({ entreprise, lotId: lot.id })}
                                      className="px-2.5 py-1 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700">Importer</button>
                                  </div>
                                </div>
                              ) : (
                                <input type="number" min={0} step={100}
                                  aria-label={remiseActive(offre.remise) ? `Montant HT avant remise, ${entreprise.nom}` : `Montant HT, ${entreprise.nom}`}
                                  className="w-full text-right px-2 py-1.5 text-sm border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none focus:ring-2 focus:ring-blue-500"
                                  value={brutDeOffre(offre) || ''}
                                  onChange={e => updateOffre({ ...montantsAvecRemise(parseFloat(e.target.value) || 0, offre.remise), mode_saisie: 'total' })}
                                  placeholder="0.00" />
                              )}
                              <div className="mt-1.5 flex flex-wrap items-center justify-end gap-1.5 text-[0.6875rem] text-[var(--tblr-muted)]">
                                <span className="font-medium">Remise commerciale</span>
                                <RemiseInput
                                  label={`Remise commerciale, ${entreprise.nom}`} remise={offre.remise}
                                  onChange={r => updateOffre(montantsAvecRemise(brutDeOffre(offre), r))}
                                />
                              </div>
                              {remiseActive(offre.remise) && offre.montant_brut != null && (
                                <div className="mt-1 text-right text-[0.6875rem] tabular-nums text-[var(--tblr-muted)]">
                                  {fmt(offre.montant_brut)} − {fmt(montantRemise(offre.montant_brut, offre.remise))} ({libelleRemise(offre.remise)}) = <span className="font-bold text-[var(--tblr-text)]">{fmt(offre.montant_base)}</span>
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <input type="number" min={0} max={100}
                                className="w-20 mx-auto block text-center px-2 py-1.5 text-sm border border-[var(--tblr-border)] rounded-lg bg-white dark:bg-zinc-900 outline-none focus:ring-2 focus:ring-blue-500"
                                value={offre.note_technique || ''}
                                onChange={e => updateOffre({ note_technique: parseFloat(e.target.value) || 0 })}
                                placeholder="—" />
                            </td>
                            <td className="px-4 py-3 text-center">
                              <input type="checkbox" checked={!!offre.conforme}
                                disabled={aIrregulariteActive(offre)}
                                title={aIrregulariteActive(offre) ? 'Signalement actif : levez-le avec un motif écrit' : undefined}
                                onChange={e => updateOffre({ conforme: e.target.checked })}
                                className="w-4 h-4 rounded accent-green-600" />
                            </td>
                            <td className="px-4 py-3">
                              <OffreRegularite
                                projectId={projectId} lotId={lot.id} entrepriseId={entreprise.id} entrepriseNom={entreprise.nom}
                                offre={offre} onChange={o => updateOffre(o as Partial<Offre>)} />
                              <PiecesOffrePanel
                                projectId={projectId} lotId={lot.id} entrepriseId={entreprise.id} entrepriseNom={entreprise.nom}
                                pieces={offre.pieces ?? []}
                                limite={{ date: consultation.marche?.rc_date_limite, heure: consultation.marche?.rc_heure_limite }}
                                onChange={pieces => updateOffre({ pieces })} />
                              {!offre.conforme && !aIrregulariteActive(offre) && (
                                <input className="w-full text-xs px-2 py-1.5 border border-red-200 dark:border-red-800 rounded-lg bg-white dark:bg-zinc-900 outline-none"
                                  placeholder="Motif de non-conformité"
                                  value={offre.motif_nc || ''}
                                  onChange={e => updateOffre({ motif_nc: e.target.value })} />
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <label className="inline-flex items-center gap-1.5 text-xs font-bold cursor-pointer">
                                <input type="checkbox" checked={!!offre.partielle}
                                  onChange={e => updateOffre({ partielle: e.target.checked, ...(e.target.checked ? {} : { perimetre: '' }) })}
                                  className="w-4 h-4 rounded accent-amber-600" />
                                Partielle
                              </label>
                              {offre.partielle && (
                                <input className="mt-1.5 w-full min-w-[9rem] text-xs px-2 py-1.5 border border-amber-300 dark:border-amber-700 rounded-lg bg-white dark:bg-zinc-900 outline-none"
                                  placeholder="Périmètre (ex. chape uniquement)" aria-label={`Périmètre de l'offre partielle de ${entreprise.nom}`}
                                  value={offre.perimetre || ''}
                                  onChange={e => updateOffre({ perimetre: e.target.value })} />
                              )}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <button
                                type="button" aria-expanded={lignesOuvertes.has(cleLignes)} onClick={() => basculerLignes(cleLignes)}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition"
                              >
                                <IconAdjustments size={12} /> {nbLignes > 0 ? `${nbLignes} ligne${nbLignes > 1 ? 's' : ''}` : 'Ajouter'}
                              </button>
                            </td>
                          </tr>
                          {lignesOuvertes.has(cleLignes) && (
                            <tr className="bg-[var(--tblr-surface-2)]/40">
                              <td colSpan={8} className="px-4 py-3">
                                <LignesOffreEditor
                                  lotId={lot.id} entrepriseId={entreprise.id} negociations={consultation.negociations}
                                  onChange={negociations => update({ ...consultation, negociations })}
                                />
                              </td>
                            </tr>
                          )}
                          </React.Fragment>
                        );
                      })}
                      {entreprisesLot.length === 0 && (
                        <tr><td colSpan={8} className="px-4 py-6 text-center text-[var(--tblr-muted)] italic text-sm">
                          {nbConsultees === 0
                            ? 'Aucune entreprise affectée à ce lot (phase 1).'
                            : 'Aucune offre remise sur ce lot. Une offre déposée sur l’espace de dépôt apparaît ici d’elle-même ; pour une offre reçue autrement, cochez « Offre remise hors ArchiOffice » dans le statut de l’entreprise (liste des entreprises consultées).'}
                        </td></tr>
                      )}
                    </tbody>
                  </table>
                </div>)}
              </div>
            );
          })}
          {lots.length === 0 && <div className="rounded-lg p-8 text-center text-[var(--tblr-muted)] italic" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>Aucun lot défini. Créez les lots en phase 1.</div>}

          {/* ── Comparatif des prix unitaires, lu dans les offres du document de référence ── */}
          <ComparatifPrixUnitaires
            lots={lots}
            documentLots={lotsDocument}
            offres={docs.offres}
            entreprisesDuLot={entreprisesAvecOffreDuLot}
            documentLabel={libelleDocument}
            onExport={() => generateComparatifExcel(lots, consultationCourante, projectName, settings ?? {})}
            base={consultation.base_quantites ?? 'moe'}
            onChangeBase={changerBaseQuantites}
            onAccepterQuantite={(lotId, entrepriseId, ligneId, accepte) => { void accepterQuantite(lotId, entrepriseId, ligneId, accepte); }}
            reponses={reponsesQuantites}
            onAppliquerReponses={(lotId, entrepriseId) => { void appliquerReponsesQuantites(lotId, entrepriseId); }}
            nbADemander={Object.keys(quantitesAConfirmerParEntreprise).length}
            onDemanderConfirmation={() => setConfirmationQuantites(true)}
            onRattacher={rattacherPostes}
          />
          {confirmationQuantites && (
            <DceEnvoiGroupeDialog
              titre="Demander aux entreprises de confirmer leurs quantités"
              mode="quantites"
              entreprises={consultation.entreprises.filter(e => !!quantitesAConfirmerParEntreprise[e.id])}
              contexte={{
                projectId, projectName, lots, pieces: [], documents: [], depotActif: !!depot.eligibilite?.eligible,
                depotIndisponible: depot.eligibilite?.message, deadlineAt: depot.deadlineAt, quantites: quantitesAConfirmerParEntreprise,
              }}
              onEnvoye={entrepriseId => {
                editVersion.current += 1;
                setDirty(true);
                setConsultation(prev => ({
                  ...prev,
                  entreprises: prev.entreprises.map(e => (e.id === entrepriseId ? { ...e, ...marquageEnvoi(e, 'quantites', todayIso(), false) } : e)),
                }));
              }}
              onClose={() => setConfirmationQuantites(false)}
            />
          )}

          {/* ── Comparatif manuel : seulement pour les lots sans article de référence ── */}
          {lotsSansDocument.length > 0 && (
          <div className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
            <div className="p-5 border-b border-[var(--tblr-border)] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[var(--tblr-text)] uppercase tracking-wider flex items-center gap-2">
                  <IconScale size={15} /> Comparatif manuel
                </h3>
                <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5">Lots sans article dans le {libelleDocument} : tableau article par article saisi à la main</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    // Auto-fill lot totals from offres into comparatif
                    const comp: ComparatifLot[] = lotsSansDocument.map(lot => {
                      const existing = (consultation.comparatif || []).find(cl => cl.lot_id === lot.id);
                      const articles: ComparatifArticle[] = existing?.articles || [];
                      // Ensure a sous-total-lot row exists
                      const hasTotalRow = articles.some(a => a.is_subtotal && a.code === '__lot_total__');
                      const totalRow: ComparatifArticle = hasTotalRow
                        ? articles.find(a => a.is_subtotal && a.code === '__lot_total__')!
                        : { id: crypto.randomUUID(), code: '__lot_total__', titre: 'Sous-total du lot HT', is_subtotal: true, prix: {} };
                      // Fill prices from offres
                      const newPrix: Record<string, number> = { ...totalRow.prix };
                      consultation.offres.filter(o => o.lot_id === lot.id).forEach(o => {
                        if (o.montant_base) newPrix[o.entreprise_id] = o.montant_base;
                      });
                      const newTotalRow = { ...totalRow, prix: newPrix };
                      const filtered = articles.filter(a => !(a.is_subtotal && a.code === '__lot_total__'));
                      return { lot_id: lot.id, articles: [...filtered, newTotalRow] };
                    });
                    update({
                      ...consultation,
                      comparatif: [...(consultation.comparatif || []).filter(c => !lotsSansDocument.some(l => l.id === c.lot_id)), ...comp],
                    });
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 transition"
                >
                  <IconCheck size={13} /> Auto-remplir totaux
                </button>
                <button
                  onClick={() => generateComparatifExcel(lots, consultationCourante, projectName, settings ?? {})}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-green-600 text-white hover:bg-green-700 transition"
                >
                  <IconDownload size={13} /> Export Excel
                </button>
                <button
                  onClick={() => setShowComparatif(!showComparatif)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 hover:bg-blue-200 transition"
                >
                  {showComparatif ? <IconX size={13} /> : <IconEye size={13} />}
                  {showComparatif ? 'Masquer' : 'Afficher'}
                </button>
              </div>
            </div>

            {showComparatif && (
              <div className="p-5 space-y-6">
                {lotsSansDocument.map(lot => {
                  const cl: ComparatifLot = (consultation.comparatif || []).find(c => c.lot_id === lot.id) || { lot_id: lot.id, articles: [] };
                  const entreprisesLot = consultation.entreprises.filter(e => e.lots_ids.includes(lot.id));
                  const isExpanded = expandedComparatifLots.has(lot.id);

                  const updateCL = (newArticles: ComparatifArticle[]) => {
                    const newComp = (consultation.comparatif || []).filter(c => c.lot_id !== lot.id);
                    newComp.push({ lot_id: lot.id, articles: newArticles });
                    update({ ...consultation, comparatif: newComp });
                  };

                  const updateArticle = (idx: number, patch: Partial<ComparatifArticle>) => {
                    const arts = [...cl.articles];
                    arts[idx] = { ...arts[idx], ...patch };
                    updateCL(arts);
                  };

                  const updatePrix = (idx: number, entrepriseId: string, val: number) => {
                    const arts = [...cl.articles];
                    arts[idx] = { ...arts[idx], prix: { ...arts[idx].prix, [entrepriseId]: val } };
                    updateCL(arts);
                  };

                  const removeArticle = (idx: number) => {
                    updateCL(cl.articles.filter((_, i) => i !== idx));
                  };

                  const addSection = () => {
                    const art: ComparatifArticle = { id: crypto.randomUUID(), code: '', titre: 'Nouvelle section', is_section_header: true, prix: {} };
                    updateCL([...cl.articles, art]);
                  };

                  const addArticle = () => {
                    const art: ComparatifArticle = { id: crypto.randomUUID(), code: '', titre: '', estimatif: undefined, prix: {} };
                    updateCL([...cl.articles, art]);
                  };

                  const addSubtotal = () => {
                    const art: ComparatifArticle = { id: crypto.randomUUID(), code: '', titre: 'Sous-total HT', is_subtotal: true, prix: {} };
                    updateCL([...cl.articles, art]);
                  };

                  return (
                    <div key={lot.id} className="border border-[var(--tblr-border)] rounded-lg overflow-hidden">
                      <div
                        className="flex items-center justify-between px-4 py-3 bg-[var(--tblr-surface-2)] cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                        onClick={() => setExpandedComparatifLots(prev => {
                          const next = new Set(prev);
                          next.has(lot.id) ? next.delete(lot.id) : next.add(lot.id);
                          return next;
                        })}
                      >
                        <div className="flex items-center gap-2">
                          {isExpanded ? <IconChevronRight size={14} className="rotate-90 transition-transform" /> : <IconChevronRight size={14} className="transition-transform" />}
                          <span className="text-xs font-black text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded-lg bg-blue-100 dark:bg-blue-900/30">Lot {lot.lot_number}</span>
                          <span className="text-sm font-bold text-zinc-800 dark:text-zinc-200">{lot.lot_title}</span>
                          <span className="text-[0.6875rem] text-[var(--tblr-muted)]">({cl.articles.length} lignes)</span>
                        </div>
                        <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                          <button onClick={addSection} className="px-2 py-1 text-[0.6875rem] font-bold rounded bg-zinc-200 dark:bg-zinc-700 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-300">+ Section</button>
                          <button onClick={addArticle} className="px-2 py-1 text-[0.6875rem] font-bold rounded bg-blue-100 text-blue-700 hover:bg-blue-200">+ Article</button>
                          <button onClick={addSubtotal} className="px-2 py-1 text-[0.6875rem] font-bold rounded bg-amber-100 text-amber-700 hover:bg-amber-200">+ Sous-total</button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs" style={{ minWidth: `${300 + entreprisesLot.length * 140}px` }}>
                            <thead className="bg-zinc-100 dark:bg-zinc-800">
                              <tr>
                                <th className="px-3 py-2 text-left font-bold text-[var(--tblr-muted)] w-20">Code</th>
                                <th className="px-3 py-2 text-left font-bold text-[var(--tblr-muted)]">Désignation</th>
                                <th className="px-3 py-2 text-right font-bold text-[var(--tblr-muted)] w-28">Estimatif HT</th>
                                {entreprisesLot.map(e => (
                                  <th key={e.id} className="px-3 py-2 text-right font-bold text-zinc-700 dark:text-zinc-300 w-36 whitespace-nowrap">{e.nom}</th>
                                ))}
                                <th className="w-8"></th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--tblr-border)]">
                              {cl.articles.map((article, idx) => {
                                if (article.is_section_header) {
                                  return (
                                    <tr key={article.id} className="bg-blue-50 dark:bg-blue-900/10">
                                      <td className="px-3 py-2">
                                        <input className="w-full bg-transparent text-[0.6875rem] font-bold text-blue-600 outline-none border-b border-blue-200 dark:border-blue-800"
                                          value={article.code} onChange={e => updateArticle(idx, { code: e.target.value })} placeholder="Réf." />
                                      </td>
                                      <td colSpan={2 + entreprisesLot.length} className="px-3 py-2">
                                        <input className="w-full bg-transparent text-xs font-bold text-blue-700 dark:text-blue-300 uppercase outline-none"
                                          value={article.titre} onChange={e => updateArticle(idx, { titre: e.target.value })} />
                                      </td>
                                      <td className="px-2 py-2 text-right">
                                        <button onClick={() => removeArticle(idx)} className="p-0.5 text-zinc-300 hover:text-red-500"><IconTrash size={11} /></button>
                                      </td>
                                    </tr>
                                  );
                                }
                                if (article.is_subtotal) {
                                  return (
                                    <tr key={article.id} className="bg-amber-50 dark:bg-amber-900/10 font-bold">
                                      <td className="px-3 py-2 text-[var(--tblr-muted)] text-[0.6875rem]">{article.code !== '__lot_total__' ? article.code : ''}</td>
                                      <td className="px-3 py-2">
                                        <input className="w-full bg-transparent text-xs font-bold text-amber-700 dark:text-amber-400 outline-none"
                                          value={article.titre} onChange={e => updateArticle(idx, { titre: e.target.value })} readOnly={article.code === '__lot_total__'} />
                                      </td>
                                      <td className="px-3 py-2 text-right text-[var(--tblr-muted)]">—</td>
                                      {entreprisesLot.map(e => (
                                        <td key={e.id} className="px-3 py-2 text-right">
                                          <input type="number" min={0} step={100}
                                            className="w-full text-right px-1.5 py-1 border border-amber-200 dark:border-amber-700 rounded bg-white dark:bg-zinc-900 outline-none focus:ring-1 focus:ring-amber-400 text-xs font-bold"
                                            value={article.prix[e.id] ?? ''}
                                            onChange={ev => updatePrix(idx, e.id, parseFloat(ev.target.value) || 0)}
                                            placeholder="—" />
                                        </td>
                                      ))}
                                      <td className="px-2 py-2 text-right">
                                        {article.code !== '__lot_total__' && (
                                          <button onClick={() => removeArticle(idx)} className="p-0.5 text-zinc-300 hover:text-red-500"><IconTrash size={11} /></button>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                }
                                return (
                                  <tr key={article.id}
                                      className={article.ajoute_par
                                        ? 'bg-violet-50 dark:bg-violet-900/15 hover:bg-violet-100/70 dark:hover:bg-violet-900/25'
                                        : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/30'}>
                                    <td className="px-3 py-2">
                                      <input className="w-full text-[0.6875rem] px-1.5 py-1 border border-[var(--tblr-border)] rounded bg-white dark:bg-zinc-900 outline-none focus:ring-1 focus:ring-blue-400"
                                        value={article.code} onChange={e => updateArticle(idx, { code: e.target.value })} placeholder="1.3.1" />
                                    </td>
                                    <td className="px-3 py-2">
                                      <input className="w-full text-xs px-1.5 py-1 border border-[var(--tblr-border)] rounded bg-white dark:bg-zinc-900 outline-none focus:ring-1 focus:ring-blue-400"
                                        value={article.titre} onChange={e => updateArticle(idx, { titre: e.target.value })} placeholder="Désignation de l'article" />
                                      {article.ajoute_par && (
                                        <span className="mt-1 inline-block rounded px-1.5 py-0.5 text-[0.6875rem] font-semibold bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200"
                                              title="Ce poste n'était pas prévu au marché : l'entreprise l'a ajouté à son offre.">
                                          Ajouté par {article.ajoute_par}
                                        </span>
                                      )}
                                      {article.propositions?.map(p => (
                                        <span key={`${p.entrepriseId}-${p.designation}`} className="mt-1 block rounded px-1.5 py-0.5 text-[0.6875rem] bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200"
                                              title={p.designation}>
                                          Proposition de {p.entrepriseNom} rattachée : {p.designation}
                                        </span>
                                      ))}
                                    </td>
                                    <td className="px-3 py-2">
                                      <input type="number" min={0} step={100}
                                        className="w-full text-right px-1.5 py-1 border border-[var(--tblr-border)] rounded bg-white dark:bg-zinc-900 outline-none focus:ring-1 focus:ring-blue-400 text-xs"
                                        value={article.estimatif ?? ''}
                                        onChange={e => updateArticle(idx, { estimatif: parseFloat(e.target.value) || undefined })}
                                        placeholder="—" />
                                    </td>
                                    {entreprisesLot.map(e => (
                                      <td key={e.id} className="px-3 py-2">
                                        <input type="number" min={0} step={100}
                                          className="w-full text-right px-1.5 py-1 border border-[var(--tblr-border)] rounded bg-white dark:bg-zinc-900 outline-none focus:ring-1 focus:ring-blue-400 text-xs"
                                          value={article.prix[e.id] ?? ''}
                                          onChange={ev => updatePrix(idx, e.id, parseFloat(ev.target.value) || 0)}
                                          placeholder="—" />
                                      </td>
                                    ))}
                                    <td className="px-2 py-2 text-right">
                                      <button onClick={() => removeArticle(idx)} className="p-0.5 text-zinc-300 hover:text-red-500"><IconTrash size={11} /></button>
                                    </td>
                                  </tr>
                                );
                              })}
                              {cl.articles.length === 0 && (
                                <tr>
                                  <td colSpan={4 + entreprisesLot.length} className="px-4 py-6 text-center text-[var(--tblr-muted)] italic">
                                    Cliquez sur "+ Section", "+ Article" ou "+ Sous-total" pour construire le comparatif de ce lot.
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          )}
        </div>
      )}

      {/* ── Phase 5 : Analyse & Attribution ──────────────────────────── */}
      {phase === 'negociation' && (
        <NegociationPhase
          lots={lots}
          consultation={{ ...consultation, comparatif: comparatifEffectif }}
          projectName={projectName}
          settings={settings ?? {}}
          onPatch={patchNegociation}
          onMotifNonConformite={marquerNonConforme}
        />
      )}

      {phase === 'analyse' && (
        <div className="space-y-6">
          <RecapitulatifPanel
            projectName={projectName}
            settings={settings ?? {}}
            donnees={{
              lots: lots.map(l => ({ id: l.id, lot_number: String(l.lot_number ?? ''), lot_title: String(l.lot_title ?? '') })),
              entreprises: consultation.entreprises,
              // Offres à l'ouverture : le récapitulatif applique lui-même le prix courant de la négociation.
              offres: consultation.offres,
              attributions: consultation.attributions,
              negociations: consultation.negociations,
              synthese: consultation.synthese,
              parametres: consultation.parametres,
              analyses_lots: consultation.analyses_lots,
              comparatif: consultationCourante.comparatif,
            }}
          />
          <RaoIndicesPanel projectId={projectId} />
          <RelanceLotsPanel
            projectName={projectName}
            listing={listingTitulaires}
            secteur={consultation.secteur}
            entreprises={consultation.entreprises.map(e => ({ ...e, siret: contacts.find(c => c.id === e.contact_id)?.siret }))}
            donnees={{
              lots: lots.map(l => ({ id: l.id, lot_number: String(l.lot_number ?? ''), lot_title: String(l.lot_title ?? '') })),
              entreprises: consultation.entreprises,
              offres: consultation.offres,
              attributions: consultation.attributions,
              negociations: consultation.negociations,
              synthese: consultation.synthese,
              parametres: consultation.parametres,
              analyses_lots: consultation.analyses_lots,
              comparatif: consultationCourante.comparatif,
            }}
          />
          {/* Bouton global RAO */}
          <div className="flex items-center justify-between rounded-lg p-4" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
            <div>
              <p className="text-sm font-bold text-[var(--tblr-text)]">Rapport d'Analyse des Offres (RAO)</p>
              <p className="text-[0.6875rem] text-[var(--tblr-muted)]">Le RAO global reprend les entreprises consultées et leurs réponses, les prix de chaque offre par lot et la synthèse des entreprises retenues. Le RAO d'un lot ne porte que sur ce lot.</p>
            </div>
            <div className="flex gap-2">
              <button onClick={() => demanderMiseEnPage({
                document: 'rao', titre: "Rapport d'analyse des offres (global)", sautPour: 'chaque partie (consultées, lots, retenues)', reglages: ['classement', 'estimation'], choixVersion: true,
                action: async (m, v) => (v.detail
                  // Version détaillée : offres au prix courant, avec celles de l'ouverture pour le « montant à l'ouverture ».
                  // L'historique des régularisations est relu ici : s'il ne peut pas l'être, l'export échoue plutôt que de les omettre.
                  ? generateRAODetaille(lots, { ...consultationCourante, regularisations: await lireRegularisations(projectId), offres_ouverture: consultation.offres, objet: objetDuMarche(consultation.marche, projectName, operation?.adresse) }, projectName, settings ?? {}, v.format, m)
                  : generateRAO(lots, consultationCourante, projectName, settings ?? {}, undefined, m)),
              })}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 transition">
                <IconDownload size={14} /> RAO Global
              </button>
            </div>
          </div>

          {/* Par lot */}
          {lots.map(lot => {
            const offresLot = offresCourantes.filter(o => o.lot_id === lot.id);
            // Une offre partielle ne couvre pas tout le lot : ni moins-disant, ni notée, ni classée.
            const offresConformes = offresLot.filter(o => o.conforme && !o.partielle && o.montant_base > 0);
            const minMontant = offresConformes.length > 0 ? Math.min(...offresConformes.map(o => o.montant_base)) : 0;
            const attribution = consultation.attributions.find(a => a.lot_id === lot.id);
            const poidsPrix = consultation.criteres.find(c => c.id === 'prix')?.poids ?? 60;
            // Notes et classement : un seul calcul, partagé avec les rapports (actNotation.ts).
            const critereNotes = consultation.criteres.filter(c => c.id !== 'prix');
            const scored = classerOffres(offresLot, consultation.criteres).map(ligne => ({
              ligne, offre: ligne.offre, entreprise: consultation.entreprises.find(e => e.id === ligne.offre.entreprise_id),
            }));
            // Offres non notables à la suite (partielles d'abord), comme avant.
            scored.sort((x, y) => Number(!!x.offre.partielle) - Number(!!y.offre.partielle) || (y.ligne.total ?? -1) - (x.ligne.total ?? -1));
            const nbColonnes = 5 + critereNotes.length + 3;

            return (
              <div key={lot.id} className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
                <div className="p-5 border-b border-[var(--tblr-border)] flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[var(--tblr-text)] flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-lg bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300 text-[0.6875rem] font-black">Lot {lot.lot_number}</span>
                    {lot.lot_title}
                    {attribution && (
                      <span className="text-[0.6875rem] px-2 py-0.5 rounded-full bg-green-100 text-green-700 font-bold">
                        ✓ Attribué à {consultation.entreprises.find(e => e.id === attribution.entreprise_id)?.nom}
                      </span>
                    )}
                  </h3>
                  <button onClick={() => demanderMiseEnPage({
                    document: 'rao', titre: `Rapport d'analyse des offres, lot ${lot.lot_number}`, sautPour: 'chaque partie',
                    colonnes: ['ecart', 'conformite', 'notes', 'classement'], reglages: ['estimation'],
                    action: m => generateRAO(lots, consultationCourante, projectName, settings ?? {}, lot.id, m),
                  })}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 transition">
                    <IconDownload size={13} /> RAO Lot
                  </button>
                </div>
                <AttributionDirecte
                  contacts={entrepriseContacts}
                  attribueSansOffre={estAttributionDirecte(attribution)}
                  attribueParOffre={!!attribution && !estAttributionDirecte(attribution)}
                  marchePublic={!!isPublicClient}
                  enCours={directeEnCours === lot.id}
                  erreur={directeErreurs[lot.id] ?? null}
                  onAttribuer={contact => { void attribuerDirectement(lot.id, contact); }}
                  onRetirer={() => { void retirerAttributionDirecte(lot.id); }}
                  onCreerEntreprise={name => setCreationPourLot({ lotId: lot.id, name })}
                />
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[700px]">
                    <thead className="bg-[var(--tblr-surface-2)]">
                      <tr>
                        <th className="px-4 py-2.5 text-left text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Rang</th>
                        <th className="px-4 py-2.5 text-left text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Entreprise</th>
                        <th className="px-4 py-2.5 text-right text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Montant HT</th>
                        <th className="px-4 py-2.5 text-right text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">% / moins-disant</th>
                        <th className="px-4 py-2.5 text-center text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Note prix (/{poidsPrix})</th>
                        {critereNotes.map(c => (
                          <th key={c.id} className="px-4 py-2.5 text-center text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">{c.nom || 'Critère'} (/{c.poids})</th>
                        ))}
                        <th className="px-4 py-2.5 text-center text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">NOTE GLOBALE</th>
                        <th className="px-4 py-2.5 text-center text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Détail</th>
                        <th className="px-4 py-2.5 text-center text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Attribuer</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--tblr-border)]">
                      {scored.map(({ ligne, offre, entreprise }) => {
                        const rank = ligne.rang !== null ? ligne.rang - 1 : 99;
                        const cleDetail = `offre:${offre.id}`;
                        const offreBase = consultation.offres.find(o => o.id === offre.id) ?? offre;
                        const isAttribue = attribution?.entreprise_id === offre.entreprise_id;
                        const pctMinDisant = minMontant > 0 && offre.montant_base > 0
                          ? ((offre.montant_base - minMontant) / minMontant * 100).toFixed(1) : '—';
                        return (
                          <React.Fragment key={offre.id}>
                          <tr className={cn(
                            'hover:bg-zinc-50 dark:hover:bg-zinc-800/30 transition-colors',
                            isAttribue && 'bg-green-50 dark:bg-green-900/10',
                            !offre.conforme && 'bg-red-50/50 dark:bg-red-900/10',
                          )}>
                            <td className="px-4 py-3 text-center">
                              {offre.partielle ? (
                                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">Partielle</span>
                              ) : offre.conforme && ligne.rang === null ? (
                                <span className="text-xs text-[var(--tblr-muted)]">—</span>
                              ) : offre.conforme ? (
                                <span className={cn('text-sm font-black', rank === 0 ? 'text-yellow-500' : rank === 1 ? 'text-[var(--tblr-muted)]' : rank === 2 ? 'text-amber-600' : 'text-[var(--tblr-muted)]')}>
                                  {rank === 0 ? '🥇' : rank === 1 ? '🥈' : rank === 2 ? '🥉' : `#${rank + 1}`}
                                </span>
                              ) : <span className="text-red-500 text-xs font-bold">NC</span>}
                            </td>
                            <td className="px-4 py-3 font-medium text-zinc-800 dark:text-zinc-200">
                              {entreprise?.nom || '—'}
                              {offre.partielle && <span className="block text-[0.6875rem] font-normal text-amber-700 dark:text-amber-300">Offre partielle{offre.perimetre ? ` : ${offre.perimetre}` : ''}</span>}
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-[var(--tblr-text)]">
                              {fmt(offre.montant_base)}
                              {(() => {
                                const ouverture = consultation.offres.find(o => o.id === offre.id)?.montant_base;
                                return ouverture != null && ouverture !== offre.montant_base
                                  ? <span className="block text-[0.6875rem] font-normal text-[var(--tblr-muted)] line-through">{fmt(ouverture)}</span>
                                  : null;
                              })()}
                            </td>
                            <td className="px-4 py-3 text-right text-[var(--tblr-muted)] text-xs">
                              {offre.conforme && !offre.partielle && pctMinDisant !== '—' ? `+${pctMinDisant}%` : '—'}
                            </td>
                            <td className="px-4 py-3 text-center font-bold" style={{ color: offre.conforme ? '#206bc4' : '#d63939' }}>
                              {!offre.conforme ? 'NC' : offre.partielle ? '—' : (ligne.notePrix ?? 0).toFixed(1)}
                            </td>
                            {critereNotes.map((c, i) => (
                              <td key={c.id} className="px-4 py-3 text-center font-bold text-indigo-600 dark:text-indigo-400">
                                {!offre.conforme ? 'NC' : offre.partielle ? '—' : (ligne.criteres[i]?.note ?? 0).toFixed(1)}
                              </td>
                            ))}
                            <td className="px-4 py-3 text-center">
                              <span className={cn('text-sm font-black px-2 py-0.5 rounded-lg', offre.conforme && !offre.partielle && rank === 0 ? 'bg-green-100 text-green-700' : 'text-[var(--tblr-muted)]')}>
                                {!offre.conforme ? 'NC' : offre.partielle ? '—' : (ligne.total ?? 0).toFixed(1)}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-center">
                              <button type="button" aria-expanded={detailsOuverts.has(cleDetail)} onClick={() => basculerDetail(cleDetail)}
                                className="px-2 py-1 rounded-lg text-[0.6875rem] font-bold bg-zinc-100 dark:bg-zinc-800 text-[var(--tblr-muted)] hover:bg-zinc-200 dark:hover:bg-zinc-700">
                                {detailsOuverts.has(cleDetail) ? 'Fermer' : 'Notes et avis'}
                              </button>
                            </td>
                            <td className="px-4 py-3 text-center">
                              {offre.conforme && (
                                <button onClick={() => {
                                  const newAttrs = consultation.attributions.filter(a => a.lot_id !== lot.id);
                                  if (!isAttribue) {
                                    newAttrs.push({ lot_id: lot.id, entreprise_id: offre.entreprise_id, montant: montantAttribution(offre, consultation.negociations) });
                                  }
                                  update({ ...consultation, attributions: newAttrs });
                                }} className={cn(
                                  'px-3 py-1 rounded-lg text-xs font-bold transition',
                                  isAttribue
                                    ? 'bg-green-600 text-white hover:bg-red-100 hover:text-red-600'
                                    : 'bg-zinc-100 dark:bg-zinc-800 text-[var(--tblr-muted)] hover:bg-green-100 hover:text-green-700'
                                )}>
                                  {isAttribue ? '✓ Attribué' : 'Attribuer'}
                                </button>
                              )}
                            </td>
                          </tr>
                          {detailsOuverts.has(cleDetail) && (
                            <tr>
                              <td colSpan={nbColonnes} className="p-0">
                                <AnalyseOffreDetail
                                  offre={offreBase}
                                  criteres={consultation.criteres}
                                  projectId={projectId}
                                  entreprise={entreprise?.nom ?? ''}
                                  lot={`${lot.lot_number} ${lot.lot_title}`.trim()}
                                  aVisite={!!entreprise && aDejaVisite(entreprise)}
                                  onChange={patch => update({ ...consultation, offres: consultation.offres.map(o => (o.id === offre.id ? { ...o, ...patch } : o)) })}
                                />
                              </td>
                            </tr>
                          )}
                          </React.Fragment>
                        );
                      })}
                      {scored.length === 0 && <tr><td colSpan={nbColonnes} className="px-4 py-8 text-center text-[var(--tblr-muted)] italic text-sm">Aucune offre saisie pour ce lot (phase 4).</td></tr>}
                    </tbody>
                  </table>
                </div>
                {/* Négociations et propositions du lot : matière de la version détaillée du RAO. */}
                <div className="border-t border-[var(--tblr-border)]">
                  <button type="button" aria-expanded={detailsOuverts.has(`lot:${lot.id}`)} onClick={() => basculerDetail(`lot:${lot.id}`)}
                    className="w-full px-5 py-2.5 text-left text-xs font-bold text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]">
                    {detailsOuverts.has(`lot:${lot.id}`) ? 'Masquer' : 'Négociations et propositions du lot (rapport détaillé)'}
                  </button>
                  {detailsOuverts.has(`lot:${lot.id}`) && (
                    <AnalyseLotDetail
                      lotId={lot.id}
                      analyse={consultation.analyses_lots?.[lot.id]}
                      onChange={patch => update({
                        ...consultation,
                        analyses_lots: { ...(consultation.analyses_lots ?? {}), [lot.id]: { ...(consultation.analyses_lots?.[lot.id] ?? {}), ...patch } },
                      })}
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── Phase 7 : Marchés de travaux (CCAP, CCTP, DPGF, acte d'engagement) ── */}
      {phase === 'marches' && (
        <MarchesPhase
          projectId={projectId}
          projectName={projectName}
          projectImageUrl={projectImageUrl}
          lots={lots}
          contacts={allContacts}
          consultation={consultationCourante as any}
          operation={{ nom: projectName, ...operation }}
        />
      )}

      {/* Navigation bas */}
      <div className="flex justify-between pt-2">
        <button
          onClick={() => phaseIdx > 0 && goPhase(PHASES[phaseIdx - 1].id)}
          disabled={phaseIdx === 0}
          className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-30 transition"
        >
          <IconChevronLeft size={14} /> Phase précédente
        </button>
        <button
          onClick={() => phaseIdx < PHASES.length - 1 && goPhase(PHASES[phaseIdx + 1].id)}
          disabled={phaseIdx === PHASES.length - 1}
          className="flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-30 transition"
        >
          Phase suivante <IconChevronRight size={14} />
        </button>
      </div>

      {inviterPour && (() => {
        const e = consultation.entreprises.find(x => x.id === inviterPour);
        return e ? (
          <InviterDepotDialog
            projectId={projectId} projectName={projectName} lots={lots}
            entreprise={{ id: e.id, nom: e.nom, email: e.email, emails_supplementaires: e.emails_supplementaires, contact_id: e.contact_id, lots_ids: e.lots_ids }}
            deadlineAt={depot.deadlineAt}
            onOpenSettings={() => { setInviterPour(null); setReglagesDepotOuverts(true); }}
            onClose={() => setInviterPour(null)}
          />
        ) : null;
      })()}

      {reglagesDepotOuverts && (
        <DepotSettingsDialog projectId={projectId} onClose={() => setReglagesDepotOuverts(false)} onSaved={() => void depot.reload()} />
      )}

      {saisieOuverte && (() => {
        const lotDoc = lotDocumentDe(saisieOuverte.lotId);
        const { lotId, entreprise } = saisieOuverte;
        return lotDoc ? (
          <OffrePostesDialog
            lot={lotDoc}
            entreprise={{ id: entreprise.id, nom: entreprise.nom }}
            prixInitial={prixEntreprise(docs.offres, entreprise.id)}
            ajoutsInitiaux={ajoutsEntreprise(docs.offres, entreprise.id, lotDoc.id)}
            quantitesInitiales={quantitesEntreprise(docs.offres, entreprise.id)}
            accepteesInitiales={quantitesAcceptees(docs.offres, entreprise.id)}
            totauxInitiaux={totauxSaisisEntreprise(docs.offres, entreprise.id)}
            onSave={(prix, ajouts, quantites, acceptees, totaux) => enregistrerSaisie(lotId, entreprise, lotDoc, prix, ajouts, quantites, acceptees, totaux)}
            onClose={() => setSaisieOuverte(null)}
          />
        ) : null;
      })()}

      {importOuvert && docs.document && (
        <OffreImportDialog
          doc={docs.document}
          docLabel={libelleDocument}
          entreprises={consultation.entreprises.map(e => ({ id: e.id, nom: e.nom, lots_ids: e.lots_ids }))}
          lotProjetInitial={importOuvert.lotId}
          entrepriseInitiale={importOuvert.entreprise ? { id: importOuvert.entreprise.id, nom: importOuvert.entreprise.nom } : undefined}
          onClose={() => setImportOuvert(null)}
          onConfirm={confirmerImport}
          onDocumentsRecus={enregistrerDocumentsRecus}
        />
      )}

      {creationPourLot && (
        <ContactModal
          isOpen
          initialCategory={CONTACT_CATEGORY_ENTREPRISE}
          initialData={{ company_name: creationPourLot.name }}
          onClose={() => setCreationPourLot(null)}
          onSuccess={c => {
            setExtraContacts(prev => [...prev.filter(x => x.id !== c.id), c]);
            void attribuerDirectement(creationPourLot.lotId, c);
            setCreationPourLot(null);
          }}
        />
      )}

      {contactModalFor && (
        <ContactModal
          isOpen
          initialCategory={CONTACT_CATEGORY_ENTREPRISE}
          initialData={{ company_name: contactModalFor.name }}
          onClose={() => setContactModalFor(null)}
          onSuccess={c => {
            setExtraContacts(prev => [...prev, c]);
            if (contactModalFor.rowId === NOUVELLE_LIGNE) {
              // Création lancée depuis le formulaire d'ajout : la fiche y est sélectionnée.
              setFicheCreee(c);
              setContactModalFor(null);
              return;
            }
            const nom = c.company_name || `${c.first_name || ''} ${c.last_name || ''}`.trim();
            const email = c.email_work || c.email || '';
            updateEntreprise(contactModalFor.rowId, { contact_id: c.id, nom, email, corps_etat_codes: corpsEtatCodesFromContact(c) });
            setContactModalFor(null);
          }}
        />
      )}
    </div>
  );
}
