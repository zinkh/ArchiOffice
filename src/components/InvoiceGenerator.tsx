import * as React from 'react';
import { useState, useEffect } from 'react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useTranslation } from 'react-i18next';
import { IconX, IconEye, IconEdit, IconDownload, IconPlus, IconTrash, IconDeviceFloppy } from '@tabler/icons-react';
import { motion } from 'motion/react';
import { launchOriginRef } from '../lib/launchOrigin';
import { formatCurrency } from '../lib/utils';
import { fetchJson } from '../lib/api';
import type { Invoice, Project, InvoiceItem, InvoicePhase } from '../types';
import { autoSaveDocument } from '../lib/autoSaveDocument';
import { lignesPourEdition, montantsDesLignes, tauxTvaOu } from '../lib/invoiceTotals';
import { buildFacturXCiiXml } from '../lib/facturX';
import { appliquerProprietesPdf, proprietesDocument } from '../lib/documentProperties';
import { construireFacturePdf, type FacturePdfDonnees } from '../lib/invoicePdf';
import { choisirModele, NOM_MODELE_STANDARD, type DocumentModel } from '../lib/documentModels';
import { listerModeles } from '../lib/documentModelsApi';
import { loadLogoDataUrl, type LogoImage } from '../lib/pdfLetterhead';
import type { AgencySettings } from '../lib/proposalExport';
import { PdfPreviewFrame } from './documents/PdfPreviewFrame';

// Factures créées avant le modèle multi-phases : un seul mission_name/
// advancement_pct — on les affiche comme une phase unique de secours.
function getEffectivePhases(data: Partial<Invoice>): InvoicePhase[] {
  if (data.phases && data.phases.length > 0) return data.phases;
  if (data.mission_name) {
    return [{ phase_id: data.mission_id || '', phase_name: data.mission_name, avancement_pct: data.advancement_pct || 0, montant_phase: data.amount || 0 }];
  }
  return [];
}

interface InvoiceGeneratorProps {
  onClose: () => void;
  onSave?: (updatedInvoice: Invoice) => void;
  initialData?: Partial<Invoice>;
  project?: Project;
}

export function InvoiceGenerator({ onClose, onSave, initialData, project }: InvoiceGeneratorProps) {
  const { t } = useTranslation();
  const isAcompte = initialData?.invoice_type === 'acompte';
  const [data, setData] = useState<Partial<Invoice>>({
    invoice_number: `${isAcompte ? 'A' : 'F'}${new Date().getFullYear()}-${Math.floor(Math.random() * 10000).toString().padStart(4, '0')}`,
    issue_date: new Date().toISOString().split('T')[0],
    due_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    seller_name: '',
    seller_address: '',
    seller_siret: '',
    seller_vat_number: '',
    seller_iban: '',
    seller_bic: '',
    currency: 'EUR',
    ...initialData,
    vat_rate: tauxTvaOu(initialData?.vat_rate),
    items: lignesPourEdition(initialData || {}, 'Prestations architecturales'),
  });
  // Facture émise : son contenu légal est gelé (409 côté serveur). Les mentions
  // enregistrées priment alors sur les réglages actuels du cabinet, et seul le
  // choix du modèle de document s'enregistre.
  const isLocked = !!initialData?.status && initialData.status !== 'Draft';

  useEffect(() => {
    // Fetch global settings for seller info
    fetch('/api/settings')
      .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json(); })
      .then(settings => {
        if (settings && !settings.error) {
          const mention = (reglage?: string, enregistre?: string) => (isLocked ? enregistre || reglage : reglage || enregistre);
          setData(prev => ({
            ...prev,
            seller_name: mention(settings.agencyName, prev.seller_name),
            seller_address: mention(settings.address, prev.seller_address),
            seller_siret: mention(settings.siret, prev.seller_siret),
            seller_vat_number: mention(settings.vatNumber, prev.seller_vat_number),
            seller_iban: mention(settings.seller_iban, prev.seller_iban),
            seller_bic: mention(settings.seller_bic, prev.seller_bic),
            currency: settings.currency || prev.currency,
            // Le délai de paiement par défaut du cabinet (settings.invoicePaymentTermsDays,
            // réglable depuis /settings → Cabinet) ne doit remplacer l'échéance
            // pré-remplie que pour une facture NOUVELLE — une facture existante
            // rouverte pour édition (initialData.due_date déjà posé) garde la sienne.
            due_date: !initialData?.due_date && Number.isFinite(settings.invoicePaymentTermsDays) && settings.invoicePaymentTermsDays >= 0
              ? new Date(Date.now() + settings.invoicePaymentTermsDays * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
              : prev.due_date
          }));
          setReglages(settings);
        }
      })
      .catch(() => {});
  }, []);

  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  useEscapeKey(true, onClose);
  // Réglages du cabinet (en-tête, thème) et modèles de facture (Paramètres > Modèles).
  const [reglages, setReglages] = useState<AgencySettings>({});
  const [logo, setLogo] = useState<LogoImage | null>(null);
  const [modeles, setModeles] = useState<DocumentModel[]>([]);
  const [modelesErreur, setModelesErreur] = useState<string | null>(null);
  useEffect(() => {
    let annule = false;
    listerModeles('facture')
      .then(liste => { if (!annule) setModeles(liste); })
      .catch(e => { if (!annule) setModelesErreur((e as { message?: string }).message || 'Modèles indisponibles.'); });
    return () => { annule = true; };
  }, []);
  useEffect(() => {
    let annule = false;
    loadLogoDataUrl(typeof reglages.logoUrl === 'string' ? reglages.logoUrl : undefined).then(l => { if (!annule) setLogo(l); });
    return () => { annule = true; };
  }, [reglages.logoUrl]);

  const { net, tva, vat, gross } = montantsDesLignes(data.items || [], tauxTvaOu(data.vat_rate));

  // Le taux de l'en-tête s'applique aux lignes qui le suivaient ; une ligne à un autre taux garde le sien.
  const changerTauxTva = (taux: number) => setData(prev => {
    const ancien = tauxTvaOu(prev.vat_rate);
    return { ...prev, vat_rate: taux, items: prev.items?.map(i => tauxTvaOu(i.vat_rate, ancien) === ancien ? { ...i, vat_rate: taux } : i) };
  });

  // The Maître d'Ouvrage this invoice is billed to — `data.client` is joined
  // server-side from invoices.client_id (see GET /api/invoices/:id in
  // server/routes/invoices.ts) and takes priority over the project's own
  // client_siret/address, which used to be the ONLY source here (and only
  // for the visual preview — the Factur-X XML/JSON export below didn't read
  // even that much, so a generated invoice never carried the buyer's SIRET
  // or VAT number at all, regardless of what the project knew).
  const buyer = {
    name: data.client?.name || project?.client || 'Client',
    address: data.client
      ? [data.client.address, [data.client.zip, data.client.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')
      : (project?.address || ''),
    siret: data.client?.siret || project?.client_siret || undefined,
    vatNumber: data.client?.vat_number || undefined,
    email: data.client?.email || undefined,
  };

  const generateFacturXXML = () => buildFacturXCiiXml({
    invoiceNumber: data.invoice_number || '',
    invoiceType: data.invoice_type,
    issueDate: data.issue_date || '',
    dueDate: data.due_date,
    currency: data.currency,
    vatRate: data.vat_rate ?? 20,
    items: (data.items || []).map(item => ({
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unit_price,
      vatRate: item.vat_rate,
    })),
    seller: {
      name: data.seller_name || '',
      address: data.seller_address,
      siret: data.seller_siret,
      vatNumber: data.seller_vat_number,
      iban: data.seller_iban,
    },
    buyer,
  });

  const handleSave = async () => {
    if (!data.id) return;
    setIsSaving(true);
    try {
      const payload = isLocked
        ? { document_model_id: data.document_model_id ?? null }
        : { ...data, amount: net, tax_amount: vat, total_amount: gross };

      // fetchJson (unlike a raw fetch) throws with the server's own `error`
      // message on a non-2xx response — notably the 409 PUT /api/invoices/:id
      // now returns when the invoice has already been sent and its content is
      // locked. A bare fetch here used to leave that response's `res.ok ===
      // false` unhandled: the save silently did nothing, with no feedback at
      // all — the one thing this screen must never do, since it's the only
      // invoice-editing surface reachable from the mobile view.
      const updated = await fetchJson<Invoice>(`/api/invoices/${data.id}`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      onSave?.(updated);
      alert(t('invoice_generator_save_success'));
    } catch (err: any) {
      console.error(err);
      alert(err?.message || t('invoice_generator_save_failed'));
    } finally {
      setIsSaving(false);
    }
  };

  // Données de la facture pour le générateur PDF (invoicePdf.ts), lues depuis l'état de l'écran.
  const donneesPdf = (): FacturePdfDonnees => ({
    invoice_number: data.invoice_number || '',
    invoice_type: data.invoice_type,
    issue_date: data.issue_date,
    due_date: data.due_date,
    affaire_invoice_number: data.affaire_invoice_number,
    currency: data.currency,
    items: (data.items || []).map(item => ({ description: item.description, quantity: item.quantity, unit_price: item.unit_price, vat_rate: item.vat_rate })),
    phases: getEffectivePhases(data),
    projectName: project?.name,
    projectAddress: project?.address || undefined,
    seller: {
      name: data.seller_name || '', address: data.seller_address, siret: data.seller_siret, vatNumber: data.seller_vat_number,
      iban: data.seller_iban, bic: data.seller_bic,
      phone: typeof reglages.phone === 'string' ? reglages.phone : undefined,
      email: typeof reglages.email === 'string' ? reglages.email : undefined,
    },
    buyer: {
      name: buyer.name, address: buyer.address, siret: buyer.siret, vatNumber: buyer.vatNumber,
      attention: data.billing_contact && data.billing_contact.name !== buyer.name ? data.billing_contact.name : undefined,
    },
  });
  // Modèle appliqué : celui que la facture retient, sinon le modèle par défaut du cabinet, sinon le standard.
  const { config: configModele } = choisirModele(modeles, 'facture', data.document_model_id);
  // Pas de useCallback : l'aperçu ne se reconstruit que lorsque `cleApercu` change (PdfPreviewFrame garde la dernière fonction).
  const construirePdf = () => construireFacturePdf(donneesPdf(), reglages, configModele, { logo });
  const cleApercu = JSON.stringify([data, configModele, !!logo, reglages.agencyName]);

  const exportPDF = async () => {
    setIsGenerating(true);
    try {
      const pdf = await construirePdf();
      const invoiceLabel = data.invoice_type === 'acompte' ? 'Acompte' : 'Facture';
      const filename = `${invoiceLabel}_${data.invoice_number}.pdf`;
      // Métadonnées : le cabinet émetteur (réglages actifs, à défaut le vendeur de la facture) et l'affaire facturée.
      const proprietes = proprietesDocument({
        titre: `${invoiceLabel} ${data.invoice_number ?? ''}`.trim(),
        categorie: invoiceLabel,
        affaire: project?.name ? { nom: project.name, numero: project.project_code || project.reference, client: project.client } : undefined,
      });
      appliquerProprietesPdf(pdf, {
        ...proprietes,
        auteur: proprietes.societe ? proprietes.auteur : (data.seller_name || proprietes.auteur),
      });
      pdf.save(filename);

      // Auto-save to Documents module
      const pdfBlob = pdf.output('blob');
      autoSaveDocument({
        blob: pdfBlob,
        filename,
        name: `${invoiceLabel} ${data.invoice_number}`,
        projectId: project?.id,
        phase: 'Général',
        category: 'Contract',
      });

      // Le XML Factur-X part à côté du PDF (l'intégration PDF/A-3 viendra ensuite).
      const xml = generateFacturXXML();
      const blob = new Blob([xml], { type: 'text/xml' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `factur-x.xml`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('PDF Generation Error:', err);
      alert(t('invoice_generator_pdf_generation_failed'));
    } finally {
      setIsGenerating(false);
    }
  };

  const addItem = () => {
    const newItem: InvoiceItem = {
      id: crypto.randomUUID(),
      description: '',
      quantity: 1,
      unit_price: 0,
      vat_rate: tauxTvaOu(data.vat_rate)
    };
    setData({ ...data, items: [...(data.items || []), newItem] });
  };

  const removeItem = (id: string) => {
    setData({ ...data, items: data.items?.filter(i => i.id !== id) });
  };

  const updateItem = (id: string, field: keyof InvoiceItem, value: any) => {
    setData({
      ...data,
      items: data.items?.map(i => i.id === id ? { ...i, [field]: value } : i)
    });
  };

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/60 backdrop-blur-sm" onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.div 
        ref={launchOriginRef}
        initial={{ opacity: 0, scale: 0.9, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.9, y: 20 }}
        className="bg-white dark:bg-zinc-900 shadow-2xl w-full max-w-6xl h-[100dvh] sm:h-[90dvh] rounded-none sm:rounded-2xl flex flex-col overflow-hidden border border-zinc-200 dark:border-zinc-800"
      >
        {/* Header : sur un téléphone, titre et fermeture, puis le choix de vue, puis les actions. */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] border-b border-zinc-100 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-4 min-w-0">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base sm:text-lg font-bold text-zinc-900 dark:text-white">Générateur de facture<span className="hidden sm:inline"> (Factur-X Ready)</span></h2>
              <button onClick={onClose} aria-label="Fermer" className="lg:hidden p-2 -mr-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-500 rounded-full transition-colors">
                <IconX size={22} />
              </button>
            </div>
            <div className="flex bg-zinc-200 dark:bg-zinc-800 p-1 rounded-lg" role="tablist">
              <button
                role="tab"
                aria-selected={view === 'edit'}
                onClick={() => setView('edit')}
                className={`flex-1 lg:flex-none justify-center flex items-center gap-2 px-3 py-2 lg:py-1.5 rounded-md text-sm font-medium transition ${view === 'edit' ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}`}
              >
                <IconEdit size={16} />
                Édition
              </button>
              <button
                role="tab"
                aria-selected={view === 'preview'}
                onClick={() => setView('preview')}
                className={`flex-1 lg:flex-none justify-center flex items-center gap-2 px-3 py-2 lg:py-1.5 rounded-md text-sm font-medium transition ${view === 'preview' ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-white shadow-sm' : 'text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300'}`}
              >
                <IconEye size={16} />
                Aperçu
              </button>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Modèle de la facture (Paramètres > Modèles) ; vide = modèle par défaut du cabinet. */}
            <label className="flex items-center gap-2 text-xs font-medium" style={{ color: 'var(--tblr-muted)' }}>
              <span className="hidden sm:inline">Modèle</span>
              <select
                className="tblr-input max-w-[12rem]"
                aria-label="Modèle de la facture"
                value={data.document_model_id && modeles.some(m => m.id === data.document_model_id) ? data.document_model_id : ''}
                onChange={e => setData({ ...data, document_model_id: e.target.value || null })}
              >
                <option value="">Par défaut ({modeles.find(m => m.est_defaut)?.nom ?? NOM_MODELE_STANDARD})</option>
                {modeles.map(m => <option key={m.id} value={m.id}>{m.nom}</option>)}
              </select>
            </label>
            <button
              onClick={handleSave}
              disabled={isSaving}
              className="flex-1 lg:flex-none justify-center flex items-center gap-2 px-4 py-2.5 lg:py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white rounded-lg text-sm font-bold shadow-lg shadow-blue-500/20 press"
            >
              {isSaving ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              ) : (
                <IconDeviceFloppy size={18} />
              )}
              {isSaving ? 'Enregistrement...' : 'Enregistrer'}
            </button>
            <button
              onClick={exportPDF}
              disabled={isGenerating}
              className="flex-1 lg:flex-none justify-center flex items-center gap-2 px-4 py-2.5 lg:py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white rounded-lg text-sm font-bold shadow-lg shadow-emerald-500/20 press"
            >
              {isGenerating ? (
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
              ) : (
                <IconDownload size={18} />
              )}
              {isGenerating ? 'Génération...' : <>Exporter<span className="hidden sm:inline"> (Factur-X)</span></>}
            </button>
            <button onClick={onClose} aria-label="Fermer" className="hidden lg:block p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-400 rounded-full transition-colors">
              <IconX size={20} />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-6 bg-zinc-100 dark:bg-zinc-950 relative flex flex-col">
          {modelesErreur && (
            <p role="alert" className="mb-2 text-xs" style={{ color: 'var(--tblr-warning)' }}>
              Les modèles de facture n’ont pas pu être lus ({modelesErreur}) : le modèle standard s’applique.
            </p>
          )}
          {view === 'preview' && (
            <PdfPreviewFrame construire={construirePdf} cle={cleApercu} titre="Aperçu de la facture" className="h-full min-h-[60dvh]" />
          )}

          {view === 'edit' && (
            <div className="max-w-4xl mx-auto space-y-8">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="md:col-span-2 space-y-6">
                  {/* General Info */}
                  <div className="bg-white dark:bg-zinc-900 p-4 sm:p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-4">
                    <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-400">Informations Générales</h3>
                    <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-zinc-500">N° Facture</label>
                        <input 
                          type="text" 
                          value={data.invoice_number || ''}
                          onChange={e => setData({...data, invoice_number: e.target.value})}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                        />
                      </div>
                      {data.affaire_invoice_number && (
                        <div className="space-y-1">
                          <label className="text-xs font-medium text-zinc-500">Réf. affaire</label>
                          <input
                            type="text"
                            readOnly
                            value={data.affaire_invoice_number}
                            className="w-full px-3 py-2 bg-zinc-100 dark:bg-zinc-800/50 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm font-mono text-zinc-500"
                          />
                        </div>
                      )}
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-zinc-500">Date d'émission</label>
                        <input
                          type="date"
                          value={data.issue_date || ''}
                          onChange={e => setData({...data, issue_date: e.target.value})}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-zinc-500">Date d'échéance</label>
                        <input 
                          type="date" 
                          value={data.due_date || ''}
                          onChange={e => setData({...data, due_date: e.target.value})}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-zinc-500">Taux TVA (%)</label>
                        <input 
                          type="number" 
                          value={data.vat_rate || 0}
                          min={0}
                          max={100}
                          onChange={e => changerTauxTva(parseFloat(e.target.value) || 0)}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Items */}
                  <div className="bg-white dark:bg-zinc-900 p-4 sm:p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-4">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-400">Lignes de facture</h3>
                      <button onClick={addItem} className="p-1.5 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-400 rounded-lg transition-colors">
                        <IconPlus size={16} />
                      </button>
                    </div>
                    <div className="space-y-3">
                      {data.items?.map((item) => (
                        <div key={item.id} className="flex gap-3 items-start p-3 bg-zinc-50 dark:bg-zinc-800/50 rounded-lg border border-zinc-100 dark:border-zinc-800">
                          <div className="flex-1 space-y-3">
                            <input 
                              type="text" 
                              placeholder="Description"
                              value={item.description || ''}
                              onChange={e => updateItem(item.id, 'description', e.target.value)}
                              className="w-full px-3 py-2 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                            />
                            <div className="grid grid-cols-2 gap-3">
                              <input 
                                type="number" 
                                placeholder="Qté"
                                value={item.quantity || 0}
                                onChange={e => updateItem(item.id, 'quantity', parseFloat(e.target.value) || 0)}
                                className="w-full px-3 py-2 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                              />
                              <input 
                                type="number" 
                                placeholder="Prix Unit. HT"
                                value={item.unit_price || 0}
                                onChange={e => updateItem(item.id, 'unit_price', parseFloat(e.target.value) || 0)}
                                className="w-full px-3 py-2 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                              />
                            </div>
                          </div>
                          <button onClick={() => removeItem(item.id)} className="p-2 text-zinc-400 hover:text-red-500 transition-colors">
                            <IconTrash size={18} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="space-y-6">
                  {/* Seller Details */}
                  <div className="bg-white dark:bg-zinc-900 p-4 sm:p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-4">
                    <h3 className="text-sm font-bold uppercase tracking-wider text-zinc-400">Détails Émetteur</h3>
                    <div className="space-y-3">
                      <div className="space-y-1">
                        <label className="text-[0.6875rem] font-bold text-zinc-500 uppercase">Nom / Agence</label>
                        <input 
                          type="text" 
                          value={data.seller_name || ''}
                          onChange={e => setData({...data, seller_name: e.target.value})}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[0.6875rem] font-bold text-zinc-500 uppercase">Adresse</label>
                        <textarea 
                          value={data.seller_address || ''}
                          onChange={e => setData({...data, seller_address: e.target.value})}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm h-20 resize-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[0.6875rem] font-bold text-zinc-500 uppercase">SIRET</label>
                        <input 
                          type="text" 
                          value={data.seller_siret || ''}
                          onChange={e => setData({...data, seller_siret: e.target.value})}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[0.6875rem] font-bold text-zinc-500 uppercase">N° TVA</label>
                        <input 
                          type="text" 
                          value={data.seller_vat_number || ''}
                          onChange={e => setData({...data, seller_vat_number: e.target.value})}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[0.6875rem] font-bold text-zinc-500 uppercase">IBAN</label>
                        <input 
                          type="text" 
                          value={data.seller_iban || ''}
                          onChange={e => setData({...data, seller_iban: e.target.value})}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[0.6875rem] font-bold text-zinc-500 uppercase">BIC</label>
                        <input 
                          type="text" 
                          value={data.seller_bic || ''}
                          onChange={e => setData({...data, seller_bic: e.target.value})}
                          className="w-full px-3 py-2 bg-zinc-50 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Totals Summary */}
                  <div className="bg-emerald-600 text-white p-4 sm:p-6 rounded-xl shadow-lg shadow-emerald-500/20 space-y-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider opacity-80">Récapitulatif</h3>
                    <div className="space-y-2">
                      <div className="flex justify-between text-sm">
                        <span>Total HT</span>
                        <span>{formatCurrency(net, data.currency)}</span>
                      </div>
                      {tva.map(ligneTva => (
                        <div key={ligneTva.taux} className="flex justify-between text-sm opacity-80">
                          <span>TVA ({ligneTva.taux}%)</span>
                          <span>{formatCurrency(ligneTva.montant, data.currency)}</span>
                        </div>
                      ))}
                      <div className="flex justify-between text-xl font-bold border-t border-white/20 pt-2">
                        <span>Total TTC</span>
                        <span>{formatCurrency(gross, data.currency)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
