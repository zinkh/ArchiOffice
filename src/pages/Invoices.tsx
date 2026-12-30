import * as React from 'react';
import { contratDeLAffaire, missionDe, missionsAcompte } from '../lib/acompteMissions';
import type { ContratMOE } from '../types';
import { accountingSyncProblem, type AccountingSyncResult } from '../lib/accountingSyncNotice';
import { useState, useEffect, useMemo } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { IconPlus, IconFileInvoice, IconCircleCheck, IconClock, IconX, IconTrash, IconDeviceFloppy, IconSearch, IconEdit, IconFileCode, IconChevronDown, IconChevronRight, IconArrowsSort, IconSortAscending, IconSortDescending, IconLayoutGrid, IconList, IconRefresh, IconSend, IconInfoCircle, IconEye, IconCloudUpload, IconLoader2, IconBuildingBank, IconBan, IconReceiptTax } from '@tabler/icons-react';
import { motion, AnimatePresence } from 'motion/react';
import { launchOriginRef } from '../lib/launchOrigin';
import { formatCurrency, cn } from '../lib/utils';
import { statusLabel } from '../lib/statusLabel';
import { fetchJson } from '../lib/api';
import { fetchEmailTemplate, fillTemplate } from '../lib/emailTemplates';
import { type EmailAttachment } from '../lib/emailAttachments';
import EmailAttachmentsField from '../components/EmailAttachmentsField';
import type { Invoice, InvoicePhase, Project, Contact } from '../types';
import { useTranslation } from 'react-i18next';
import { arrondiCentime, lignesConformes, montantTtc } from '../lib/invoiceTotals';
import { InvoiceGenerator } from '../components/InvoiceGenerator';
import { MobileAccordionTable } from '../components/MobileAccordionTable';
import { Pagination } from '../components/ui/Pagination';
import { usePagination } from '../hooks/usePagination';
import { ContactAutocomplete } from '../components/ContactAutocomplete';
import { contactEmail, missingBuyerMentions } from '../lib/invoiceLegalMentions';
import { isClientContact } from '../lib/contactCategories';
import { canWriteInvoices } from '../lib/invoicePermissions';
import { useUser } from '../UserContext';
import { ContactRecipientPicker } from '../components/ContactRecipientPicker';
import { useConfirmDialog } from '../components/ui/ConfirmDialog';
import { InvoiceCancellationPanel } from '../components/invoices/InvoiceCancellationPanel';
import { cancelInvoice } from '../lib/invoiceCancellationApi';

// Une facture sans échéance (avant que le délai de paiement par défaut du
// cabinet ne s'applique systématiquement côté serveur, voir server/
// invoiceDueDate.ts) affichait "01/01/1970" : new Date(null) vaut l'epoch,
// que toLocaleDateString formate sans se plaindre.
const formatDueDate = (dueDate: string | null | undefined): string => {
  if (!dueDate) return '---';
  const d = new Date(dueDate);
  return Number.isNaN(d.getTime()) ? '---' : d.toLocaleDateString('fr-FR');
};

const MISSIONS = [
  { id: 'esquisse', name: 'Esquisse (ESQ)', default_pct: 10 },
  { id: 'aps',      name: 'A.P.S.',         default_pct: 12 },
  { id: 'apd',      name: 'A.P.D.',         default_pct: 14 },
  { id: 'projet',   name: 'Projet (PRO)',   default_pct: 18 },
  { id: 'act',      name: 'A.C.T.',         default_pct: 7  },
  { id: 'visa',     name: 'VISA',           default_pct: 7  },
  { id: 'det',      name: 'D.E.T.',         default_pct: 25 },
  { id: 'aor',      name: 'A.O.R.',         default_pct: 7  },
  { id: 'opc',      name: 'OPC',            default_pct: 0  },
];

// Status badge style helper
function statusStyle(status: string): React.CSSProperties {
  switch (status) {
    case 'Paid':     return { background: '#d3f9d8', color: '#2f9e44', border: '1px solid #b2f2bb' };
    case 'Overdue':  return { background: '#ffe3e3', color: 'var(--tblr-danger)', border: '1px solid #ffc9c9' };
    case 'Sent':     return { background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)', border: '1px solid var(--tblr-primary-lt)' };
    case 'Draft':
    case 'Cancelled':
    default:         return { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' };
  }
}

function pdpStatusLabel(status: string): { label: string; style: React.CSSProperties } {
  if (status.startsWith('fr:2')) return { label: status.replace('fr:', 'PPF '), style: { background: '#d3f9d8', color: '#2f9e44', border: '1px solid #b2f2bb' } };
  if (status === 'api:uploaded' || status === 'api:validated') return { label: 'PDP envoyé', style: { background: '#e7f5ff', color: '#1971c2', border: '1px solid #a5d8ff' } };
  if (status === 'api:sent') return { label: 'PDP transmis', style: { background: '#d3f9d8', color: '#2f9e44', border: '1px solid #b2f2bb' } };
  if (status === 'api:rejected' || status === 'fr:210' || status === 'fr:213') return { label: 'PDP refusé', style: { background: '#ffe3e3', color: '#c92a2a', border: '1px solid #ffc9c9' } };
  return { label: `PDP: ${status}`, style: { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' } };
}

function chorusProStatusLabel(status: string): { label: string; style: React.CSSProperties } {
  if (['DEPOSEE', 'A_TRAITER', 'MISE_A_DISPOSITION'].includes(status)) return { label: 'Chorus Pro : déposée', style: { background: '#e0e7ff', color: '#4338ca', border: '1px solid #c7d2fe' } };
  if (['MANDATEE', 'COMPTABILISEE', 'SERVICE_FAIT', 'MISE_EN_PAIEMENT'].includes(status)) return { label: 'Chorus Pro : en traitement', style: { background: '#fff3bf', color: '#e67700', border: '1px solid #ffe066' } };
  if (status === 'REJETEE' || status === 'SUSPENDUE') return { label: 'Chorus Pro : rejetée', style: { background: '#ffe3e3', color: '#c92a2a', border: '1px solid #ffc9c9' } };
  if (status === 'PAIEMENT_EFFECTUE' || status === 'SOLDEE') return { label: 'Chorus Pro : payée', style: { background: '#d3f9d8', color: '#2f9e44', border: '1px solid #b2f2bb' } };
  return { label: `Chorus Pro : ${status}`, style: { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' } };
}

// Invoices created before the multi-phase model only have a single
// mission_id/mission_name/advancement_pct — synthesize a one-entry phases
// list from them so read-only displays don't need two code paths.
// Ligne d'adresse + mentions légales d'un contact, pour l'affichage sous le
// sélecteur de Maître d'Ouvrage — mêmes champs que le serveur agrège dans
// `invoice.client` (server/invoiceClientContact.ts), lus directement ici sur
// le contact déjà chargé plutôt que sur la facture, pour refléter tout de
// suite un changement de sélection avant même l'enregistrement.
function contactLegalLines(c: Contact): string[] {
  const name = c.company_name || `${c.first_name} ${c.last_name}`.trim();
  const address = c.address || c.address_work_street;
  const city = [c.zip || c.address_work_zip, c.city || c.address_work_city].filter(Boolean).join(' ');
  const lines = [name];
  if (address || city) lines.push([address, city].filter(Boolean).join(', '));
  if (c.siret) lines.push(`SIRET : ${c.siret}`);
  if (c.phone) lines.push(`Tél : ${c.phone}`);
  if (c.email) lines.push(c.email);
  return lines;
}

// Le Maître d'Ouvrage d'une facture est invoice.client_id, sinon celui de
// son projet (voir resolveInvoiceClientId côté serveur) — la liste ne joint
// jamais le contact (voir invoice.client plus haut), donc résolu ici sur les
// contacts déjà chargés pour l'autocomplete plutôt que d'ajouter un fan-out.
function invoiceClientName(invoice: Invoice, projects: Project[], contacts: Contact[]): string {
  const contact = invoice.client_id ? contacts.find(c => c.id === invoice.client_id) : undefined;
  if (contact) return contact.company_name || `${contact.first_name} ${contact.last_name}`.trim();
  return projects.find(p => p.id === invoice.project_id)?.client || '---';
}

function getEffectivePhases(invoice: Invoice): InvoicePhase[] {
  if (invoice.phases && invoice.phases.length > 0) return invoice.phases;
  if (invoice.mission_id) {
    return [{ phase_id: invoice.mission_id, phase_name: invoice.mission_name || '', avancement_pct: invoice.advancement_pct || 0, montant_phase: invoice.amount }];
  }
  return [];
}

// Editeur d'avancement multi-phases pour les factures d'acompte — permet de
// couvrir plusieurs phases de mission (ex: APD 100% + PRO 30%) en une seule
// facture. Même principe que l'éditeur "Avancement par phase" des Notes
// d'honoraires (src/pages/ProjectDetail.tsx), adapté aux MISSIONS de cette page.
function AcomptePhasesEditor({ phases, onChange, project, contrat, currency, t }: {
  phases: InvoicePhase[];
  onChange: (phases: InvoicePhase[]) => void;
  project: Project | undefined;
  contrat: ContratMOE | undefined;
  currency: string;
  t: (key: string) => string;
}) {
  const remuneration = project?.remuneration || 0;
  const missions = missionsAcompte(contrat, remuneration, MISSIONS);
  const availableMissions = missions.filter(m => !phases.some(p => missionDe([m], p.phase_id)));
  const total = phases.reduce((s, p) => s + (Number(p.montant_phase) || 0), 0);

  const addPhase = () => {
    const next = availableMissions[0];
    if (!next) return;
    onChange([...phases, { phase_id: next.id, phase_name: next.name, avancement_pct: 0, montant_phase: 0 }]);
  };
  const updatePhase = (idx: number, patch: Partial<InvoicePhase>) => {
    const next = [...phases];
    next[idx] = { ...next[idx], ...patch };
    onChange(next);
  };
  const removePhase = (idx: number) => onChange(phases.filter((_, i) => i !== idx));

  return (
    <div className="space-y-3 p-4 rounded-lg" style={{ background: '#fff3bf', border: '1px solid #ffe066' }}>
      <div className="flex items-center justify-between">
        <label className="block text-sm font-medium" style={{ color: 'var(--tblr-text)' }}>{t('invoices_phases_label')}</label>
        <button
          type="button"
          onClick={addPhase}
          disabled={availableMissions.length === 0}
          className="flex items-center gap-1 px-2 py-1 rounded text-xs font-bold transition-colors disabled:opacity-50"
          style={{ background: 'var(--tblr-primary)', color: '#fff' }}
        >
          <IconPlus size={12} /> {t('invoices_add_phase')}
        </button>
      </div>
      {phases.length === 0 && (
        <p className="text-xs" style={{ color: '#7d4e00' }}>{t('invoices_no_phases')}</p>
      )}
      <div className="space-y-2">
        {phases.map((phase, idx) => {
          const montantPhaseBase = missionDe(missions, phase.phase_id)?.montant ?? 0;
          const montantAvancement = arrondiCentime(montantPhaseBase * (phase.avancement_pct || 0) / 100);
          return (
            <div key={phase.phase_id} className="flex items-center gap-2 p-2 rounded-lg flex-wrap" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
              <select
                className="text-xs font-semibold px-2 py-1.5 rounded outline-none"
                style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                value={phase.phase_id}
                onChange={e => {
                  const m = missionDe(missions, e.target.value);
                  updatePhase(idx, { phase_id: e.target.value, phase_name: m?.name || '', ...(m?.montant ? { montant_phase: arrondiCentime(m.montant * (phase.avancement_pct || 0) / 100) } : {}) });
                }}
              >
                <option value={phase.phase_id}>{phase.phase_name}</option>
                {availableMissions.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <div className="flex items-center gap-1">
                <input
                  type="number" min={0} max={100} step={5}
                  className="w-16 text-sm text-center rounded p-1 outline-none"
                  style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                  value={phase.avancement_pct}
                  onChange={e => {
                    const pct = Math.min(100, Math.max(0, Number(e.target.value) || 0));
                    // Mission inconnue du contrat : le montant saisi reste, il n'est pas remis à zéro.
                    updatePhase(idx, { avancement_pct: pct, ...(montantPhaseBase > 0 ? { montant_phase: arrondiCentime(montantPhaseBase * pct / 100) } : {}) });
                  }}
                />
                <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>%</span>
              </div>
              <div className="flex items-center gap-1 text-xs" style={{ color: 'var(--tblr-muted)' }}>
                <span>→</span>
                <input
                  type="number" min={0} step="0.01"
                  className="w-24 text-sm text-right rounded p-1 outline-none"
                  style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                  value={phase.montant_phase}
                  onChange={e => updatePhase(idx, { montant_phase: Number(e.target.value) || 0 })}
                />
                <span>€</span>
              </div>
              {montantAvancement > 0 && phase.montant_phase !== montantAvancement && (
                <button type="button" className="text-[0.6875rem] font-bold" style={{ color: 'var(--tblr-primary)' }} onClick={() => updatePhase(idx, { montant_phase: montantAvancement })}>
                  Auto
                </button>
              )}
              <button type="button" onClick={() => removePhase(idx)} className="ml-auto p-1" style={{ color: 'var(--tblr-muted)' }} title={t('invoices_remove_phase')}>
                <IconTrash size={14} />
              </button>
            </div>
          );
        })}
      </div>
      {phases.length > 0 && (
        <div className="flex items-center justify-between text-sm font-bold px-1 pt-1" style={{ color: 'var(--tblr-text)', borderTop: '1px solid #ffe066' }}>
          <span>{t('invoices_calculated_amount')}</span>
          <span>{formatCurrency(total, currency)}</span>
        </div>
      )}
      {!!remuneration && !contrat?.missions_list?.length && (
        <p className="text-xs flex items-center gap-1.5" style={{ color: '#7d4e00' }}><IconInfoCircle size={14} className="shrink-0" />{t('invoices_phases_no_contract')}</p>
      )}
      {!remuneration && (
        <p className="text-xs flex items-center gap-1.5" style={{ color: '#e67700' }}><IconInfoCircle size={14} className="shrink-0" />{t('invoices_no_remuneration')}</p>
      )}
    </div>
  );
}

export default function Invoices() {
  const { t } = useTranslation();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contrats, setContrats] = useState<ContratMOE[]>([]);
  const [currency, setCurrency] = useState('EUR');
  const { currentUser } = useUser();
  const canWrite = canWriteInvoices(currentUser?.system_role);
  const { confirm: confirmAction, dialog: confirmDialog } = useConfirmDialog();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isGeneratorOpen, setIsGeneratorOpen] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [isGroupedByProject, setIsGroupedByProject] = useState(true);
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set());
  const [sortConfig, setSortConfig] = useState<{ key: keyof Invoice | 'project_name'; direction: 'asc' | 'desc' } | null>({ key: 'due_date', direction: 'desc' });
  const [zohoConnected, setZohoConnected] = useState(false);
  const [isSyncingZoho, setIsSyncingZoho] = useState(false);
  const [zohoSyncResult, setZohoSyncResult] = useState<{ pushed: number; pulled: number; remaining?: number; errors: string[] } | null>(null);
  const [superpdpConnected, setSuperpdpConnected] = useState(false);
  const [sendingToPdp, setSendingToPdp] = useState<string | null>(null);
  const [pdpNotice, setPdpNotice] = useState<{ invoiceId: string; type: 'success' | 'error'; message: string } | null>(null);
  const [chorusProConnected, setChorusProConnected] = useState(false);
  const [chorusProModalInvoice, setChorusProModalInvoice] = useState<Invoice | null>(null);
  const [chorusProForm, setChorusProForm] = useState({ buyer_siret: '', buyer_service_code: '', engagement_number: '' });
  const [sendingToChorusPro, setSendingToChorusPro] = useState(false);
  const [chorusProNotice, setChorusProNotice] = useState<{ invoiceId: string; type: 'success' | 'error'; message: string } | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [editForm, setEditForm] = useState<Partial<Invoice>>({});
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [sendingInvoice, setSendingInvoice] = useState<Invoice | null>(null);
  const [sendForm, setSendForm] = useState({ to: '', subject: '', message: '' });
  const [sendAttachments, setSendAttachments] = useState<EmailAttachment[]>([]);
  const [isSending, setIsSending] = useState(false);
  const [sendResult, setSendResult] = useState<{ success: boolean; message: string } | null>(null);
  // Délai de paiement par défaut du cabinet (settings.invoicePaymentTermsDays,
  // réglable depuis /settings → Cabinet) : sert à préremplir l'échéance d'une
  // nouvelle facture tant qu'elle n'a pas été chargée, 30 jours étant la même
  // valeur par défaut que côté serveur (server/invoiceDueDate.ts).
  const [paymentTermsDays, setPaymentTermsDays] = useState(30);
  const defaultDueDate = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  const [newInvoice, setNewInvoice] = useState<Partial<Invoice>>({
    project_id: '',
    amount: 0,
    description: '',
    status: 'Draft',
    invoice_type: 'standard',
    due_date: defaultDueDate(30)
  });

  // Contrats MOE : montants par mission des acomptes. Sans eux, l'écran l'indique.
  useEffect(() => {
    fetchJson<ContratMOE[]>('/api/contrats_moe').then(setContrats).catch(err => console.error('Contrats MOE non lus', err));
  }, []);

  useEffect(() => {
    const loadData = async () => {
      try {
        const [invoicesData, projectsData, contactsData, settingsData] = await Promise.all([
          fetchJson<Invoice[]>('/api/invoices'),
          fetchJson<Project[]>('/api/projects'),
          fetchJson<Contact[]>('/api/contacts'),
          fetchJson<any>('/api/settings')
        ]);
        const enrichedInvoices = invoicesData.map(inv => ({
          ...inv,
          project_name: projectsData.find(p => p.id === inv.project_id)?.name || inv.project_name
        }));
        setInvoices(enrichedInvoices);
        setProjects(projectsData);
        setContacts(contactsData);
        if (settingsData?.currency) setCurrency(settingsData.currency);
        if (Number.isFinite(settingsData?.invoicePaymentTermsDays) && settingsData.invoicePaymentTermsDays >= 0) {
          setPaymentTermsDays(settingsData.invoicePaymentTermsDays);
        }
      } catch (err) {
        console.error('Invoices data fetch failed:', err);
      }
    };
    loadData();
    fetch('/api/zoho/status').then(r => r.json()).then(s => setZohoConnected(!!s.connected)).catch(() => {});
    fetch('/api/superpdp/status').then(r => r.json()).then(s => setSuperpdpConnected(!!s.connected)).catch(() => {});
    fetch('/api/chorus-pro/status').then(r => r.json()).then(s => setChorusProConnected(!!s.connected)).catch(() => {});
  }, []);

  // Lien direct depuis un agent (?open=<id>, voir recordLinks.ts côté
  // serveur) : ouvre la même modale qu'un clic sur la ligne.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const openId = searchParams.get('open');
    if (!openId || invoices.length === 0) return;
    const invoice = invoices.find(i => i.id === openId);
    if (invoice) handleOpenGenerator(invoice);
    setSearchParams(prev => { prev.delete('open'); return prev; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoices, searchParams]);

  const handleZohoSync = async () => {
    setIsSyncingZoho(true);
    setZohoSyncResult(null);
    try {
      const res = await fetch('/api/zoho/sync', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync échouée');
      setZohoSyncResult(data);
      fetchInvoices();
    } catch (err: any) {
      setZohoSyncResult({ pushed: 0, pulled: 0, errors: [err.message] });
    } finally {
      setIsSyncingZoho(false);
    }
  };

  const handleSendToPdp = async (invoice: Invoice) => {
    setSendingToPdp(invoice.id);
    setPdpNotice(null);
    try {
      const res = await fetchJson<{ success: boolean; superpdp_id?: number; status?: string; error?: string }>(
        `/api/superpdp/send/${invoice.id}`, { method: 'POST' }
      );
      if (res.success) {
        setInvoices(prev => prev.map(i => i.id === invoice.id ? { ...i, superpdp_id: res.superpdp_id, superpdp_status: res.status } : i));
        setPdpNotice({ invoiceId: invoice.id, type: 'success', message: `Facture envoyée au PDP (ID: ${res.superpdp_id}) — statut: ${res.status}` });
      } else {
        setPdpNotice({ invoiceId: invoice.id, type: 'error', message: res.error || 'Envoi échoué.' });
      }
    } catch (e: any) {
      setPdpNotice({ invoiceId: invoice.id, type: 'error', message: e.message });
    } finally {
      setSendingToPdp(null);
    }
  };

  // Chorus Pro n'est accessible que pour les marchés publics (maîtrises d'ouvrage
  // publiques) — les marchés privés passent par Super PDP.
  const isInvoicePublicMarket = (invoice: Invoice) => !!projects.find(p => p.id === invoice.project_id)?.is_public_client;

  const openChorusProModal = (invoice: Invoice) => {
    setChorusProNotice(null);
    const project = projects.find(p => p.id === invoice.project_id);
    setChorusProForm({
      buyer_siret: invoice.buyer_siret || project?.client_siret || '',
      buyer_service_code: invoice.buyer_service_code || '',
      engagement_number: invoice.engagement_number || '',
    });
    setChorusProModalInvoice(invoice);
  };

  const handleSendToChorusPro = async () => {
    if (!chorusProModalInvoice) return;
    const invoice = chorusProModalInvoice;
    setSendingToChorusPro(true);
    try {
      const res = await fetchJson<{ success: boolean; chorus_pro_id?: string; status?: string; error?: string }>(
        `/api/chorus-pro/send/${invoice.id}`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(chorusProForm) }
      );
      if (res.success) {
        setInvoices(prev => prev.map(i => i.id === invoice.id ? { ...i, chorus_pro_id: res.chorus_pro_id, chorus_pro_status: res.status, ...chorusProForm } : i));
        setChorusProNotice({ invoiceId: invoice.id, type: 'success', message: `Facture déposée sur Chorus Pro (ID: ${res.chorus_pro_id}).` });
        setChorusProModalInvoice(null);
      } else {
        setChorusProNotice({ invoiceId: invoice.id, type: 'error', message: res.error || 'Envoi échoué.' });
      }
    } catch (e: any) {
      setChorusProNotice({ invoiceId: invoice.id, type: 'error', message: e.message });
    } finally {
      setSendingToChorusPro(false);
    }
  };

  const fetchInvoices = async () => {
    try {
      const data = await fetchJson<Invoice[]>('/api/invoices');
      const enriched = data.map(inv => ({
        ...inv,
        project_name: projects.find(p => p.id === inv.project_id)?.name || inv.project_name
      }));
      setInvoices(enriched);
    } catch (err) {
      console.error('Invoices fetch failed:', err);
    }
  };

  const fetchProjects = async () => {
    try {
      const data = await fetchJson<Project[]>('/api/projects');
      setProjects(data);
    } catch (err) {
      console.error('Projects fetch failed:', err);
    }
  };

  const openEditModal = (invoice: Invoice) => {
    setEditingInvoice(invoice);
    setEditForm({ ...invoice });
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingInvoice) return;
    setIsSavingEdit(true);
    setEditError(null);
    try {
      // TVA et TTC sont calculés par le serveur : ceux du formulaire datent du chargement.
      const { tax_amount: _tva, total_amount: _ttc, items: _lignes, ...payload } = editForm;
      if (acompteCalculated !== null && !isEditLocked) payload.amount = acompteCalculated;
      if (payload.invoice_type === 'acompte' && payload.phases?.length) {
        payload.mission_id = payload.phases[0].phase_id;
        payload.mission_name = payload.phases[0].phase_name;
        payload.advancement_pct = payload.phases[0].avancement_pct;
      }
      const updated = await fetchJson<Invoice>(`/api/invoices/${editingInvoice.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      const enriched = { ...updated, project_name: projects.find(p => p.id === updated.project_id)?.name || updated.project_name };
      setInvoices(invoices.map(i => i.id === enriched.id ? enriched : i));
      setEditingInvoice(null);
    } catch (err: any) {
      console.error('Edit invoice failed:', err);
      setEditError(err?.message || t('invoices_edit_error'));
    } finally {
      setIsSavingEdit(false);
    }
  };

  const openSendModal = (invoice: Invoice) => {
    const project = projects.find(p => p.id === invoice.project_id);
    const billingContact = invoice.billing_contact_id ? contacts.find(c => c.id === invoice.billing_contact_id) : undefined;
    const clientContact = invoice.client_id ? contacts.find(c => c.id === invoice.client_id) : undefined;
    // Contact d'envoi (comptabilité...) d'abord, puis le Maître d'Ouvrage.
    const clientEmail = contactEmail(billingContact) || project?.client_email || project?.email_client || contactEmail(clientContact) || '';
    const affaireRef = invoice.affaire_invoice_number ? ` (réf. affaire ${invoice.affaire_invoice_number})` : '';
    const isAcompte = invoice.invoice_type === 'acompte';
    const phases = isAcompte ? getEffectivePhases(invoice) : [];
    const missionLine = phases.length > 0
      ? `${phases.map(p => `Phase : ${p.phase_name} (${p.avancement_pct}% d'avancement)`).join('\n')}\n`
      : '';
    const typeFacture = isAcompte ? "Facture d'acompte" : 'Facture';
    const typeFactureMinuscule = isAcompte ? "la facture d'acompte" : 'la facture';
    const projetNom = invoice.project_name || project?.name || '';
    const placeholderValues: Record<string, string> = {
      type_facture: typeFacture,
      type_facture_minuscule: typeFactureMinuscule,
      numero: String(invoice.invoice_number ?? ''),
      reference_affaire: affaireRef,
      projet: projetNom,
      missions: missionLine,
      montant_ht: formatCurrency(invoice.amount, currency),
      montant_ttc: formatCurrency(montantTtc(invoice), currency),
      echeance: formatDueDate(invoice.due_date),
    };
    // Fallback text if the tenant's "invoice" email template can't be fetched —
    // exactly what this modal always sent before templates existed.
    const fallbackSubject = `${typeFacture} N° ${invoice.invoice_number}${affaireRef} – ${projetNom}`;
    const fallbackMessage = `Bonjour,\n\nVeuillez trouver ci-joint ${typeFactureMinuscule} N° ${invoice.invoice_number}${affaireRef}.\n\n${missionLine}Montant HT : ${formatCurrency(invoice.amount, currency)}\nMontant TTC : ${formatCurrency(montantTtc(invoice), currency)}\nDate d'échéance : ${formatDueDate(invoice.due_date)}\n\nCordialement`;
    setSendingInvoice(invoice);
    setSendForm({ to: clientEmail, subject: fallbackSubject, message: fallbackMessage });
    setSendAttachments([]);
    setSendResult(null);

    fetchEmailTemplate('invoice').then(tpl => {
      if (!tpl) return;
      setSendForm({ to: clientEmail, subject: fillTemplate(tpl.subject, placeholderValues), message: fillTemplate(tpl.body, placeholderValues) });
    }).catch(err => console.error('fetchEmailTemplate(invoice) failed:', err));
  };

  const handleSendInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendingInvoice) return;
    setIsSending(true);
    setSendResult(null);
    try {
      if (sendingInvoice.status === 'Draft') {
        // Contrôle avant le départ de l'e-mail : le serveur refuse d'émettre
        // une facture dont les lignes ne correspondent pas au montant.
        const full = await fetchJson<Invoice>(`/api/invoices/${sendingInvoice.id}`);
        if (!lignesConformes(full.amount, full.items || [])) throw new Error(t('invoice_lines_mismatch'));
      }
      await fetchJson('/api/send-email', {
        method: 'POST',
        body: JSON.stringify({ to: sendForm.to, subject: sendForm.subject, text: sendForm.message, attachments: sendAttachments })
      });
      if (sendingInvoice.status === 'Draft') {
        const updated = await fetchJson<Invoice>(`/api/invoices/${sendingInvoice.id}`, {
          method: 'PUT',
          body: JSON.stringify({ status: 'Sent' })
        });
        const enriched = { ...updated, project_name: projects.find(p => p.id === updated.project_id)?.name || updated.project_name };
        setInvoices(invoices.map(i => i.id === enriched.id ? enriched : i));
      }
      setSendResult({ success: true, message: t('invoices_send_success') });
    } catch (err: any) {
      setSendResult({ success: false, message: err.message || t('invoices_send_error') });
    } finally {
      setIsSending(false);
    }
  };

  // A sent (or later) invoice has its legal content frozen server-side — see
  // the 409 in PUT /api/invoices/:id — so the amount/dates/description
  // fields are locked here too, rather than letting the user fill them in
  // only to have the save rejected.
  const isEditLocked = !!editingInvoice && editingInvoice.status !== 'Draft';

  // Computed: sum of the multi-phase avancement montants (edit modal)
  const acompteCalculated = useMemo(() => {
    if (editForm.invoice_type !== 'acompte' || !editForm.phases?.length) return null;
    return editForm.phases.reduce((s, p) => s + (Number(p.montant_phase) || 0), 0);
  }, [editForm.invoice_type, editForm.phases]);

  // Same for create modal
  const newAcompteCalculated = useMemo(() => {
    if (newInvoice.invoice_type !== 'acompte' || !newInvoice.phases?.length) return null;
    return newInvoice.phases.reduce((s, p) => s + (Number(p.montant_phase) || 0), 0);
  }, [newInvoice.invoice_type, newInvoice.phases]);

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = { ...newInvoice };
      if (newAcompteCalculated !== null) payload.amount = newAcompteCalculated;
      if (payload.invoice_type === 'acompte' && payload.phases?.length && !payload.description) {
        payload.description = `Acompte – ${payload.phases.map(p => `${p.phase_name} ${p.avancement_pct}%`).join(', ')}`;
      }
      if (payload.invoice_type === 'acompte' && payload.phases?.length) {
        // Compat descendante : la 1ère phase alimente aussi les anciens champs
        // mission_id/mission_name/advancement_pct pour les lectures pré-existantes.
        payload.mission_id = payload.phases[0].phase_id;
        payload.mission_name = payload.phases[0].phase_name;
        payload.advancement_pct = payload.phases[0].avancement_pct;
      }
      const saved = await fetchJson<Invoice>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      const enrichedSaved = {
        ...saved,
        project_name: projects.find(p => p.id === saved.project_id)?.name || saved.project_name
      };
      setInvoices([enrichedSaved, ...invoices]);
      setIsModalOpen(false);
      const problem = accountingSyncProblem((saved as Invoice & { accounting_sync?: AccountingSyncResult | null }).accounting_sync);
      if (problem !== null) alert(t('invoice_accounting_sync_problem', { error: problem }));
      setNewInvoice({
        project_id: '',
        amount: 0,
        description: '',
        status: 'Draft',
        invoice_type: 'standard',
        due_date: defaultDueDate(paymentTermsDays)
      });
    } catch (err: any) {
      console.error('Create invoice failed:', err);
      alert(t('invoice_action_failed', { error: err?.message || '' }));
    }
  };

  const handleUpdateStatus = async (invoice: Invoice, newStatus: Invoice['status']) => {
    try {
      const updated = await fetchJson<Invoice>(`/api/invoices/${invoice.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: newStatus })
      });
      const enrichedUpdated = {
        ...updated,
        project_name: projects.find(p => p.id === updated.project_id)?.name || updated.project_name
      };
      setInvoices(invoices.map(i => i.id === enrichedUpdated.id ? enrichedUpdated : i));
    } catch (err: any) {
      console.error('Update invoice status failed:', err);
      alert(t('invoice_action_failed', { error: err?.message || '' }));
    }
  };

  // Réservé aux brouillons (voir DELETE /api/invoices/:id) : une facture déjà
  // envoyée porte un numéro légal qui doit rester dans la séquence, elle ne
  // se supprime pas — elle s'annule par un avoir.
  const handleDeleteInvoice = async (invoice: Invoice) => {
    if (!window.confirm(t('invoices_confirm_delete', { number: invoice.invoice_number || '' }))) return;
    try {
      await fetchJson(`/api/invoices/${invoice.id}`, { method: 'DELETE' });
      setInvoices(invoices.filter(i => i.id !== invoice.id));
    } catch (err: any) {
      console.error('Delete invoice failed:', err);
      alert(err.message || t('invoices_delete_failed'));
    }
  };

  // Annulation d'une facture émise (POST /api/invoices/:id/cancel) : elle
  // garde son numéro et passe au statut « Annulée », dans Zoho aussi quand
  // elle y est liée. La rectification (avoir, facture rectificative) se
  // propose ensuite dans la fenêtre de la facture.
  const canCancel = (invoice: Invoice) => canWrite && invoice.status !== 'Draft' && invoice.status !== 'Cancelled' && invoice.invoice_type !== 'avoir';
  const handleCancelInvoice = async (invoice: Invoice) => {
    let reason = '';
    const confirmed = await confirmAction({
      title: t('invoice_cancel_title', { numero: invoice.invoice_number || '' }),
      tone: 'danger',
      confirmLabel: t('invoice_cancel_action'),
      cancelLabel: t('invoice_cancel_keep'),
      message: (
        <>
          <p>{t('invoice_cancel_message')}</p>
          <label className="block mt-3 text-xs font-medium" style={{ color: 'var(--tblr-text)' }}>
            {t('invoice_cancel_reason_label')}
            <textarea className="tblr-input mt-1 w-full" rows={2} maxLength={500} onChange={e => { reason = e.target.value; }} />
          </label>
        </>
      ),
    });
    if (!confirmed) return;
    try {
      const updated = await cancelInvoice(invoice.id, reason);
      setInvoices(prev => prev.map(i => i.id === invoice.id ? { ...i, ...updated, project_name: i.project_name } : i));
      if (editingInvoice?.id === invoice.id) {
        setEditingInvoice(prev => prev ? { ...prev, ...updated } : prev);
        setEditForm(prev => ({ ...prev, ...updated }));
      }
      alert(updated?.remote_cancelled ? t('invoice_cancel_done_remote', { remote: updated.remote_cancelled }) : t('invoice_cancel_done'));
    } catch (err: any) {
      alert(t('invoice_action_failed', { error: err?.message || '' }));
    }
  };

  // La liste (GET /api/invoices) ne porte plus les lignes chiffrées — voir
  // CLAUDE.md — donc ouvrir le générateur sur une facture existante va les
  // chercher à part plutôt que de compter sur ce que la liste avait déjà.
  const handleOpenGenerator = async (invoice: Invoice) => {
    // Le générateur ne s'ouvre qu'avec la facture complète : ouvert sur la
    // liste, il afficherait une ligne unique et l'enregistrerait à la place
    // des vraies lignes.
    try {
      const full = await fetchJson<Invoice>(`/api/invoices/${invoice.id}`);
      setSelectedInvoice(full);
      setIsGeneratorOpen(true);
    } catch (err: any) {
      console.error('Failed to fetch invoice detail:', err);
      alert(t('invoice_action_failed', { error: err?.message || '' }));
    }
  };

  const toggleProjectExpansion = (projectId: string) => {
    const newExpanded = new Set(expandedProjects);
    if (newExpanded.has(projectId)) {
      newExpanded.delete(projectId);
    } else {
      newExpanded.add(projectId);
    }
    setExpandedProjects(newExpanded);
  };

  const handleSort = (key: keyof Invoice | 'project_name') => {
    let direction: 'asc' | 'desc' = 'asc';
    if (sortConfig && sortConfig.key === key && sortConfig.direction === 'asc') {
      direction = 'desc';
    }
    setSortConfig({ key, direction });
  };

  const getSortedInvoices = (list: Invoice[]) => {
    if (!sortConfig) return list;

    return [...list].sort((a, b) => {
      const aValue = a[sortConfig.key as keyof Invoice] ?? '';
      const bValue = b[sortConfig.key as keyof Invoice] ?? '';

      if (aValue < bValue) return sortConfig.direction === 'asc' ? -1 : 1;
      if (aValue > bValue) return sortConfig.direction === 'asc' ? 1 : -1;
      return 0;
    });
  };

  const filteredInvoices = invoices.filter(i =>
    i.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
    i.project_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    i.invoice_number.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const sortedInvoices = getSortedInvoices(filteredInvoices);

  const groupedInvoices = sortedInvoices.reduce((acc, invoice) => {
    const projectId = invoice.project_id || 'general';
    if (!acc[projectId]) {
      acc[projectId] = {
        name: invoice.project_name || t('invoices_no_project'),
        invoices: []
      };
    }
    acc[projectId].invoices.push(invoice);
    return acc;
  }, {} as Record<string, { name: string; invoices: Invoice[] }>);

  const groupedInvoicesEntries = Object.entries(groupedInvoices);

  // La vue liste pagine les factures, la vue groupée pagine les affaires (un
  // groupe se déplie d'un bloc), sur téléphone comme sur ordinateur.
  const invoicesPagination = usePagination(sortedInvoices);
  const groupsPagination = usePagination(groupedInvoicesEntries);
  const activePagination = isGroupedByProject ? groupsPagination : invoicesPagination;

  const SortIcon = ({ column }: { column: keyof Invoice | 'project_name' }) => {
    if (sortConfig?.key !== column) return <IconArrowsSort size={14} className="opacity-20 group-hover:opacity-50 transition-opacity" />;
    return sortConfig.direction === 'asc'
      ? <IconSortAscending size={14} style={{ color: 'var(--tblr-primary)' }} />
      : <IconSortDescending size={14} style={{ color: 'var(--tblr-primary)' }} />;
  };

  // Shared input style
  const inputStyle: React.CSSProperties = { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' };

  // Factures en accordéon sur téléphone, à plat ou dans un groupe d'affaire. Dans
  // un groupe, le nom de l'affaire est déjà dans l'en-tête : on montre l'objet.
  const renderMobileInvoices = (rows: Invoice[], grouped = false) => (
    <MobileAccordionTable
      data={rows}
      keyField="id"
      emptyText={t('invoices_no_invoices')}
      columns={[
        { label: t('invoices_col_invoice_project'), primary: true, render: inv => (
          <div>
            <p className="font-semibold text-sm">{inv.invoice_number}</p>
            {inv.affaire_invoice_number && <p className="text-[0.6875rem] font-mono" style={{ color: 'var(--tblr-muted)' }}>{inv.affaire_invoice_number}</p>}
            <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{grouped ? inv.description : inv.project_name}</p>
          </div>
        )},
        { label: t('invoices_col_client'), render: inv => invoiceClientName(inv, projects, contacts) },
        { label: t('invoices_col_amount'), render: inv => <span className="font-mono font-bold">{formatCurrency(inv.amount)}</span> },
        { label: t('invoices_col_due_date'), render: inv => inv.due_date ? new Date(inv.due_date).toLocaleDateString('fr-FR') : '---' },
        { label: t('invoices_col_status'), render: inv => (
          <div>
            <span className="px-2 py-0.5 rounded-full text-[0.6875rem] font-bold uppercase" style={statusStyle(inv.status)}>{statusLabel(inv.status)}</span>
            {inv.invoice_type === 'avoir' && <span className="ml-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase" style={{ border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>{t('invoice_type_avoir')}</span>}
            {inv.accounting_deleted_at && (
              <span className="block mt-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase w-fit" style={{ background: '#ffe0e0', color: 'var(--tblr-danger)' }}>Supprimée sur Zoho</span>
            )}
          </div>
        )},
      ]}
      actions={inv => (
        <div className="flex gap-2">
          <button type="button" aria-label={t('invoices_generate_factur_x')} onClick={() => handleOpenGenerator(inv)} className="p-1.5 rounded-lg" style={{ color: 'var(--tblr-primary)', background: 'var(--tblr-primary-lt)' }}><IconEye size={15} /></button>
          {inv.status !== 'Paid' && inv.status !== 'Cancelled' && <button type="button" aria-label={t('invoices_mark_as_paid')} onClick={() => handleUpdateStatus(inv, 'Paid')} className="p-1.5 rounded-lg" style={{ color: '#2f9e44', background: '#d3f9d8' }}><IconCircleCheck size={15} /></button>}
          {canWrite && inv.status === 'Draft' && <button onClick={() => handleDeleteInvoice(inv)} className="p-1.5 rounded-lg" style={{ color: 'var(--tblr-danger)', background: '#ffe0e0' }} title="Supprimer"><IconTrash size={15} /></button>}
          {canCancel(inv) && <button onClick={() => handleCancelInvoice(inv)} className="p-1.5 rounded-lg" style={{ color: 'var(--tblr-danger)', background: 'var(--tblr-surface-2)' }} title={t('invoice_cancel_action')} aria-label={t('invoice_cancel_action')}><IconBan size={15} /></button>}
        </div>
      )}
    />
  );

  return (
    <div className="space-y-6">
      {confirmDialog}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('invoices')}</h1>
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('invoices_subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {zohoConnected && (
            <button
              onClick={handleZohoSync}
              disabled={isSyncingZoho}
              className="flex items-center gap-2 px-4 py-2.5 rounded-lg font-semibold press disabled:opacity-60"
              style={{ background: '#f76707', color: '#fff' }}
            >
              <IconRefresh size={18} className={isSyncingZoho ? 'animate-spin' : ''} />
              {t('zoho_sync_btn')}
            </button>
          )}
          {canWrite && <Link to="/invoices/tva" className="btn btn-secondary px-4 py-2.5"><IconReceiptTax size={18} /> {t('tva_bouton')}</Link>}
          {canWrite && (
            <button
              onClick={() => { setNewInvoice(inv => ({ ...inv, due_date: defaultDueDate(paymentTermsDays) })); setIsModalOpen(true); }}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-semibold press"
              style={{ background: 'var(--tblr-primary)', color: '#fff' }}
            >
              <IconPlus size={20} />
              {t('invoices_create_btn')}
            </button>
          )}
        </div>
      </div>

      {zohoSyncResult && (
        <div
          className="text-sm p-3 rounded-lg flex items-center justify-between gap-4"
          style={zohoSyncResult.errors.length > 0
            ? { background: '#fff3bf', color: '#e67700', border: '1px solid #ffe066' }
            : { background: '#d3f9d8', color: '#2f9e44', border: '1px solid #b2f2bb' }}
        >
          <span>
            {t('zoho_sync_result', { pushed: zohoSyncResult.pushed, pulled: zohoSyncResult.pulled })}
            {/* A sync pushes a bounded number of invoices per run and stops early
                if Zoho rate-limits it, so anything left over needs another run. */}
            {!!zohoSyncResult.remaining && (
              <span className="ml-2">· {zohoSyncResult.remaining} restante(s) : relancez la synchronisation.</span>
            )}
            {zohoSyncResult.errors.length > 0 && (
              <span className="ml-2">· {zohoSyncResult.errors.join(', ')}</span>
            )}
          </span>
          <button onClick={() => setZohoSyncResult(null)} className="shrink-0 opacity-60 hover:opacity-100">
            <IconX size={16} />
          </button>
        </div>
      )}

      <div className="flex flex-col md:flex-row items-center gap-4 p-4 rounded-lg shadow-sm" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
        <div className="relative flex-1 w-full">
          <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2" size={18} style={{ color: 'var(--tblr-muted)' }} />
          <input
            type="text"
            placeholder={t('invoices_search_placeholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500/20 transition"
            style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
          />
        </div>
        <div className="flex items-center gap-2 p-1 rounded-lg" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
          <button
            onClick={() => setIsGroupedByProject(true)}
            aria-pressed={isGroupedByProject}
            className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-bold transition"
            style={isGroupedByProject
              ? { background: 'var(--tblr-surface)', color: 'var(--tblr-primary)', boxShadow: 'var(--tblr-shadow)' }
              : { color: 'var(--tblr-muted)' }}
          >
            <IconLayoutGrid size={16} />
            {t('invoices_group_by_project')}
          </button>
          <button
            onClick={() => setIsGroupedByProject(false)}
            aria-pressed={!isGroupedByProject}
            className="flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-bold transition"
            style={!isGroupedByProject
              ? { background: 'var(--tblr-surface)', color: 'var(--tblr-primary)', boxShadow: 'var(--tblr-shadow)' }
              : { color: 'var(--tblr-muted)' }}
          >
            <IconList size={16} />
            {t('invoices_list_view')}
          </button>
        </div>
      </div>

      <div className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
        {/* Mobile accordion */}
        <div className="md:hidden">
          {isGroupedByProject && groupsPagination.pageItems.length > 0
            ? groupsPagination.pageItems.map(([projectId, group]) => {
              const isOpen = expandedProjects.has(projectId);
              return (
                <div key={projectId}>
                  <button type="button" aria-expanded={isOpen} onClick={() => toggleProjectExpansion(projectId)}
                    className="w-full px-4 py-3 flex items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
                    style={{ background: 'var(--tblr-surface-2)', borderBottom: '1px solid var(--tblr-border)' }}>
                    <span aria-hidden="true" className="shrink-0">
                      {isOpen
                        ? <IconChevronDown size={16} style={{ color: 'var(--tblr-primary)' }} />
                        : <IconChevronRight size={16} style={{ color: 'var(--tblr-muted)' }} />}
                    </span>
                    <span className="flex-1 min-w-0 font-bold text-sm [overflow-wrap:anywhere]" style={{ color: 'var(--tblr-text)' }}>{group.name}</span>
                    <span className="shrink-0 px-2 py-0.5 rounded-full text-[0.6875rem] font-bold" style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}>
                      {t(group.invoices.length > 1 ? 'invoices_count_invoices_plural' : 'invoices_count_invoices', { count: group.invoices.length })}
                    </span>
                  </button>
                  {isOpen && renderMobileInvoices(group.invoices, true)}
                </div>
              );
            })
            : renderMobileInvoices(invoicesPagination.pageItems)}
          <Pagination
            currentPage={activePagination.currentPage}
            totalPages={activePagination.totalPages}
            totalItems={activePagination.totalItems}
            pageSize={activePagination.pageSize}
            onPageChange={activePagination.setPage}
            className="border-t"
            style={{ borderColor: 'var(--tblr-border)' }}
          />
        </div>

        {/* Desktop table */}
        <div role="region" aria-label={t('invoices')} tabIndex={0} className="hidden md:block overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
          <table className="min-w-full text-left border-collapse">
            <thead>
              <tr style={{ background: 'var(--tblr-surface-2)', borderBottom: '1px solid var(--tblr-border)' }}>
                <th
                  scope="col"
                  aria-sort={sortConfig?.key === 'project_name' ? (sortConfig.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                  className="text-xs font-bold uppercase tracking-wider"
                  style={{ color: 'var(--tblr-muted)' }}
                >
                  <button type="button" onClick={() => handleSort('project_name')}
                    className="w-full px-6 py-4 flex items-center gap-2 text-left uppercase tracking-wider group focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                    {t('invoices_col_invoice_project')}
                    <SortIcon column="project_name" />
                  </button>
                </th>
                <th
                  scope="col"
                  aria-sort={sortConfig?.key === 'amount' ? (sortConfig.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                  className="text-xs font-bold uppercase tracking-wider"
                  style={{ color: 'var(--tblr-muted)' }}
                >
                  <button type="button" onClick={() => handleSort('amount')}
                    className="w-full px-6 py-4 flex items-center gap-2 text-left uppercase tracking-wider group focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                    {t('invoices_col_amount')}
                    <SortIcon column="amount" />
                  </button>
                </th>
                <th
                  scope="col"
                  aria-sort={sortConfig?.key === 'due_date' ? (sortConfig.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                  className="text-xs font-bold uppercase tracking-wider"
                  style={{ color: 'var(--tblr-muted)' }}
                >
                  <button type="button" onClick={() => handleSort('due_date')}
                    className="w-full px-6 py-4 flex items-center gap-2 text-left uppercase tracking-wider group focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                    {t('invoices_col_due_date')}
                    <SortIcon column="due_date" />
                  </button>
                </th>
                <th
                  scope="col"
                  aria-sort={sortConfig?.key === 'status' ? (sortConfig.direction === 'asc' ? 'ascending' : 'descending') : undefined}
                  className="text-xs font-bold uppercase tracking-wider"
                  style={{ color: 'var(--tblr-muted)' }}
                >
                  <button type="button" onClick={() => handleSort('status')}
                    className="w-full px-6 py-4 flex items-center gap-2 text-left uppercase tracking-wider group focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                    {t('invoices_col_status')}
                    <SortIcon column="status" />
                  </button>
                </th>
                <th scope="col" className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-right" style={{ color: 'var(--tblr-muted)' }}>{t('invoices_col_actions')}</th>
              </tr>
            </thead>
            <tbody>
              {isGroupedByProject ? (
                groupsPagination.pageItems.map(([projectId, group]) => (
                  <React.Fragment key={projectId}>
                    <tr
                      className="transition-colors"
                      style={{ background: 'var(--tblr-surface-2)', borderTop: '1px solid var(--tblr-border)', borderBottom: '1px solid var(--tblr-border)' }}
                    >
                      <td colSpan={5}>
                        <button type="button" aria-expanded={expandedProjects.has(projectId)} onClick={() => toggleProjectExpansion(projectId)}
                          className="w-full px-6 py-3 flex items-center gap-3 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                          <span aria-hidden="true" className="p-1 rounded shadow-sm" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
                            {expandedProjects.has(projectId)
                              ? <IconChevronDown size={16} style={{ color: 'var(--tblr-primary)' }} />
                              : <IconChevronRight size={16} style={{ color: 'var(--tblr-muted)' }} />}
                          </span>
                          <span className="font-bold text-sm transition-colors" style={{ color: 'var(--tblr-text)' }}>{group.name}</span>
                          <span className="px-2 py-0.5 rounded-full text-[0.6875rem] font-bold" style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}>
                            {group.invoices.length > 1 ? t('invoices_count_invoices_plural', { count: group.invoices.length }) : t('invoices_count_invoices', { count: group.invoices.length })}
                          </span>
                        </button>
                      </td>
                    </tr>
                    {expandedProjects.has(projectId) && group.invoices.map((invoice) => (
                      <tr key={invoice.id} className="transition-colors" style={{ borderTop: '1px solid var(--tblr-border)', borderLeft: '4px solid var(--tblr-primary)' }}>
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3 pl-4">
                            <div
                              className="p-2 rounded-lg"
                              style={invoice.invoice_type === 'acompte'
                                ? { background: '#fff3bf', color: '#e67700' }
                                : { background: '#d3f9d8', color: '#2f9e44' }}
                            >
                              <IconFileInvoice size={20} />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <p className="font-bold text-sm" style={{ color: 'var(--tblr-text)' }}>{invoice.invoice_number}</p>
                                {invoice.invoice_type === 'acompte' && (
                                  <span className="px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider" style={{ background: '#fff3bf', color: '#e67700' }}>{t('invoices_badge_acompte')}</span>
                                )}
                              </div>
                              {invoice.affaire_invoice_number && (
                                <p className="text-[0.6875rem] font-mono" style={{ color: 'var(--tblr-muted)' }}>{invoice.affaire_invoice_number}</p>
                              )}
                              <p className="text-xs truncate max-w-[200px]" style={{ color: 'var(--tblr-muted)' }}>{invoice.description}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4 font-mono font-bold text-sm" style={{ color: 'var(--tblr-text)' }}>
                          {formatCurrency(invoice.amount, currency)}
                        </td>
                        <td className="px-6 py-4 text-sm" style={{ color: 'var(--tblr-text)' }}>
                          <div className="flex items-center gap-1.5">
                            <IconClock size={14} style={{ color: 'var(--tblr-muted)' }} />
                            {formatDueDate(invoice.due_date)}
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <span className="px-2.5 py-1 rounded-full text-[0.6875rem] font-bold uppercase tracking-wider" style={statusStyle(invoice.status)}>
                            {statusLabel(invoice.status)}
                          </span>
                          {invoice.invoice_type === 'avoir' && (
                            <span className="block mt-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider w-fit" style={{ border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>{t('invoice_type_avoir')}</span>
                          )}
                          {invoice.accounting_deleted_at && (
                            <span className="block mt-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider w-fit" style={{ background: '#ffe0e0', color: 'var(--tblr-danger)' }} title={`Introuvable côté Zoho depuis le ${new Date(invoice.accounting_deleted_at).toLocaleDateString('fr-FR')} — probablement supprimée là-bas.`}>
                              Supprimée sur Zoho
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => openEditModal(invoice)}
                              className="p-1.5 rounded-lg transition-colors"
                              style={{ color: 'var(--tblr-muted)' }}
                              onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-text)'; (e.currentTarget as HTMLButtonElement).style.background = 'var(--tblr-surface-2)'; }}
                              onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                              title={t('invoices_edit_btn')}
                            >
                              <IconEdit size={18} />
                            </button>
                            {canWrite && invoice.status === 'Draft' && (
                              <button
                                onClick={() => handleDeleteInvoice(invoice)}
                                className="p-1.5 rounded-lg transition-colors"
                                style={{ color: 'var(--tblr-danger)' }}
                                onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = '#ffe0e0'}
                                onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                                title="Supprimer"
                              >
                                <IconTrash size={18} />
                              </button>
                            )}
                            {canCancel(invoice) && (
                              <button
                                onClick={() => handleCancelInvoice(invoice)}
                                className="p-1.5 rounded-lg transition-colors hover:bg-[var(--tblr-surface-2)]"
                                style={{ color: 'var(--tblr-danger)' }}
                                title={t('invoice_cancel_action')}
                                aria-label={t('invoice_cancel_action')}
                              >
                                <IconBan size={18} />
                              </button>
                            )}
                            <button
                              onClick={() => handleOpenGenerator(invoice)}
                              className="p-1.5 rounded-lg transition-colors"
                              style={{ color: 'var(--tblr-primary)' }}
                              onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = 'var(--tblr-primary-lt)'}
                              onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                              title="Generate Factur-X"
                            >
                              <IconFileCode size={18} />
                            </button>
                            {invoice.status !== 'Paid' && invoice.status !== 'Cancelled' && (
                              <button
                                onClick={() => openSendModal(invoice)}
                                className="p-1.5 rounded-lg transition-colors"
                                style={{ color: 'var(--tblr-primary)' }}
                                onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = 'var(--tblr-primary-lt)'}
                                onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                                title={t('invoices_send_btn')}
                              >
                                <IconSend size={18} />
                              </button>
                            )}
                            {invoice.status !== 'Paid' && invoice.status !== 'Cancelled' && (
                              <button
                                onClick={() => handleUpdateStatus(invoice, 'Paid')}
                                className="p-1.5 rounded-lg transition-colors"
                                style={{ color: '#2f9e44' }}
                                onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = '#d3f9d8'}
                                onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                                title="Mark as Paid"
                              >
                                <IconCircleCheck size={18} />
                              </button>
                            )}
                            {superpdpConnected && (
                              <button
                                onClick={() => handleSendToPdp(invoice)}
                                disabled={sendingToPdp === invoice.id}
                                className="p-1.5 rounded-lg transition-colors disabled:opacity-50"
                                style={{ color: invoice.superpdp_id ? '#2f9e44' : '#1971c2' }}
                                onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = '#e7f5ff'}
                                onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                                title={invoice.superpdp_id ? `Re-envoyer au PDP (${invoice.superpdp_status})` : 'Envoyer au PDP (Super PDP)'}
                              >
                                {sendingToPdp === invoice.id ? <IconLoader2 size={18} className="animate-spin" /> : <IconCloudUpload size={18} />}
                              </button>
                            )}
                            {chorusProConnected && isInvoicePublicMarket(invoice) && (
                              <button
                                onClick={() => openChorusProModal(invoice)}
                                className="p-1.5 rounded-lg transition-colors"
                                style={{ color: '#4338ca' }}
                                onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = '#eef2ff'}
                                onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                                title={invoice.chorus_pro_id ? `Re-envoyer à Chorus Pro (${invoice.chorus_pro_status})` : 'Envoyer à Chorus Pro'}
                              >
                                <IconBuildingBank size={18} />
                              </button>
                            )}
                          </div>
                          {invoice.superpdp_id && invoice.superpdp_status && (() => { const s = pdpStatusLabel(invoice.superpdp_status); return <span className="inline-block mt-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider" style={s.style}>{s.label}</span>; })()}
                          {invoice.chorus_pro_id && invoice.chorus_pro_status && (() => { const s = chorusProStatusLabel(invoice.chorus_pro_status); return <span className="inline-block mt-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider" style={s.style}>{s.label}</span>; })()}
                          {pdpNotice?.invoiceId === invoice.id && (
                            <div className="mt-1 text-[0.6875rem]" style={{ color: pdpNotice.type === 'success' ? '#2f9e44' : 'var(--tblr-danger)' }}>{pdpNotice.message}</div>
                          )}
                          {chorusProNotice?.invoiceId === invoice.id && (
                            <div className="mt-1 text-[0.6875rem]" style={{ color: chorusProNotice.type === 'success' ? '#2f9e44' : 'var(--tblr-danger)' }}>{chorusProNotice.message}</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </React.Fragment>
                ))
              ) : (
                invoicesPagination.pageItems.map((invoice) => (
                  <tr key={invoice.id} className="transition-colors" style={{ borderTop: '1px solid var(--tblr-border)' }}>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div
                          className="p-2 rounded-lg"
                          style={invoice.invoice_type === 'acompte'
                            ? { background: '#fff3bf', color: '#e67700' }
                            : { background: '#d3f9d8', color: '#2f9e44' }}
                        >
                          <IconFileInvoice size={20} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="font-bold text-sm" style={{ color: 'var(--tblr-text)' }}>{invoice.invoice_number}</p>
                            {invoice.invoice_type === 'acompte' && (
                              <span className="px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider" style={{ background: '#fff3bf', color: '#e67700' }}>{t('invoices_badge_acompte')}</span>
                            )}
                            <span className="text-[0.6875rem] font-mono" style={{ color: 'var(--tblr-muted)' }}>/</span>
                            <p className="text-xs font-medium" style={{ color: 'var(--tblr-primary)' }}>{invoice.project_name || 'General'}</p>
                          </div>
                          {invoice.affaire_invoice_number && (
                            <p className="text-[0.6875rem] font-mono" style={{ color: 'var(--tblr-muted)' }}>{invoice.affaire_invoice_number}</p>
                          )}
                          <p className="text-xs truncate max-w-[200px]" style={{ color: 'var(--tblr-muted)' }}>{invoice.description}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 font-mono font-bold text-sm" style={{ color: 'var(--tblr-text)' }}>
                      {formatCurrency(invoice.amount, currency)}
                    </td>
                    <td className="px-6 py-4 text-sm" style={{ color: 'var(--tblr-text)' }}>
                      <div className="flex items-center gap-1.5">
                        <IconClock size={14} style={{ color: 'var(--tblr-muted)' }} />
                        {formatDueDate(invoice.due_date)}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <span className="px-2.5 py-1 rounded-full text-[0.6875rem] font-bold uppercase tracking-wider" style={statusStyle(invoice.status)}>
                        {statusLabel(invoice.status)}
                      </span>
                      {invoice.invoice_type === 'avoir' && (
                        <span className="block mt-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider w-fit" style={{ border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>{t('invoice_type_avoir')}</span>
                      )}
                      {invoice.accounting_deleted_at && (
                        <span className="block mt-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider w-fit" style={{ background: '#ffe0e0', color: 'var(--tblr-danger)' }} title={`Introuvable côté Zoho depuis le ${new Date(invoice.accounting_deleted_at).toLocaleDateString('fr-FR')} — probablement supprimée là-bas.`}>
                          Supprimée sur Zoho
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          onClick={() => openEditModal(invoice)}
                          className="p-1.5 rounded-lg transition-colors"
                          style={{ color: 'var(--tblr-muted)' }}
                          onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-text)'; (e.currentTarget as HTMLButtonElement).style.background = 'var(--tblr-surface-2)'; }}
                          onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                          title={t('invoices_edit_btn')}
                        >
                          <IconEdit size={18} />
                        </button>
                        {canWrite && invoice.status === 'Draft' && (
                          <button
                            onClick={() => handleDeleteInvoice(invoice)}
                            className="p-1.5 rounded-lg transition-colors"
                            style={{ color: 'var(--tblr-danger)' }}
                            onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = '#ffe0e0'}
                            onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                            title="Supprimer"
                          >
                            <IconTrash size={18} />
                          </button>
                        )}
                        {canCancel(invoice) && (
                          <button
                            onClick={() => handleCancelInvoice(invoice)}
                            className="p-1.5 rounded-lg transition-colors hover:bg-[var(--tblr-surface-2)]"
                            style={{ color: 'var(--tblr-danger)' }}
                            title={t('invoice_cancel_action')}
                            aria-label={t('invoice_cancel_action')}
                          >
                            <IconBan size={18} />
                          </button>
                        )}
                        <button
                          onClick={() => handleOpenGenerator(invoice)}
                          className="p-1.5 rounded-lg transition-colors"
                          style={{ color: 'var(--tblr-primary)' }}
                          onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = 'var(--tblr-primary-lt)'}
                          onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                          title="Generate Factur-X"
                        >
                          <IconFileCode size={18} />
                        </button>
                        {invoice.status !== 'Paid' && invoice.status !== 'Cancelled' && (
                          <button
                            onClick={() => openSendModal(invoice)}
                            className="p-1.5 rounded-lg transition-colors"
                            style={{ color: 'var(--tblr-primary)' }}
                            onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = 'var(--tblr-primary-lt)'}
                            onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                            title={t('invoices_send_btn')}
                          >
                            <IconSend size={18} />
                          </button>
                        )}
                        {invoice.status !== 'Paid' && invoice.status !== 'Cancelled' && (
                          <button
                            onClick={() => handleUpdateStatus(invoice, 'Paid')}
                            className="p-1.5 rounded-lg transition-colors"
                            style={{ color: '#2f9e44' }}
                            onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = '#d3f9d8'}
                            onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                            title="Mark as Paid"
                          >
                            <IconCircleCheck size={18} />
                          </button>
                        )}
                        {superpdpConnected && (
                          <button
                            onClick={() => handleSendToPdp(invoice)}
                            disabled={sendingToPdp === invoice.id}
                            className="p-1.5 rounded-lg transition-colors disabled:opacity-50"
                            style={{ color: invoice.superpdp_id ? '#2f9e44' : '#1971c2' }}
                            onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = '#e7f5ff'}
                            onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                            title={invoice.superpdp_id ? `Re-envoyer au PDP (${invoice.superpdp_status})` : 'Envoyer au PDP (Super PDP)'}
                          >
                            {sendingToPdp === invoice.id ? <IconLoader2 size={18} className="animate-spin" /> : <IconCloudUpload size={18} />}
                          </button>
                        )}
                        {chorusProConnected && isInvoicePublicMarket(invoice) && (
                          <button
                            onClick={() => openChorusProModal(invoice)}
                            className="p-1.5 rounded-lg transition-colors"
                            style={{ color: '#4338ca' }}
                            onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.background = '#eef2ff'}
                            onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.background = 'transparent'}
                            title={invoice.chorus_pro_id ? `Re-envoyer à Chorus Pro (${invoice.chorus_pro_status})` : 'Envoyer à Chorus Pro'}
                          >
                            <IconBuildingBank size={18} />
                          </button>
                        )}
                      </div>
                      {invoice.superpdp_id && invoice.superpdp_status && (() => { const s = pdpStatusLabel(invoice.superpdp_status); return <span className="inline-block mt-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider" style={s.style}>{s.label}</span>; })()}
                      {invoice.chorus_pro_id && invoice.chorus_pro_status && (() => { const s = chorusProStatusLabel(invoice.chorus_pro_status); return <span className="inline-block mt-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-bold uppercase tracking-wider" style={s.style}>{s.label}</span>; })()}
                      {pdpNotice?.invoiceId === invoice.id && (
                        <div className="mt-1 text-[0.6875rem]" style={{ color: pdpNotice.type === 'success' ? '#2f9e44' : 'var(--tblr-danger)' }}>{pdpNotice.message}</div>
                      )}
                      {chorusProNotice?.invoiceId === invoice.id && (
                        <div className="mt-1 text-[0.6875rem]" style={{ color: chorusProNotice.type === 'success' ? '#2f9e44' : 'var(--tblr-danger)' }}>{chorusProNotice.message}</div>
                      )}
                    </td>
                  </tr>
                ))
              )}
              {sortedInvoices.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center" style={{ color: 'var(--tblr-muted)' }}>
                    {t('invoices_no_invoices')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <Pagination
            currentPage={activePagination.currentPage}
            totalPages={activePagination.totalPages}
            totalItems={activePagination.totalItems}
            pageSize={activePagination.pageSize}
            onPageChange={activePagination.setPage}
            className="border-t"
            style={{ borderColor: 'var(--tblr-border)' }}
          />
        </div>
      </div>

      <AnimatePresence>
        {isGeneratorOpen && selectedInvoice && (
          <InvoiceGenerator key={`invoice-generator-${selectedInvoice.id}`}
            onClose={() => setIsGeneratorOpen(false)}
            onSave={(updated) => {
              setInvoices(invoices.map(i => i.id === updated.id ? updated : i));
              setIsGeneratorOpen(false);
            }}
            initialData={selectedInvoice}
            project={projects.find(p => p.id === selectedInvoice.project_id)}
          />
        )}

        {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              ref={launchOriginRef}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="rounded-lg shadow-xl w-full max-w-lg overflow-hidden flex flex-col"
              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
            >
              <div className="p-6 flex items-center justify-between" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                <h2 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>{t('invoices_new_title')}</h2>
                <button onClick={() => setIsModalOpen(false)} style={{ color: 'var(--tblr-muted)' }}>
                  <IconX size={24} />
                </button>
              </div>
              <form onSubmit={handleCreateInvoice} className="p-6 space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_project_label')}</label>
                  <select
                    required
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20"
                    style={inputStyle}
                    value={newInvoice.project_id || ''}
                    onChange={e => setNewInvoice({...newInvoice, project_id: e.target.value})}
                  >
                    <option value="">{t('invoices_select_project')}</option>
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium mb-2" style={{ color: 'var(--tblr-text)' }}>{t('invoices_type_label')}</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setNewInvoice({...newInvoice, invoice_type: 'standard'})}
                      className="flex flex-col items-center gap-1 px-4 py-3 rounded-lg border-2 text-sm font-medium transition"
                      style={newInvoice.invoice_type === 'standard' || !newInvoice.invoice_type
                        ? { borderColor: 'var(--tblr-primary)', background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }
                        : { borderColor: 'var(--tblr-border)', color: 'var(--tblr-muted)' }}
                    >
                      <IconFileInvoice size={20} />
                      {t('invoices_type_standard')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewInvoice({...newInvoice, invoice_type: 'acompte'})}
                      className="flex flex-col items-center gap-1 px-4 py-3 rounded-lg border-2 text-sm font-medium transition"
                      style={newInvoice.invoice_type === 'acompte'
                        ? { borderColor: '#e67700', background: '#fff3bf', color: '#e67700' }
                        : { borderColor: 'var(--tblr-border)', color: 'var(--tblr-muted)' }}
                    >
                      <IconFileInvoice size={20} />
                      {t('invoices_type_acompte')}
                    </button>
                  </div>
                </div>
                {newInvoice.invoice_type === 'acompte' && (
                  <AcomptePhasesEditor
                    phases={newInvoice.phases || []}
                    onChange={phases => setNewInvoice({ ...newInvoice, phases })}
                    project={projects.find(p => p.id === newInvoice.project_id)}
                    contrat={contratDeLAffaire(contrats, newInvoice.project_id)}
                    currency={currency}
                    t={t}
                  />
                )}
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_amount_label')}</label>
                  <input
                    type="number" step="0.01"
                    required={newInvoice.invoice_type !== 'acompte' || newAcompteCalculated === null}
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20"
                    style={inputStyle}
                    value={newAcompteCalculated !== null ? newAcompteCalculated.toFixed(2) : (newInvoice.amount ?? '')}
                    readOnly={newAcompteCalculated !== null}
                    onChange={e => newAcompteCalculated === null && setNewInvoice({...newInvoice, amount: Number(e.target.value)})}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_due_date_label')}</label>
                  <input
                    type="date"
                    required
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20"
                    style={inputStyle}
                    value={newInvoice.due_date}
                    onChange={e => setNewInvoice({...newInvoice, due_date: e.target.value})}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_description_label')}</label>
                  <textarea
                    className="w-full h-32 px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 resize-none"
                    style={inputStyle}
                    value={newInvoice.description ?? ''}
                    onChange={e => setNewInvoice({...newInvoice, description: e.target.value})}
                  />
                </div>
                <div className="flex gap-3 pt-4">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="flex-1 px-4 py-2 rounded-lg font-medium transition-colors"
                    style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
                  >
                    {t('btn_cancel')}
                  </button>
                  <button
                    type="submit"
                    className="flex-1 px-4 py-2 rounded-lg font-medium transition-colors"
                    style={{ background: 'var(--tblr-primary)', color: '#fff' }}
                  >
                    {t('invoices_create_btn')}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}

        {/* Edit Invoice Modal */}
        {editingInvoice && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              ref={launchOriginRef}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="rounded-lg shadow-xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90dvh]"
              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
            >
              <div className="p-6 flex items-center justify-between shrink-0" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                <h2 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>{t('invoices_edit_title')}</h2>
                <button onClick={() => setEditingInvoice(null)} style={{ color: 'var(--tblr-muted)' }}><IconX size={24} /></button>
              </div>
              <form onSubmit={handleSaveEdit} className="p-6 space-y-4 overflow-y-auto">
                {isEditLocked && (
                  <div className="flex items-start gap-2 text-xs p-3 rounded-lg" style={{ background: '#fff3bf', color: '#7d4e00', border: '1px solid #ffe066' }}>
                    <IconInfoCircle size={16} className="shrink-0 mt-0.5" />
                    <span>{t('invoices_edit_locked_banner')}</span>
                  </div>
                )}

                <InvoiceCancellationPanel
                  invoice={editingInvoice}
                  canWrite={canWrite}
                  showHistoryToggle
                  onNotify={(message, tone) => { if (tone === 'error') alert(message); }}
                  onChanged={() => { void fetchInvoices(); }}
                  onOpenInvoice={(invoiceId) => {
                    const target = invoices.find(i => i.id === invoiceId);
                    if (target) openEditModal(target); else void fetchInvoices();
                  }}
                />
                {canCancel(editingInvoice) && (
                  <button type="button" className="btn-secondary" style={{ color: 'var(--tblr-danger)' }} onClick={() => handleCancelInvoice(editingInvoice)}>
                    <IconBan size={14} aria-hidden /> {t('invoice_cancel_action')}
                  </button>
                )}

                {/* Project attachment — always editable, notably to attach a
                    Zoho-imported invoice (which lands with no project) or to
                    reattach one to a different affaire. */}
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_project_label')}</label>
                  <select
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20"
                    style={inputStyle}
                    value={editForm.project_id || ''}
                    onChange={e => {
                      const newProjectId = e.target.value || null;
                      const newProject = projects.find(p => p.id === newProjectId);
                      // Le Maître d'Ouvrage d'une affaire est réputé être son
                      // client — voir resolveInvoiceClientId côté serveur —
                      // donc rattacher la facture à une affaire en reprend le
                      // client directement plutôt que de forcer une nouvelle
                      // recherche manuelle dans ContactAutocomplete juste en
                      // dessous. Toujours corrigeable ensuite : une affaire
                      // sans client_id (ou aucune affaire choisie) laisse le
                      // Maître d'Ouvrage déjà saisi inchangé.
                      setEditForm({
                        ...editForm,
                        project_id: newProjectId,
                        client_id: newProjectId ? (newProject?.client_id || null) : editForm.client_id,
                      });
                    }}
                  >
                    <option value="">{t('invoices_no_project_option')}</option>
                    {projects.map(p => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>

                {/* Maître d'Ouvrage : celui de l'opération. Sans affaire, il reste
                    à choisir (facture générale ou importée d'un connecteur). */}
                {(() => {
                  const linkedProject = projects.find(p => p.id === editForm.project_id);
                  const fromProject = !!linkedProject;
                  const client = contacts.find(c => c.id === editForm.client_id);
                  const missing = missingBuyerMentions(client);
                  const billing = contacts.find(c => c.id === editForm.billing_contact_id);
                  return (
                    <>
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_client_label')}</label>
                        {fromProject ? (
                          <p className="text-xs mb-1" style={{ color: 'var(--tblr-muted)' }}>{t('invoices_client_from_project')}</p>
                        ) : (
                          <ContactAutocomplete
                            contacts={contacts.filter(isClientContact)}
                            value={editForm.client_id || ''}
                            onChange={id => setEditForm({ ...editForm, client_id: id || null })}
                            placeholder={t('invoices_select_client')}
                          />
                        )}
                        {client ? (
                          <div className="mt-2 text-xs space-y-0.5 p-2 rounded-lg" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}>
                            {contactLegalLines(client).map((line, i) => <p key={i}>{line}</p>)}
                          </div>
                        ) : (
                          <p className="mt-1 text-xs flex items-center gap-1" style={{ color: '#e67700' }}>
                            <IconInfoCircle size={12} className="shrink-0" />{t(fromProject ? 'invoices_project_no_client_warning' : 'invoices_no_client_warning')}
                          </p>
                        )}
                        {client && (missing.length === 0 ? (
                          <p role="status" className="mt-2 text-xs flex items-center gap-1" style={{ color: '#2f9e44' }}>
                            <IconCircleCheck size={14} className="shrink-0" />{t('invoices_legal_mentions_ok')}
                          </p>
                        ) : (
                          <p role="alert" className="mt-2 text-xs flex items-start gap-1" style={{ color: '#e67700' }}>
                            <IconInfoCircle size={14} className="shrink-0 mt-px" />
                            <span>{t('invoices_legal_mentions_missing', { list: missing.map(m => t(`invoices_legal_mention_${m}`)).join(', ') })}</span>
                          </p>
                        ))}
                      </div>

                      {/* Contact d'envoi : comptabilité, finances... Toujours modifiable,
                          comme le projet : qui reçoit la facture n'en change pas le contenu légal. */}
                      <div>
                        <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_billing_contact_label')}</label>
                        <ContactAutocomplete
                          contacts={contacts}
                          value={editForm.billing_contact_id || ''}
                          onChange={id => setEditForm({ ...editForm, billing_contact_id: id || null })}
                          placeholder={t('invoices_billing_contact_placeholder')}
                        />
                        <p className="mt-1 text-xs" style={{ color: 'var(--tblr-muted)' }}>
                          {billing
                            ? (contactEmail(billing) || t('invoices_billing_contact_no_email'))
                            : t('invoices_billing_contact_hint')}
                        </p>
                      </div>
                    </>
                  );
                })()}

                {/* Invoice type toggle — always editable: recategorizing an
                    already-sent invoice (e.g. flagging a Zoho import as a
                    local acompte, to get its affaire_invoice_number) doesn't
                    touch the amount/description already sent to the client. */}
                <div>
                  <label className="block text-sm font-medium mb-2" style={{ color: 'var(--tblr-text)' }}>{t('invoices_type_label')}</label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['standard', 'acompte'] as const).map(type => (
                      <button
                        key={type}
                        type="button"
                        onClick={() => setEditForm({ ...editForm, invoice_type: type })}
                        className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border-2 text-sm font-medium transition"
                        style={editForm.invoice_type === type
                          ? type === 'acompte'
                            ? { borderColor: '#e67700', background: '#fff3bf', color: '#e67700' }
                            : { borderColor: 'var(--tblr-primary)', background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }
                          : { borderColor: 'var(--tblr-border)', color: 'var(--tblr-muted)' }}
                      >
                        <IconFileInvoice size={16} />
                        {t(`invoices_type_${type}`)}
                      </button>
                    ))}
                  </div>
                </div>

                {editForm.affaire_invoice_number && (
                  <p className="text-xs font-mono" style={{ color: 'var(--tblr-muted)' }}>
                    {t('invoices_affaire_number_label')} : <strong>{editForm.affaire_invoice_number}</strong>
                  </p>
                )}

                {/* Financial content — locked once the invoice has been sent
                    (see the 409 the server returns for the same reason). */}
                <fieldset disabled={isEditLocked} style={{ border: 'none', margin: 0, padding: 0 }} className="space-y-4">
                  {editForm.invoice_type === 'acompte' && (
                    <AcomptePhasesEditor
                      phases={editForm.phases || []}
                      onChange={phases => setEditForm({ ...editForm, phases })}
                      project={projects.find(p => p.id === editForm.project_id)}
                      contrat={contratDeLAffaire(contrats, editForm.project_id)}
                      currency={currency}
                      t={t}
                    />
                  )}

                  {/* Amount */}
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_amount_label')}</label>
                    <input
                      type="number" step="0.01"
                      className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
                      style={inputStyle}
                      value={acompteCalculated !== null ? acompteCalculated.toFixed(2) : (editForm.amount ?? '')}
                      readOnly={acompteCalculated !== null}
                      onChange={e => acompteCalculated === null && setEditForm({ ...editForm, amount: Number(e.target.value) })}
                    />
                  </div>

                  {/* Due date */}
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_due_date_label')}</label>
                    <input
                      type="date" required
                      className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
                      style={inputStyle}
                      value={editForm.due_date || ''}
                      onChange={e => setEditForm({ ...editForm, due_date: e.target.value })}
                    />
                  </div>

                  {/* Description */}
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_description_label')}</label>
                    <textarea
                      className="w-full h-24 px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 resize-none disabled:opacity-60"
                      style={inputStyle}
                      value={editForm.description || ''}
                      onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                    />
                  </div>
                </fieldset>

                {/* Status — always editable (payment workflow) */}
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_col_status')}</label>
                  <select
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20"
                    style={inputStyle}
                    value={editForm.status || 'Draft'}
                    disabled={editingInvoice.status === 'Cancelled'}
                    onChange={e => setEditForm({ ...editForm, status: e.target.value as Invoice['status'] })}
                  >
                    {/* « Annulée » ne se choisit pas ici : l'action « Annuler la facture »
                        l'annule aussi dans Zoho. Affichée seulement sur une facture annulée. */}
                    {(editingInvoice.status === 'Cancelled' ? ['Cancelled'] as const : ['Draft', 'Sent', 'Paid', 'Overdue'] as const).map(s => (
                      <option key={s} value={s}>{statusLabel(s)}</option>
                    ))}
                  </select>
                </div>

                {editError && (
                  <div className="text-sm p-3 rounded-lg" style={{ background: '#ffe3e3', color: 'var(--tblr-danger)' }}>
                    {editError}
                  </div>
                )}

                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingInvoice(null)}
                    className="flex-1 px-4 py-2 rounded-lg font-medium transition-colors"
                    style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
                  >
                    {t('btn_cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingEdit}
                    className="flex-1 px-4 py-2 rounded-lg font-medium transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
                    style={{ background: 'var(--tblr-primary)', color: '#fff' }}
                  >
                    <IconDeviceFloppy size={18} />
                    {isSavingEdit ? '...' : t('btn_save')}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}

        {/* Send Invoice Modal */}
        {sendingInvoice && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              ref={launchOriginRef}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="rounded-lg shadow-xl w-full max-w-lg overflow-hidden flex flex-col"
              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
            >
              <div className="p-6 flex items-center justify-between" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg" style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}>
                    <IconSend size={20} />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>{t('invoices_send_title')}</h2>
                    <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{sendingInvoice.invoice_number}</p>
                  </div>
                </div>
                <button onClick={() => { setSendingInvoice(null); setSendResult(null); }} style={{ color: 'var(--tblr-muted)' }}><IconX size={24} /></button>
              </div>
              <form onSubmit={handleSendInvoice} className="p-6 space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_send_to_label')}</label>
                  <ContactRecipientPicker className="mb-2" initialCategory="Client" onPick={c => { if (c.email) setSendForm(f => ({ ...f, to: c.email as string })); }} />
                  <input
                    type="email" required
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20"
                    style={inputStyle}
                    value={sendForm.to}
                    onChange={e => setSendForm({ ...sendForm, to: e.target.value })}
                    placeholder="client@exemple.fr"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_send_subject_label')}</label>
                  <input
                    type="text" required
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20"
                    style={inputStyle}
                    value={sendForm.subject}
                    onChange={e => setSendForm({ ...sendForm, subject: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('invoices_send_message_label')}</label>
                  <textarea
                    required rows={8}
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 resize-none font-mono text-sm"
                    style={inputStyle}
                    value={sendForm.message}
                    onChange={e => setSendForm({ ...sendForm, message: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('email_attachments_label')}</label>
                  <EmailAttachmentsField
                    attachments={sendAttachments}
                    onChange={setSendAttachments}
                    documentsQuery={sendingInvoice?.project_id ? { project_id: sendingInvoice.project_id } : undefined}
                  />
                </div>
                {sendResult && (
                  <div
                    className="text-sm p-3 rounded-lg"
                    style={sendResult.success
                      ? { background: '#d3f9d8', color: '#2f9e44' }
                      : { background: '#ffe3e3', color: 'var(--tblr-danger)' }}
                  >
                    {sendResult.message}
                  </div>
                )}
                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => { setSendingInvoice(null); setSendResult(null); }}
                    className="flex-1 px-4 py-2 rounded-lg font-medium transition-colors"
                    style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
                  >
                    {sendResult?.success ? t('btn_close') : t('btn_cancel')}
                  </button>
                  {!sendResult?.success && (
                    <button
                      type="submit"
                      disabled={isSending}
                      className="flex-1 px-4 py-2 rounded-lg font-medium transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
                      style={{ background: 'var(--tblr-primary)', color: '#fff' }}
                    >
                      <IconSend size={18} />
                      {isSending ? '...' : t('invoices_send_confirm')}
                    </button>
                  )}
                </div>
              </form>
            </motion.div>
          </div>
        )}
        {chorusProModalInvoice && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              ref={launchOriginRef}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="rounded-lg shadow-xl w-full max-w-lg overflow-hidden flex flex-col"
              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
            >
              <div className="p-6 flex items-center justify-between" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                <div className="flex items-center gap-3">
                  <div className="p-2 rounded-lg" style={{ background: '#eef2ff', color: '#4338ca' }}>
                    <IconBuildingBank size={20} />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>Envoyer à Chorus Pro</h2>
                    <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{chorusProModalInvoice.invoice_number}</p>
                  </div>
                </div>
                <button onClick={() => setChorusProModalInvoice(null)} style={{ color: 'var(--tblr-muted)' }}><IconX size={24} /></button>
              </div>
              <form onSubmit={e => { e.preventDefault(); handleSendToChorusPro(); }} className="p-6 space-y-4">
                <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
                  Renseignez les informations de la structure publique destinataire (maîtrise d'ouvrage). Ces informations sont mémorisées pour les prochains envois de cette facture.
                </p>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>SIRET du destinataire (structure publique) *</label>
                  <input
                    type="text" required
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 font-mono"
                    style={inputStyle}
                    value={chorusProForm.buyer_siret}
                    onChange={e => setChorusProForm({ ...chorusProForm, buyer_siret: e.target.value })}
                    placeholder="14 chiffres"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>Code du service exécutant</label>
                  <input
                    type="text"
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 font-mono"
                    style={inputStyle}
                    value={chorusProForm.buyer_service_code}
                    onChange={e => setChorusProForm({ ...chorusProForm, buyer_service_code: e.target.value })}
                    placeholder="Optionnel"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>Numéro d'engagement / de marché</label>
                  <input
                    type="text"
                    className="w-full px-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 font-mono"
                    style={inputStyle}
                    value={chorusProForm.engagement_number}
                    onChange={e => setChorusProForm({ ...chorusProForm, engagement_number: e.target.value })}
                    placeholder="Optionnel selon la structure"
                  />
                </div>
                {chorusProNotice?.invoiceId === chorusProModalInvoice.id && (
                  <div
                    className="text-sm p-3 rounded-lg"
                    style={chorusProNotice.type === 'success'
                      ? { background: '#d3f9d8', color: '#2f9e44' }
                      : { background: '#ffe3e3', color: 'var(--tblr-danger)' }}
                  >
                    {chorusProNotice.message}
                  </div>
                )}
                <div className="flex gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setChorusProModalInvoice(null)}
                    className="flex-1 px-4 py-2 rounded-lg font-medium transition-colors"
                    style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
                  >
                    {t('btn_cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={sendingToChorusPro}
                    className="flex-1 px-4 py-2 rounded-lg font-medium transition-colors disabled:opacity-60 flex items-center justify-center gap-2"
                    style={{ background: '#4338ca', color: '#fff' }}
                  >
                    {sendingToChorusPro ? <IconLoader2 size={18} className="animate-spin" /> : <IconBuildingBank size={18} />}
                    {sendingToChorusPro ? 'Envoi...' : 'Déposer sur Chorus Pro'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
