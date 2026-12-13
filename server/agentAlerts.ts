// ── Alertes métier des agents IA ────────────────────────────────────────────
// Le pendant automatique du chat : personne n'a besoin de poser la question
// pour que la situation soit détectée. Un cycle relit l'état du cabinet et
// crée une alerte par situation anormale (études engagées sans contrat signé,
// facture échue, réserves non levées...), la referme d'elle-même quand la
// cause disparaît, et la publie dans le flux d'activité.
//
// Même forme que les autres tâches de fond du serveur (tenderRssPoller.ts,
// notificationArchiver.ts) : une fonction de cycle exportée — donc testable
// sans horloge — et un start* appelé une fois depuis server.ts.
//
// Chaque règle porte son code, son seuil par défaut et sa gravité ; le
// cabinet peut désactiver une règle ou déplacer son seuil (table
// agent_alert_rules, voir server/routes/agentAlerts.ts). Un code retiré du
// serveur laisse simplement sa ligne de réglage inutilisée.
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { notifyTenantAdmins } from './mailer';
import { notifyTenantAdminsPush } from './push';
import { dispatchWebhookEvent } from './webhookDispatch';
import { joursAvant, parContact, resumeQualifications, type Qualification } from '../src/lib/qualifications';
import { conditionsDe, consommation, type MarcheAccordCadreChamps } from '../src/lib/accordCadre';
import { normalizeEvidence } from '../src/lib/phaseControls';
import phaseControlDefaults from './config/phaseControls.json';
import { selectAllPages } from './selectAllPages';
import { archivedProjectIds, archivedProjectsWithRetention, sansAffairesArchivees } from './archivedProjects';
import { blockedFolderIds } from './folderRestrictions';

// Une fois par semaine par défaut ; AGENT_ALERTS_INTERVAL_HOURS le règle. Une alerte dont la
// cause disparaît se referme donc au cycle suivant, pas immédiatement.
const DEFAULT_CHECK_INTERVAL_HOURS = 168;

export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface DetectedAlert {
  dedupKey: string;
  title: string;
  message: string;
  targetType?: string;
  targetId?: string;
}

interface Row { [key: string]: any }

export interface TenantSnapshot {
  tenantId: string;
  now: Date;
  projects: Row[];
  phaseHistory: Row[];
  contrats: Row[];
  invoices: Row[];
  proposals: Row[];
  tenders: Row[];
  tasks: Row[];
  meetings: Row[];
  ordresDeService: Row[];
  reserves: Row[];
  notesHonoraires: Row[];
  /** `contact_qualifications` du cabinet. */
  qualifications: Row[];
  /** `act_data` (project_id, consultation) : qui est consulté sur quelle affaire. */
  consultations: Row[];
  /** `marches_entreprises` : marchés ordinaires, accords-cadres et marchés subséquents. */
  marches: Row[];
  /** Documents rattachés à une affaire (nom et statut seulement) : preuves cherchées par les alertes. */
  documents: Row[];
  /** Affaires archivées (id, nom, code, fin de conservation) : seule la règle de conservation les lit. */
  archivedProjects?: Row[];
  /** Contacts partagés qui portent un rappel de relance (supabase/migrate_contact_relations.sql). */
  contactReminders?: Row[];
}

export interface AlertRuleDef {
  code: string;
  label: string;
  description: string;
  defaultSeverity: AlertSeverity;
  /** Délai de tolérance avant de signaler. null = pas de seuil réglable. */
  defaultThresholdDays: number | null;
  evaluate: (snapshot: TenantSnapshot, thresholdDays: number) => DetectedAlert[];
}

// Phases pendant lesquelles le cabinet produit des études : c'est le fait
// d'y entrer qui doit être couvert par un contrat signé.
const STUDY_PHASES = new Set(['ESQ', 'APS', 'APD', 'PC', 'PRO', 'DCE']);
const SITE_PHASES = new Set(['ACT', 'VISA', 'DET', 'AOR']);

function daysSince(value: string | null | undefined, now: Date): number | null {
  if (!value) return null;
  const t = new Date(value).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((now.getTime() - t) / 86_400_000);
}

function daysUntil(value: string | null | undefined, now: Date): number | null {
  const since = daysSince(value, now);
  return since === null ? null : -since;
}

function projectLabel(project: Row): string {
  return project?.name || project?.project_code || project?.id || 'Projet sans nom';
}

/** Première entrée de phase du projet parmi un ensemble de phases. */
function firstPhaseEntry(snapshot: TenantSnapshot, projectId: string, phases: Set<string>): Row | null {
  const rows = snapshot.phaseHistory
    .filter(h => h.project_id === projectId && phases.has(String(h.phase || '').toUpperCase()))
    .sort((a, b) => String(a.entered_at).localeCompare(String(b.entered_at)));
  return rows[0] ?? null;
}

// La DOC se contrôle à l'entrée en VISA (règle `doc-ouverture-chantier` des contrôles de phase) :
// l'alerte couvre la préparation de chantier et le chantier, pas la réception.
const DOC_RULE_ID = 'doc-ouverture-chantier';
const DOC_PHASES = new Set(['VISA', 'DET']);
const DOC_TERMS: string[] = phaseControlDefaults.rules.find(r => r.id === DOC_RULE_ID)?.evidenceTerms ?? [];

/**
 * La DOC est traitée quand un document de l'affaire la désigne, ou quand l'architecte a répondu au contrôle
 * de phase (fait, ou sans objet justifié) ou forcé le passage : la dispense vaut décision, l'alerte se tait.
 */
function docOuvertureTraitee(snapshot: TenantSnapshot, projectId: string): boolean {
  const aUnDocument = snapshot.documents.some(doc => {
    if (String(doc.project_id) !== projectId || doc.doc_statut === 'perime') return false;
    const haystack = ` ${normalizeEvidence([doc.name, doc.description, doc.doc_type].filter(Boolean).join(' '))} `;
    return DOC_TERMS.some(term => haystack.includes(` ${normalizeEvidence(term)} `));
  });
  if (aUnDocument) return true;
  return snapshot.phaseHistory.some(h => {
    if (String(h.project_id) !== projectId) return false;
    const audit = h.control_audit;
    if (!audit || typeof audit !== 'object') return false;
    if (Array.isArray(audit.forced?.rule_ids) && audit.forced.rule_ids.includes(DOC_RULE_ID)) return true;
    return Array.isArray(audit.controls) && audit.controls.some((c: Row) =>
      c?.rule?.id === DOC_RULE_ID
      && (c.answer?.status === 'done' || (c.answer?.status === 'not_required' && String(c.answer?.justification ?? '').trim() !== '')));
  });
}

/** Après sa fin, un accord-cadre dont le minimum n'est pas atteint reste signalé ce nombre de jours. */
const ECHEANCE_ACCORD_CADRE_JOURS_APRES = 90;

const euros = (n: number): string => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const membresAccordCadre = (snapshot: TenantSnapshot, tete: Row): Row[] =>
  snapshot.marches.filter(m => m.type_marche === 'accord_cadre' && (m.id === tete.id || String(m.accord_cadre_groupe_id) === String(tete.id)));

/**
 * Accords-cadres non résiliés, d'une affaire qui n'est pas terminée, dont au moins un titulaire a
 * signé. Un accord-cadre à plusieurs titulaires compte pour UN : la ligne de tête porte le plafond,
 * la fin et le minimum, partagés par tous.
 */
function accordsCadresSignes(snapshot: TenantSnapshot): Row[] {
  const terminees = new Set(snapshot.projects.filter(p => p.status === 'Completed').map(p => String(p.id)));
  return snapshot.marches.filter(m =>
    m.type_marche === 'accord_cadre'
    && !m.accord_cadre_groupe_id
    && (m.statut ?? 'en_cours') !== 'resilie'
    && !terminees.has(String(m.project_id))
    && membresAccordCadre(snapshot, m).some(x => x.statut_signature === 'signe'));
}

const subsequentsDe = (snapshot: TenantSnapshot, ac: Row): { montant_ht: number; statut?: string | null }[] => {
  const ids = new Set(membresAccordCadre(snapshot, ac).map(m => String(m.id)));
  return snapshot.marches
    .filter(m => m.type_marche === 'subsequent' && ids.has(String(m.parent_marche_id)))
    .map(m => ({ montant_ht: Number(m.montant_ht) || 0, statut: m.statut }));
};

const accordCadreLabel = (ac: Row, snapshot?: TenantSnapshot): string => {
  const titulaires = snapshot ? membresAccordCadre(snapshot, ac) : [ac];
  const noms = titulaires.map(t => t.entreprise_nom).filter(Boolean).join(' / ');
  return [ac.lot_numero ? `lot ${ac.lot_numero}` : '', noms].filter(Boolean).join(' ') || String(ac.id);
};

function projectLabelOf(snapshot: TenantSnapshot, ac: Row): string {
  const project = snapshot.projects.find(p => String(p.id) === String(ac.project_id));
  return project ? projectLabel(project) : 'affaire inconnue';
}

export const ALERT_RULES: AlertRuleDef[] = [
  {
    code: 'etudes_sans_contrat',
    label: 'Études engagées sans contrat signé',
    description:
      "Un projet est passé en phase d'études (ESQ, APS, APD, PC, PRO, DCE) ou est déclaré en cours alors qu'aucun contrat de maîtrise d'œuvre signé ne lui est rattaché.",
    defaultSeverity: 'critical',
    defaultThresholdDays: 15,
    evaluate(snapshot, thresholdDays) {
      const signedByProject = new Set(
        snapshot.contrats.filter(c => c.status === 'Signé' && c.project_id).map(c => String(c.project_id))
      );
      const alerts: DetectedAlert[] = [];
      for (const project of snapshot.projects) {
        if (project.status === 'Completed') continue;
        if (signedByProject.has(String(project.id))) continue;

        // Point de départ : l'entrée réelle en phase d'études quand
        // l'historique existe, sinon la date de début du projet, sinon rien
        // — on ne déclenche jamais sur une date inventée.
        const entry = firstPhaseEntry(snapshot, String(project.id), STUDY_PHASES);
        const startedAt = entry?.entered_at || (project.status === 'In Progress' ? project.start_date : null);
        const elapsed = daysSince(startedAt, snapshot.now);
        if (elapsed === null || elapsed < thresholdDays) continue;

        const phaseLabel = entry?.phase ? ` (phase ${entry.phase})` : '';
        alerts.push({
          dedupKey: `etudes_sans_contrat:${project.id}`,
          title: `Études sans contrat signé : ${projectLabel(project)}`,
          message:
            `Le projet « ${projectLabel(project)} » a démarré ses études${phaseLabel} il y a ${elapsed} jours ` +
            `et aucun contrat de maîtrise d'œuvre signé ne lui est rattaché. ` +
            `Produire des études sans contrat signé expose le cabinet sur sa rémunération comme sur sa responsabilité : ` +
            `faire signer le contrat, ou suspendre les études.`,
          targetType: 'project',
          targetId: String(project.id),
        });
      }
      return alerts;
    },
  },
  {
    code: 'chantier_sans_os',
    label: "Chantier démarré sans ordre de service",
    description: "Un projet est entré en phase chantier (ACT, VISA, DET, AOR) sans qu'aucun ordre de service ne soit enregistré.",
    defaultSeverity: 'warning',
    defaultThresholdDays: 10,
    evaluate(snapshot, thresholdDays) {
      const withOs = new Set(snapshot.ordresDeService.map(o => String(o.project_id)));
      const alerts: DetectedAlert[] = [];
      for (const project of snapshot.projects) {
        if (project.status === 'Completed') continue;
        if (withOs.has(String(project.id))) continue;
        const entry = firstPhaseEntry(snapshot, String(project.id), SITE_PHASES);
        const elapsed = daysSince(entry?.entered_at, snapshot.now);
        if (elapsed === null || elapsed < thresholdDays) continue;
        alerts.push({
          dedupKey: `chantier_sans_os:${project.id}`,
          title: `Chantier sans ordre de service : ${projectLabel(project)}`,
          message:
            `Le projet « ${projectLabel(project)} » est en phase ${entry?.phase} depuis ${elapsed} jours ` +
            `et aucun ordre de service n'a été émis. Le démarrage des travaux doit être notifié par OS.`,
          targetType: 'project',
          targetId: String(project.id),
        });
      }
      return alerts;
    },
  },
  {
    code: 'facture_echue',
    label: 'Facture échue impayée',
    description: "Une facture envoyée a dépassé sa date d'échéance sans être marquée payée.",
    defaultSeverity: 'critical',
    defaultThresholdDays: 0,
    evaluate(snapshot, thresholdDays) {
      const alerts: DetectedAlert[] = [];
      for (const invoice of snapshot.invoices) {
        if (invoice.status === 'Paid' || invoice.status === 'Draft') continue;
        const overdue = daysSince(invoice.due_date, snapshot.now);
        if (overdue === null || overdue < thresholdDays) continue;
        const amount = invoice.total_amount ?? invoice.amount;
        alerts.push({
          dedupKey: `facture_echue:${invoice.id}`,
          title: `Facture échue : ${invoice.invoice_number || invoice.id}`,
          message:
            `La facture ${invoice.invoice_number || invoice.id}` +
            `${amount ? ` (${amount} €)` : ''} est échue depuis ${overdue} jours et n'est pas marquée payée. Relance à envisager.`,
          targetType: 'invoice',
          targetId: String(invoice.id),
        });
      }
      return alerts;
    },
  },
  {
    code: 'devis_sans_suite',
    label: 'Devis envoyé sans réponse',
    description: "Un devis est à l'état « Envoyé » depuis plus longtemps que le seuil, sans acceptation ni refus.",
    defaultSeverity: 'warning',
    defaultThresholdDays: 30,
    evaluate(snapshot, thresholdDays) {
      const alerts: DetectedAlert[] = [];
      for (const proposal of snapshot.proposals) {
        if (proposal.status !== 'Sent') continue;
        const elapsed = daysSince(proposal.date_modification || proposal.created_at, snapshot.now);
        if (elapsed === null || elapsed < thresholdDays) continue;
        alerts.push({
          dedupKey: `devis_sans_suite:${proposal.id}`,
          title: `Devis sans réponse : ${proposal.title || proposal.id}`,
          message: `Le devis « ${proposal.title || proposal.id} » est envoyé depuis ${elapsed} jours sans réponse. Une relance est probablement utile.`,
          targetType: 'proposal',
          targetId: String(proposal.id),
        });
      }
      return alerts;
    },
  },
  {
    code: 'ao_echeance_proche',
    label: "Appel d'offres à échéance proche",
    description: "La date limite de remise d'un appel d'offres approche alors que la candidature n'est pas déposée.",
    defaultSeverity: 'critical',
    defaultThresholdDays: 7,
    evaluate(snapshot, thresholdDays) {
      const alerts: DetectedAlert[] = [];
      for (const tender of snapshot.tenders) {
        if (tender.archived) continue;
        if (tender.status !== 'Draft') continue;
        const remaining = daysUntil(tender.submission_deadline, snapshot.now);
        if (remaining === null || remaining > thresholdDays) continue;
        alerts.push({
          dedupKey: `ao_echeance_proche:${tender.id}`,
          title: `Échéance appel d'offres : ${tender.title || tender.id}`,
          message: remaining < 0
            ? `La date limite de remise de « ${tender.title} » est dépassée de ${-remaining} jours et la candidature est toujours au brouillon.`
            : `La remise de « ${tender.title} » est dans ${remaining} jour(s) et la candidature est toujours au brouillon.`,
          targetType: 'tender',
          targetId: String(tender.id),
        });
      }
      return alerts;
    },
  },
  {
    code: 'contrat_signe_sans_facturation',
    label: 'Contrat signé jamais facturé',
    description: "Un contrat de maîtrise d'œuvre est signé depuis longtemps sans qu'aucune facture ni note d'honoraires ne soit rattachée à son projet.",
    defaultSeverity: 'warning',
    defaultThresholdDays: 45,
    evaluate(snapshot, thresholdDays) {
      const billedProjects = new Set([
        ...snapshot.invoices.map(i => String(i.project_id)),
        ...snapshot.notesHonoraires.map(n => String(n.project_id)),
      ]);
      const billedContrats = new Set(snapshot.notesHonoraires.map(n => String(n.contrat_id)));
      const alerts: DetectedAlert[] = [];
      for (const contrat of snapshot.contrats) {
        if (contrat.status !== 'Signé') continue;
        if (billedContrats.has(String(contrat.id))) continue;
        if (contrat.project_id && billedProjects.has(String(contrat.project_id))) continue;
        const elapsed = daysSince(contrat.date_debut || contrat.created_at, snapshot.now);
        if (elapsed === null || elapsed < thresholdDays) continue;
        alerts.push({
          dedupKey: `contrat_signe_sans_facturation:${contrat.id}`,
          title: `Contrat signé non facturé : ${contrat.intitule_projet || contrat.numero || contrat.id}`,
          message:
            `Le contrat « ${contrat.intitule_projet || contrat.numero || contrat.id} » est signé depuis ${elapsed} jours ` +
            `et aucune facture ni note d'honoraires n'y est rattachée.`,
          targetType: 'contrat_moe',
          targetId: String(contrat.id),
        });
      }
      return alerts;
    },
  },
  {
    code: 'reserves_non_levees',
    label: 'Réserves non levées',
    description: "Des réserves de réception restent ouvertes au-delà du délai fixé.",
    defaultSeverity: 'warning',
    defaultThresholdDays: 30,
    evaluate(snapshot, thresholdDays) {
      const open = snapshot.reserves.filter(r => {
        const status = String(r.status || '');
        return status !== 'Levée' && status !== 'Quitus Transmis';
      });
      const byProject = new Map<string, Row[]>();
      for (const reserve of open) {
        const elapsed = daysSince(reserve.due_date || reserve.created_at, snapshot.now);
        if (elapsed === null || elapsed < thresholdDays) continue;
        const key = String(reserve.project_id || 'sans-projet');
        byProject.set(key, [...(byProject.get(key) || []), reserve]);
      }
      // Une alerte par projet plutôt qu'une par réserve : une réception en
      // porte couramment plusieurs dizaines, et cinquante notifications pour
      // une seule situation rendraient le flux inutilisable.
      return [...byProject.entries()].map(([projectId, rows]) => {
        const project = snapshot.projects.find(p => String(p.id) === projectId);
        return {
          dedupKey: `reserves_non_levees:${projectId}`,
          title: `Réserves non levées : ${project ? projectLabel(project) : 'projet inconnu'}`,
          message: `${rows.length} réserve(s) restent ouvertes au-delà de ${thresholdDays} jours sur ce projet.`,
          targetType: 'project',
          targetId: projectId,
        };
      });
    },
  },
  {
    code: 'reunion_sans_compte_rendu',
    label: 'Réunion sans compte rendu',
    description: "Une réunion passée n'a toujours aucune note ni compte rendu saisi.",
    defaultSeverity: 'info',
    defaultThresholdDays: 7,
    evaluate(snapshot, thresholdDays) {
      const alerts: DetectedAlert[] = [];
      for (const meeting of snapshot.meetings) {
        if (String(meeting.notes || '').trim()) continue;
        const elapsed = daysSince(meeting.date, snapshot.now);
        if (elapsed === null || elapsed < thresholdDays) continue;
        alerts.push({
          dedupKey: `reunion_sans_compte_rendu:${meeting.id}`,
          title: `Compte rendu manquant : ${meeting.title || meeting.id}`,
          message: `La réunion « ${meeting.title} » s'est tenue il y a ${elapsed} jours et aucun compte rendu n'a été saisi.`,
          targetType: 'meeting',
          targetId: String(meeting.id),
        });
      }
      return alerts;
    },
  },
  {
    code: 'qualification_expiree',
    label: 'Qualification d\'une entreprise consultée expirée ou proche de l\'échéance',
    description:
      "Une entreprise consultée sur une affaire en cours n'a plus aucune qualification valide enregistrée " +
      "(Qualibat, RGE...) : la meilleure arrive à échéance dans le délai réglé, ou l'a dépassée. " +
      "Une entreprise qui conserve au moins une qualification en cours de validité ne déclenche rien.",
    defaultSeverity: 'warning',
    defaultThresholdDays: 30,
    evaluate(snapshot, thresholdDays) {
      const parContactId = parContact(snapshot.qualifications as unknown as Qualification[]);
      const today = snapshot.now.toISOString().slice(0, 10);
      const enCours = new Set(snapshot.projects.filter(p => p.status !== 'Completed').map(p => String(p.id)));
      const alerts: DetectedAlert[] = [];
      for (const act of snapshot.consultations) {
        if (!enCours.has(String(act.project_id))) continue;
        const project = snapshot.projects.find(p => String(p.id) === String(act.project_id));
        const entreprises: Row[] = Array.isArray(act.consultation?.entreprises) ? act.consultation.entreprises : [];
        for (const e of entreprises) {
          if (!e?.contact_id || e.ne_repond_pas) continue;
          const resume = resumeQualifications(parContactId[String(e.contact_id)] || [], today);
          const fin = resume.principale?.date_fin;
          if (!fin || (resume.statut !== 'expiree' && resume.statut !== 'bientot')) continue;
          const reste = joursAvant(fin, today);
          if (reste > thresholdDays) continue;
          const nom = e.nom || 'Entreprise sans nom';
          alerts.push({
            dedupKey: `qualification_expiree:${act.project_id}:${e.contact_id}`,
            title: `Qualification ${reste < 0 ? 'expirée' : 'bientôt expirée'} : ${nom}`,
            message:
              `La meilleure qualification enregistrée pour « ${nom} », consultée sur « ${project ? projectLabel(project) : 'une affaire'} », ` +
              (reste < 0 ? `a expiré il y a ${-reste} jours.` : `expire dans ${reste} jours.`) +
              ` Demander un certificat à jour avant d'attribuer un lot.`,
            targetType: 'project',
            targetId: String(act.project_id),
          });
        }
      }
      return alerts;
    },
  },
  {
    code: 'accord_cadre_plafond',
    label: "Plafond d'un accord-cadre bientôt atteint",
    description:
      "Les marchés subséquents émis sur un accord-cadre signé approchent de son montant maximum (80 %), l'atteignent ou le dépassent. " +
      "Au-delà, plus aucune commande n'est possible sans avenant relevant le maximum. Seuil fixe, non réglable.",
    defaultSeverity: 'warning',
    defaultThresholdDays: null,
    evaluate(snapshot) {
      const alerts: DetectedAlert[] = [];
      for (const ac of accordsCadresSignes(snapshot)) {
        const c = consommation(conditionsDe(ac as MarcheAccordCadreChamps), subsequentsDe(snapshot, ac));
        if (c.statut !== 'proche' && c.statut !== 'atteint' && c.statut !== 'depasse') continue;
        const maxi = conditionsDe(ac as MarcheAccordCadreChamps).montantMaxiHT ?? 0;
        const etat = c.statut === 'proche' ? `${c.pctMaxi} % du maximum` : c.statut === 'atteint' ? 'le maximum est atteint' : 'le maximum est dépassé';
        alerts.push({
          // Le statut fait partie de la clé : passer de « proche » à « atteint » ouvre une
          // nouvelle alerte et referme la précédente, au lieu de rester sur un message périmé.
          dedupKey: `accord_cadre_plafond:${ac.id}:${c.statut}`,
          title: `Accord-cadre ${c.statut === 'proche' ? 'bientôt à son plafond' : 'au plafond'} : ${accordCadreLabel(ac, snapshot)}`,
          message:
            `L'accord-cadre ${accordCadreLabel(ac, snapshot)} (${projectLabelOf(snapshot, ac)}) a ${euros(c.cumulHT)} HT de marchés subséquents émis sur ${euros(maxi)} HT : ${etat}. ` +
            (c.statut === 'proche'
              ? `Il reste ${euros(c.resteMaxiHT ?? 0)} HT disponibles : anticiper un avenant si d'autres commandes sont prévues.`
              : `Aucun nouveau marché subséquent ne peut être émis sans avenant relevant le maximum.`),
          targetType: 'project',
          targetId: String(ac.project_id),
        });
      }
      return alerts;
    },
  },
  {
    code: 'accord_cadre_echeance',
    label: "Fin d'un accord-cadre proche, minimum non atteint",
    description:
      "Un accord-cadre signé arrive à sa date de fin dans le délai réglé, ou l'a franchie depuis moins de 90 jours, " +
      "alors que son montant minimum n'est pas atteint ou qu'il reste des crédits à engager.",
    defaultSeverity: 'warning',
    defaultThresholdDays: 90,
    evaluate(snapshot, thresholdDays) {
      const alerts: DetectedAlert[] = [];
      for (const ac of accordsCadresSignes(snapshot)) {
        const conditions = conditionsDe(ac as MarcheAccordCadreChamps);
        const reste = daysUntil(conditions.dateFin, snapshot.now);
        if (reste === null || reste > thresholdDays || reste < -ECHEANCE_ACCORD_CADRE_JOURS_APRES) continue;
        const c = consommation(conditions, subsequentsDe(snapshot, ac));
        // Une fin proche sans enjeu (minimum atteint, rien à engager) ne mérite pas d'alerte.
        if (reste < 0 && c.miniAtteint !== false) continue;
        if (reste >= 0 && c.miniAtteint !== false && !(c.resteMaxiHT && c.resteMaxiHT > 0)) continue;
        const quand = reste < 0 ? `est échu depuis ${-reste} jours` : `prend fin dans ${reste} jours`;
        const enjeux = [
          c.miniAtteint === false ? `le minimum de ${euros(conditions.montantMiniHT ?? 0)} HT n'est pas atteint (reste ${euros(c.resteAuMiniHT ?? 0)} HT à commander)` : '',
          c.resteMaxiHT ? `${euros(c.resteMaxiHT)} HT restent disponibles sous le maximum` : '',
        ].filter(Boolean).join(' ; ');
        alerts.push({
          dedupKey: `accord_cadre_echeance:${ac.id}`,
          title: `Fin d'accord-cadre : ${accordCadreLabel(ac, snapshot)}`,
          message: `L'accord-cadre ${accordCadreLabel(ac, snapshot)} (${projectLabelOf(snapshot, ac)}) ${quand} : ${enjeux}.`,
          targetType: 'project',
          targetId: String(ac.project_id),
        });
      }
      return alerts;
    },
  },
  {
    code: 'tache_en_retard',
    label: 'Tâches en retard',
    description: "Des tâches ont dépassé leur date de fin sans être terminées.",
    defaultSeverity: 'info',
    defaultThresholdDays: 3,
    evaluate(snapshot, thresholdDays) {
      const late = snapshot.tasks.filter(t => {
        if (t.status === 'done') return false;
        const elapsed = daysSince(t.due_date || t.end_date, snapshot.now);
        return elapsed !== null && elapsed >= thresholdDays;
      });
      const byProject = new Map<string, Row[]>();
      for (const task of late) {
        const key = String(task.project_id || 'sans-projet');
        byProject.set(key, [...(byProject.get(key) || []), task]);
      }
      return [...byProject.entries()].map(([projectId, rows]) => {
        const project = snapshot.projects.find(p => String(p.id) === projectId);
        return {
          dedupKey: `tache_en_retard:${projectId}`,
          title: `Tâches en retard : ${project ? projectLabel(project) : 'hors projet'}`,
          message: `${rows.length} tâche(s) ont dépassé leur échéance de plus de ${thresholdDays} jours : ${rows.slice(0, 5).map(r => r.title).join(', ')}${rows.length > 5 ? '…' : ''}.`,
          targetType: 'project',
          targetId: projectId,
        };
      });
    },
  },
  {
    code: 'doc_ouverture_chantier_manquante',
    label: "Ouverture de chantier sans DOC déposée",
    description:
      "Une affaire est entrée en préparation de chantier (VISA) ou en chantier (DET) sans qu'aucune déclaration d'ouverture de chantier (DOC) ne figure dans ses documents, " +
      "et sans que le contrôle de changement de phase ait été validé, déclaré sans objet ou forcé.",
    defaultSeverity: 'warning',
    defaultThresholdDays: 14,
    evaluate(snapshot, thresholdDays) {
      const alerts: DetectedAlert[] = [];
      for (const project of snapshot.projects) {
        if (project.status === 'Completed') continue;
        const projectId = String(project.id);
        const current = snapshot.phaseHistory.find(h => String(h.project_id) === projectId && !h.exited_at);
        if (!current || !DOC_PHASES.has(String(current.phase || '').toUpperCase())) continue;
        if (docOuvertureTraitee(snapshot, projectId)) continue;
        const entry = firstPhaseEntry(snapshot, projectId, DOC_PHASES);
        const elapsed = daysSince(entry?.entered_at, snapshot.now);
        if (elapsed === null || elapsed < thresholdDays) continue;
        alerts.push({
          dedupKey: `doc_ouverture_chantier_manquante:${project.id}`,
          title: `DOC non déposée : ${projectLabel(project)}`,
          message:
            `L'affaire « ${projectLabel(project)} » est en phase ${current.phase} depuis ${elapsed} jours ` +
            `sans déclaration d'ouverture de chantier (DOC, CERFA 13407) dans ses documents. ` +
            `Déposez-la en mairie et ajoutez-la aux documents de l'affaire, ou indiquez dans le contrôle de phase qu'elle est sans objet.`,
          targetType: 'project',
          targetId: projectId,
        });
      }
      return alerts;
    },
  },
];

// Fin de conservation d'une affaire archivée. Aucune purge automatique : l'alerte
// prévient pour qu'on exporte le dossier puis qu'on décide.
ALERT_RULES.push({
  code: 'conservation_echeance',
  label: "Fin de conservation d'une affaire archivée",
  description: "La durée de conservation d'une affaire archivée arrive à échéance : exportez son dossier de clôture puis décidez de la suite. Rien n'est supprimé automatiquement.",
  defaultSeverity: 'info',
  defaultThresholdDays: 90,
  evaluate(snapshot, thresholdDays) {
    const alerts: DetectedAlert[] = [];
    for (const project of snapshot.archivedProjects ?? []) {
      const remaining = daysUntil(project.retention_until, snapshot.now);
      if (remaining === null || remaining > thresholdDays) continue;
      alerts.push({
        dedupKey: `conservation_echeance:${project.id}`,
        title: `Fin de conservation : ${projectLabel(project)}`,
        message: remaining < 0
          ? `La durée de conservation de « ${projectLabel(project)} » est échue depuis ${-remaining} jours.`
          : `La durée de conservation de « ${projectLabel(project)} » s'achève dans ${remaining} jour(s).`,
        targetType: 'project',
        targetId: String(project.id),
      });
    }
    return alerts;
  },
});

// Rappel de relance posé sur une fiche contact (CRM). Les contacts personnels n'en
// déclenchent pas : l'alerte part aux administrateurs, elle ne doit rien révéler d'un contact privé.
ALERT_RULES.push({
  code: 'contact_relance_echue',
  label: 'Relance de contact échue',
  description: "Le rappel de relance d'une fiche contact (prospect, client...) est dépassé depuis plus que le délai réglé. L'alerte se referme quand la date du rappel est repoussée ou effacée.",
  defaultSeverity: 'info',
  defaultThresholdDays: 0,
  evaluate(snapshot, thresholdDays) {
    const alerts: DetectedAlert[] = [];
    for (const c of snapshot.contactReminders ?? []) {
      if (c.is_personal) continue;
      const late = daysUntil(c.relation_reminder_on, snapshot.now);
      if (late === null || -late < thresholdDays || late > 0) continue;
      const name = String(c.company_name || '').trim() || `${c.first_name || ''} ${c.last_name || ''}`.trim() || 'Contact sans nom';
      alerts.push({
        dedupKey: `contact_relance_echue:${c.id}`,
        title: `Relance à faire : ${name}`,
        message: `La relance prévue le ${c.relation_reminder_on} pour « ${name} » n'a pas été faite` +
          (c.relation_reminder_note ? ` (${String(c.relation_reminder_note).trim()}).` : '.'),
        targetType: 'contact',
        targetId: String(c.id),
      });
    }
    return alerts;
  },
});

export const ALERT_RULES_BY_CODE = new Map(ALERT_RULES.map(r => [r.code, r]));

// ── Chargement de l'état d'un cabinet ───────────────────────────────────────
// (les affaires archivées en sont retirées : voir loadTenantSnapshot)
async function selectAll(supabaseAdmin: SupabaseClient, table: string, tenantId: string, columns: string): Promise<Row[]> {
  const { data, error } = await supabaseAdmin.from(table).select(columns).eq('tenant_id', tenantId);
  if (error) {
    console.error(`[agentAlerts] lecture de ${table} impossible pour ${tenantId}: ${error.message}`);
    return [];
  }
  return (data || []) as unknown as Row[];
}

export async function loadTenantSnapshot(supabaseAdmin: SupabaseClient, tenantId: string, now = new Date()): Promise<TenantSnapshot> {
  const [projects, phaseHistory, contrats, invoices, proposals, tenders, tasks, meetings, ordresDeService, reserves, notesHonoraires, qualifications, consultations, marches, documents] =
    await Promise.all([
      selectAll(supabaseAdmin, 'projects', tenantId, 'id, name, status, start_date, end_date, project_code'),
      selectAll(supabaseAdmin, 'project_phase_history', tenantId, 'project_id, phase, entered_at, exited_at, control_audit'),
      selectAll(supabaseAdmin, 'contrats_moe', tenantId, 'id, project_id, status, numero, intitule_projet, date_debut, created_at'),
      selectAll(supabaseAdmin, 'invoices', tenantId, 'id, project_id, status, due_date, invoice_number, amount, total_amount'),
      selectAll(supabaseAdmin, 'proposals', tenantId, 'id, title, status, created_at, date_modification'),
      selectAll(supabaseAdmin, 'tenders', tenantId, 'id, title, status, submission_deadline, archived'),
      selectAll(supabaseAdmin, 'tasks', tenantId, 'id, project_id, title, status, end_date, due_date, assignee_id'),
      selectAll(supabaseAdmin, 'meetings', tenantId, 'id, title, date, notes'),
      selectAll(supabaseAdmin, 'ordres_de_service', tenantId, 'id, project_id, date'),
      selectAll(supabaseAdmin, 'reserves', tenantId, 'id, project_id, status, created_at, due_date'),
      selectAll(supabaseAdmin, 'notes_honoraires', tenantId, 'id, project_id, contrat_id, date'),
      selectAll(supabaseAdmin, 'contact_qualifications', tenantId, 'id, contact_id, organisme, reference, date_fin, source, verified_at'),
      selectAll(supabaseAdmin, 'act_data', tenantId, 'project_id, consultation'),
      selectAll(
        supabaseAdmin, 'marches_entreprises', tenantId,
        'id, project_id, type_marche, parent_marche_id, accord_cadre_groupe_id, entreprise_nom, lot_numero, montant_ht, statut, statut_signature, montant_mini_ht, montant_maxi_ht, date_fin_accord_cadre',
      ),
      // Plus de 1 000 documents par cabinet est courant : lecture par pages (voir selectAllPages).
      selectAllPages(() => supabaseAdmin.from('documents').select('id, project_id, name, description, doc_type, doc_statut, folder_id').eq('tenant_id', tenantId).not('project_id', 'is', null) as any)
        .then(async ({ data, error }) => {
          if (error) console.error(`[agentAlerts] lecture de documents impossible pour ${tenantId}: ${error.message}`);
          // Une alerte nomme le document : ceux des dossiers restreints n'en déclenchent aucune.
          const blocked = await blockedFolderIds(supabaseAdmin, tenantId, null).catch(() => null);
          return ((data || []) as Row[]).filter((d: any) => !d.folder_id || (blocked !== null && !blocked.has(d.folder_id)));
        }),
    ]);
  // Une affaire archivée est rangée : plus d'alerte sur elle. Les alertes déjà
  // ouvertes se referment seules, leur cause n'étant plus lue.
  const archivees = await archivedProjectIds(supabaseAdmin, tenantId);
  const sans = (rows: Row[]): Row[] => sansAffairesArchivees(rows, archivees) as Row[];
  // Instance non migrée (colonne absente) : aucune relance à signaler, jamais une erreur.
  const { data: reminderRows, error: reminderError } = await supabaseAdmin
    .from('contacts')
    .select('id, first_name, last_name, company_name, is_personal, relation_reminder_on, relation_reminder_note')
    .eq('tenant_id', tenantId).not('relation_reminder_on', 'is', null);
  const contactReminders = reminderError ? [] : ((reminderRows || []) as unknown as Row[]).filter(c => !c.is_personal);
  return {
    tenantId, now, contactReminders,
    projects: sansAffairesArchivees(projects, archivees, 'id') as Row[],
    phaseHistory: sans(phaseHistory), contrats: sans(contrats), invoices: sans(invoices), proposals, tenders,
    tasks: sans(tasks), meetings, ordresDeService: sans(ordresDeService), reserves: sans(reserves),
    notesHonoraires: sans(notesHonoraires), qualifications, consultations: sans(consultations),
    marches: sans(marches), documents: sans(documents),
    archivedProjects: await archivedProjectsWithRetention(supabaseAdmin, tenantId),
  };
}

export interface RuleSetting {
  code: string;
  enabled: boolean;
  threshold_days: number | null;
  severity: AlertSeverity;
  notify_email: boolean;
}

/** Réglages du cabinet, complétés par les valeurs par défaut des règles. */
export function effectiveSettings(stored: RuleSetting[]): RuleSetting[] {
  const byCode = new Map(stored.map(s => [s.code, s]));
  return ALERT_RULES.map(rule => {
    const s = byCode.get(rule.code);
    return {
      code: rule.code,
      enabled: s ? s.enabled : true,
      threshold_days: s?.threshold_days ?? rule.defaultThresholdDays,
      severity: s?.severity ?? rule.defaultSeverity,
      notify_email: s?.notify_email ?? false,
    };
  });
}

export interface EvaluationOutcome {
  detected: (DetectedAlert & { code: string; severity: AlertSeverity; notifyEmail: boolean })[];
  /** Clés d'alertes ouvertes qui ne sont plus détectées : à refermer. */
  evaluatedCodes: string[];
}

export function evaluateSnapshot(snapshot: TenantSnapshot, settings: RuleSetting[]): EvaluationOutcome {
  const detected: EvaluationOutcome['detected'] = [];
  const evaluatedCodes: string[] = [];
  for (const setting of settings) {
    const rule = ALERT_RULES_BY_CODE.get(setting.code);
    if (!rule || !setting.enabled) continue;
    evaluatedCodes.push(rule.code);
    const threshold = setting.threshold_days ?? rule.defaultThresholdDays ?? 0;
    let found: DetectedAlert[] = [];
    try {
      found = rule.evaluate(snapshot, threshold);
    } catch (e: any) {
      // Une règle qui casse (donnée inattendue en base) ne doit pas empêcher
      // les autres de tourner.
      console.error(`[agentAlerts] règle ${rule.code} en échec pour ${snapshot.tenantId}: ${e?.message}`);
      continue;
    }
    for (const alert of found) {
      detected.push({ ...alert, code: rule.code, severity: setting.severity, notifyEmail: setting.notify_email });
    }
  }
  return { detected, evaluatedCodes };
}

async function publishActivity(supabaseAdmin: SupabaseClient, tenantId: string, alert: { title: string; targetType?: string; targetId?: string }) {
  await supabaseAdmin.from('activities').insert({
    id: randomUUID(),
    tenant_id: tenantId,
    user_id: null,
    user_name: 'Agent IA',
    action: alert.title,
    target: alert.title,
    target_id: alert.targetId ?? null,
    target_type: alert.targetType ?? null,
    category: 'Alertes IA',
    created_at: new Date().toISOString(),
  });
}

export async function runAlertCycleForTenant(supabaseAdmin: SupabaseClient, tenantId: string, now = new Date()): Promise<number> {
  const { data: storedRules } = await supabaseAdmin
    .from('agent_alert_rules')
    .select('code, enabled, threshold_days, severity, notify_email')
    .eq('tenant_id', tenantId);

  const settings = effectiveSettings((storedRules || []) as unknown as RuleSetting[]);
  const snapshot = await loadTenantSnapshot(supabaseAdmin, tenantId, now);
  const { detected, evaluatedCodes } = evaluateSnapshot(snapshot, settings);

  const { data: openRows } = await supabaseAdmin
    .from('agent_alerts')
    .select('id, dedup_key, rule_code, status')
    .eq('tenant_id', tenantId)
    .neq('status', 'resolved');
  const open = (openRows || []) as unknown as Row[];
  const openByKey = new Map(open.map(a => [String(a.dedup_key), a]));
  const detectedKeys = new Set(detected.map(d => d.dedupKey));

  let created = 0;
  for (const alert of detected) {
    if (openByKey.has(alert.dedupKey)) continue;
    const { error } = await supabaseAdmin.from('agent_alerts').insert({
      tenant_id: tenantId,
      rule_code: alert.code,
      severity: alert.severity,
      title: alert.title,
      message: alert.message,
      target_type: alert.targetType ?? null,
      target_id: alert.targetId ?? null,
      dedup_key: alert.dedupKey,
      status: 'open',
      detected_at: now.toISOString(),
      notified_at: alert.notifyEmail ? now.toISOString() : null,
    });
    // La contrainte (tenant_id, dedup_key) rend l'insertion idempotente :
    // une course entre deux cycles se solde par un conflit, pas un doublon.
    if (error) continue;
    created++;
    await publishActivity(supabaseAdmin, tenantId, alert).catch(() => {});
    // La notification système part pour toute alerte créée, indépendamment de
    // notify_email : couper le mail d'une règle veut dire « pas dans ma boîte
    // de réception », pas « ne me préviens jamais ». Le filtrage propre à ce
    // canal est la préférence par personne (profiles.notification_prefs).
    await notifyTenantAdminsPush(supabaseAdmin, tenantId, {
      title: alert.title,
      body: alert.message,
      url: '/notifications',
      category: 'Alertes IA',
      // Une alerte déjà affichée et non lue est remplacée par sa version la
      // plus récente au lieu d'empiler un doublon.
      tag: `alert:${alert.dedupKey}`,
    });
    if (alert.notifyEmail) {
      await notifyTenantAdmins(
        supabaseAdmin,
        tenantId,
        `[ArchiOffice] ${alert.title}`,
        `<p>${alert.message}</p><p style="color:#666;font-size:12px">Alerte automatique ArchiOffice (règle ${alert.code}).</p>`
      ).catch(() => {});
    }
    if (alert.code === 'facture_echue') {
      dispatchWebhookEvent(supabaseAdmin, tenantId, 'invoice.overdue', {
        id: alert.targetId ?? null, title: alert.title, message: alert.message,
      });
    }
  }

  // Refermeture automatique : une alerte ouverte dont la règle a bien été
  // réévaluée et qui n'est plus détectée n'a plus lieu d'être. Les alertes
  // dont la règle a été désactivée entre-temps sont laissées telles quelles
  // plutôt que refermées à tort.
  const stale = open.filter(a => evaluatedCodes.includes(String(a.rule_code)) && !detectedKeys.has(String(a.dedup_key)));
  if (stale.length > 0) {
    await supabaseAdmin
      .from('agent_alerts')
      .update({ status: 'resolved', resolved_at: now.toISOString() })
      .in('id', stale.map(a => a.id));
  }

  return created;
}

export async function runAlertCycle(supabaseAdmin: SupabaseClient): Promise<void> {
  // Un cabinet suspendu par le superadmin est gelé : ni alerte, ni mail, ni
  // notification (server/tenantSuspension.ts).
  const { data: tenants, error } = await supabaseAdmin.from('tenants').select('id').is('suspended_at', null);
  if (error) {
    console.error('[agentAlerts] liste des cabinets impossible:', error.message);
    return;
  }
  for (const tenant of (tenants || []) as unknown as Row[]) {
    try {
      const created = await runAlertCycleForTenant(supabaseAdmin, String(tenant.id));
      if (created > 0) console.log(`[agentAlerts] ${created} alerte(s) créée(s) pour le cabinet ${tenant.id}`);
    } catch (e: any) {
      console.error(`[agentAlerts] cycle en échec pour ${tenant.id}:`, e?.message);
    }
  }
}

export function startAgentAlerts(supabaseAdmin: SupabaseClient): void {
  const intervalHours = parseInt(process.env.AGENT_ALERTS_INTERVAL_HOURS || '', 10) || DEFAULT_CHECK_INTERVAL_HOURS;
  const intervalMs = intervalHours * 60 * 60 * 1000;
  runAlertCycle(supabaseAdmin).catch(e => console.error('[agentAlerts] premier cycle en échec:', e.message));
  setInterval(() => {
    runAlertCycle(supabaseAdmin).catch(e => console.error('[agentAlerts] cycle en échec:', e.message));
  }, intervalMs);
}
