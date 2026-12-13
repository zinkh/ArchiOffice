import * as React from 'react';
import { useState, useRef, useEffect } from 'react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { useTranslation } from 'react-i18next';
import { IconX, IconEye, IconEdit, IconDownload, IconPlus, IconTrash, IconDeviceFloppy } from '@tabler/icons-react';
import { motion } from 'motion/react';
import { launchOriginRef } from '../lib/launchOrigin';
import { formatCurrency } from '../lib/utils';
import { fetchJson } from '../lib/api';
import type { Invoice, Project, InvoiceItem, InvoicePhase } from '../types';
import { autoSaveDocument } from '../lib/autoSaveDocument';
import { buildFacturXCiiXml } from '../lib/facturX';
import { appliquerProprietesPdf, proprietesDocument } from '../lib/documentProperties';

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
    vat_rate: 20,
    seller_name: '',
    seller_address: '',
    seller_siret: '',
    seller_vat_number: '',
    seller_iban: '',
    seller_bic: '',
    currency: 'EUR',
    items: [
      { id: crypto.randomUUID(), description: initialData?.description || 'Prestations architecturales', quantity: 1, unit_price: initialData?.amount || 0, vat_rate: 20 }
    ],
    ...initialData
  });

  useEffect(() => {
    // Fetch global settings for seller info
    fetch('/api/settings')
      .then(res => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json(); })
      .then(settings => {
        if (settings && !settings.error) {
          setData(prev => ({
            ...prev,
            seller_name: settings.agencyName || prev.seller_name,
            seller_address: settings.address || prev.seller_address,
            seller_siret: settings.siret || prev.seller_siret,
            seller_vat_number: settings.vatNumber || prev.seller_vat_number,
            seller_iban: settings.seller_iban || prev.seller_iban,
            seller_bic: settings.seller_bic || prev.seller_bic,
            currency: settings.currency || prev.currency,
            // Le délai de paiement par défaut du cabinet (settings.invoicePaymentTermsDays,
            // réglable depuis /settings → Cabinet) ne doit remplacer l'échéance
            // pré-remplie que pour une facture NOUVELLE — une facture existante
            // rouverte pour édition (initialData.due_date déjà posé) garde la sienne.
            due_date: !initialData?.due_date && Number.isFinite(settings.invoicePaymentTermsDays) && settings.invoicePaymentTermsDays >= 0
              ? new Date(Date.now() + settings.invoicePaymentTermsDays * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
              : prev.due_date
          }));
          if (settings.logoUrl) setLogoUrl(settings.logoUrl);
        }
      })
      .catch(() => {});
  }, []);

  const [logoUrl, setLogoUrl] = useState('');
  const [view, setView] = useState<'edit' | 'preview'>('edit');
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);
  useEscapeKey(true, onClose);
  const contentRef = useRef<HTMLDivElement>(null);
  const scalerRef = useRef<HTMLDivElement>(null);
  // Largeur d'une page A4 à 96 dpi : l'aperçu est réduit pour tenir dans l'écran.
  const A4_WIDTH_PX = 794;
  const A4_HEIGHT_PX = 1123;
  const [previewScale, setPreviewScale] = useState(1);
  useEffect(() => {
    const el = contentRef.current;
    if (!el || view !== 'preview') return;
    const fit = () => {
      const style = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setPreviewScale(Math.min(1, Math.max(0.2, room / A4_WIDTH_PX)));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [view]);

  const calculateTotals = () => {
    const net = data.items?.reduce((acc, item) => acc + (item.quantity * item.unit_price), 0) || 0;
    const vat = data.items?.reduce((acc, item) => acc + (item.quantity * item.unit_price * (item.vat_rate / 100)), 0) || 0;
    return { net, vat, gross: net + vat };
  };

  const { net, vat, gross } = calculateTotals();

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
      const { net, vat, gross } = calculateTotals();
      const payload = {
        ...data,
        amount: net,
        tax_amount: vat,
        total_amount: gross
      };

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

  const exportPDF = async () => {
    if (!previewRef.current) return;
    setIsGenerating(true);
    
    // Hide icons before generation to prevent html2canvas errors
    const icons = previewRef.current.querySelectorAll('svg');
    icons.forEach(icon => icon.style.display = 'none');
    // La capture se fait à l'échelle réelle de la page, pas à celle de l'écran.
    const scaler = scalerRef.current;
    const scaledTransform = scaler?.style.transform ?? '';
    if (scaler) scaler.style.transform = 'none';
    
    try {
      const { default: jsPDF } = await import('jspdf');
      const pdf = new jsPDF('p', 'mm', 'a4');
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();

      const page = previewRef.current.querySelector('.pdf-page') as HTMLElement;

      // html2canvas-pro (et non html2canvas) : Tailwind 4 écrit ses couleurs en
      // oklch(), que html2canvas 1.4 ne sait pas lire et fait échouer la capture.
      const { default: html2canvas } = await import('html2canvas-pro');
      const canvas = await html2canvas(page, { scale: 2, backgroundColor: '#ffffff', useCORS: true, windowWidth: page.scrollWidth });
      const imgData = canvas.toDataURL('image/jpeg', 0.95);
      const imgHeight = (canvas.height * pdfWidth) / canvas.width;
      let remaining = imgHeight;
      let offset = 0;
      pdf.addImage(imgData, 'JPEG', 0, offset, pdfWidth, imgHeight);
      remaining -= pdfHeight;
      while (remaining > 1) {
        offset -= pdfHeight;
        pdf.addPage();
        pdf.addImage(imgData, 'JPEG', 0, offset, pdfWidth, imgHeight);
        remaining -= pdfHeight;
      }

      // Note: Full Factur-X PDF/A-3 embedding is complex in browser.
      // We provide the XML as a separate download for now to ensure compliance with structured data requirement.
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

      // Also download the XML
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
      // Restore icons
      icons.forEach(icon => icon.style.display = '');
      if (scaler) scaler.style.transform = scaledTransform;
      setIsGenerating(false);
    }
  };

  const addItem = () => {
    const newItem: InvoiceItem = {
      id: crypto.randomUUID(),
      description: '',
      quantity: 1,
      unit_price: 0,
      vat_rate: data.vat_rate || 20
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
        <div ref={contentRef} className="flex-1 overflow-y-auto p-3 sm:p-6 bg-zinc-100 dark:bg-zinc-950 relative">
          <div className={view === 'preview' ? "flex flex-col items-center py-4 sm:py-8 min-h-full" : "fixed -left-[9999px] top-0"}>
            {/* Cadre de la taille réduite : la page A4 garde ses dimensions réelles à l'intérieur. */}
            <div style={view === 'preview' ? { width: A4_WIDTH_PX * previewScale, height: A4_HEIGHT_PX * previewScale } : undefined}>
            <div ref={scalerRef} style={view === 'preview' ? { width: A4_WIDTH_PX, transform: `scale(${previewScale})`, transformOrigin: 'top left' } : undefined}>
            <div ref={previewRef}>
              <div className="pdf-page bg-white text-black w-[210mm] h-[297mm] p-[20mm] shadow-xl font-sans text-[10pt] leading-relaxed flex flex-col" style={{ fontFamily: 'Inter, sans-serif' }}>
                {/* Header */}
                <div className="flex justify-between items-start mb-12">
                  <div>
                    {logoUrl && <img src={logoUrl} alt="Logo" style={{ height: '56px', maxWidth: '160px', objectFit: 'contain', marginBottom: '8px', display: 'block' }} crossOrigin="anonymous" />}
                    <h1 className="text-2xl font-bold tracking-tight">{data.seller_name || 'KHALDOUN SEKTAOUI'}</h1>
                    <p className="text-sm text-zinc-600">Architecture + Urbanisme</p>
                    <div className="mt-4 text-[8pt] text-zinc-500">
                      <p>{data.seller_address}</p>
                      <p>SIRET : {data.seller_siret}</p>
                      <p>TVA : {data.seller_vat_number}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <h2 className="text-xl font-bold uppercase mb-1">
                      {data.invoice_type === 'acompte' ? "Facture d'acompte" : 'Facture'}
                    </h2>
                    <p className="text-sm font-bold">N° {data.invoice_number}</p>
                    {data.affaire_invoice_number && (
                      <p className="text-xs text-zinc-500">Réf. affaire : {data.affaire_invoice_number}</p>
                    )}
                    <p className="text-sm text-zinc-500 mt-2">Date : {new Date(data.issue_date || '').toLocaleDateString('fr-FR')}</p>
                  </div>
                </div>

                {/* Addresses */}
                <div className="grid grid-cols-2 gap-12 mb-12">
                  <div>
                    <h3 className="text-[8pt] font-bold uppercase text-zinc-400 mb-2">Émetteur</h3>
                    <div className="text-[9pt]">
                      <p className="font-bold">{data.seller_name || 'KHALDOUN SEKTAOUI ARCHITECTE'}</p>
                      <p>{data.seller_address}</p>
                    </div>
                  </div>
                  <div>
                    <h3 className="text-[8pt] font-bold uppercase text-zinc-400 mb-2">Destinataire</h3>
                    <div className="text-[9pt]">
                      <p className="font-bold">{buyer.name}</p>
                      {data.billing_contact && data.billing_contact.name !== buyer.name && <p>À l'attention de : {data.billing_contact.name}</p>}
                      <p>{buyer.address || 'Adresse non renseignée'}</p>
                      {buyer.siret && <p>SIRET : {buyer.siret}</p>}
                      {buyer.vatNumber && <p>TVA : {buyer.vatNumber}</p>}
                    </div>
                  </div>
                </div>

                {/* Acompte reference block */}
                {data.invoice_type === 'acompte' && getEffectivePhases(data).length > 0 && (
                  <div className="mb-6 p-3 border border-amber-200 bg-amber-50 rounded-lg text-[9pt]">
                    <p className="font-bold text-amber-800 mb-1">Avancement par phase</p>
                    <div className="space-y-0.5 text-zinc-700">
                      {getEffectivePhases(data).map((phase, idx) => (
                        <div key={phase.phase_id || idx} className="grid grid-cols-[1fr_auto_auto] gap-x-4">
                          <span className="font-medium">{phase.phase_name}</span>
                          <span>{phase.avancement_pct}% d'avancement</span>
                          <span className="font-medium">{formatCurrency(phase.montant_phase, data.currency)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Items Table */}
                <div className="flex-1">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b-2 border-black text-[8pt] font-bold uppercase">
                        <th className="py-2">Description</th>
                        <th className="py-2 text-center w-20">Qté</th>
                        <th className="py-2 text-right w-32">Prix Unitaire</th>
                        <th className="py-2 text-right w-32">Total HT</th>
                      </tr>
                    </thead>
                    <tbody className="text-[9pt]">
                      {data.items?.map((item, idx) => (
                        <tr key={idx} className="border-b border-zinc-100">
                          <td className="py-3">{item.description}</td>
                          <td className="py-3 text-center">{item.quantity}</td>
                          <td className="py-3 text-right">{formatCurrency(item.unit_price, data.currency)}</td>
                          <td className="py-3 text-right font-bold">{formatCurrency(item.quantity * item.unit_price, data.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Totals */}
                <div className="ml-auto w-[250px] mt-8 space-y-2 text-[10pt]">
                  <div className="flex justify-between">
                    <span>Total HT</span>
                    <span>{formatCurrency(net, data.currency)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-500">
                    <span>TVA ({data.vat_rate}%)</span>
                    <span>{formatCurrency(vat, data.currency)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-lg border-t-2 border-black pt-2">
                    <span>Total TTC</span>
                    <span>{formatCurrency(gross, data.currency)}</span>
                  </div>
                </div>

                {/* Payment Info */}
                <div className="mt-12 p-4 bg-zinc-50 rounded-lg text-[8pt]">
                  <h4 className="font-bold uppercase mb-2">Informations de paiement</h4>
                  <div className="grid grid-cols-[80px_1fr] gap-y-1">
                    <span className="text-zinc-500">IBAN :</span>
                    <span className="font-mono">{data.seller_iban}</span>
                    <span className="text-zinc-500">BIC :</span>
                    <span className="font-mono">{data.seller_bic}</span>
                    <span className="text-zinc-500">Échéance :</span>
                    <span className="font-bold">{data.due_date ? new Date(data.due_date).toLocaleDateString('fr-FR') : '---'}</span>
                  </div>
                </div>

                {/* Legal Footer */}
                <div className="mt-auto pt-8 border-t border-zinc-200 text-[7pt] text-center text-zinc-400">
                  <p>Facture conforme à la norme NF EN 16931 (Factur-X Ready)</p>
                  <p>{[data.seller_name, data.seller_address, data.seller_siret ? `SIRET ${data.seller_siret}` : '', data.seller_vat_number ? `TVA ${data.seller_vat_number}` : ''].filter(Boolean).join('  ·  ')}</p>
                  {/* Pagination du cabinet : P1|2, en bas à droite */}
                  <p className="text-right font-bold text-zinc-700">P1|1</p>
                </div>
              </div>
            </div>
            </div>
            </div>
          </div>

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
                          onChange={e => setData({...data, vat_rate: parseFloat(e.target.value)})}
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
                                onChange={e => updateItem(item.id, 'quantity', parseFloat(e.target.value))}
                                className="w-full px-3 py-2 bg-white dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 rounded-lg text-sm"
                              />
                              <input 
                                type="number" 
                                placeholder="Prix Unit. HT"
                                value={item.unit_price || 0}
                                onChange={e => updateItem(item.id, 'unit_price', parseFloat(e.target.value))}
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
                      <div className="flex justify-between text-sm opacity-80">
                        <span>TVA ({data.vat_rate}%)</span>
                        <span>{formatCurrency(vat, data.currency)}</span>
                      </div>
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
