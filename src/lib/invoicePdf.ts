// ── Facture en PDF vectoriel, selon le modèle du cabinet ────────────────────
// Remplace la capture d'écran de l'aperçu HTML (html2canvas) : le texte est
// sélectionnable, le fichier est léger, et la mise en page suit le modèle de
// facture choisi (Paramètres > Modèles, voir documentModels.ts).
//
// Ce qui ne dépend pas du modèle : l'en-tête du cabinet (logo sur la première
// page seulement), le pied de page et la pagination « P1|2 » (pdfLetterhead.ts),
// les colonnes exigées (désignation, quantité, prix unitaire HT, total HT),
// l'échéance, les totaux et les conditions de paiement (pénalités de retard).
//
// Le même générateur sert à l'export et aux aperçus (générateur de facture,
// éditeur de modèle) : ce que l'on voit est ce qui part.
import type { AgencySettings } from './proposalExport';
import type { InvoicePhase } from '../types';
import { drawAgencyFooters, drawAgencyHeader, tableauGris, type LogoImage } from './pdfLetterhead';
import { accentOu, policePdf, themeDe, type DocumentTheme } from './documentTheme';
import { colonnesImprimees, themeAvecModele, type ColonneFactureId, type ConfigFacture } from './documentModels';
import { montantEnLettres } from './numberToFrenchWords';
import { construireFactureEpuree } from './invoicePdfEpure';

export interface LigneFacturePdf {
  description: string;
  quantity: number;
  unit_price: number;
  vat_rate: number;
}

export interface PartieFacturePdf {
  name: string;
  address?: string;
  siret?: string;
  vatNumber?: string;
}

export interface FacturePdfDonnees {
  invoice_number: string;
  invoice_type?: 'standard' | 'acompte' | 'avoir';
  issue_date?: string;
  due_date?: string;
  affaire_invoice_number?: string;
  currency?: string;
  items: LigneFacturePdf[];
  phases?: InvoicePhase[];
  /** Nom de l'affaire, rappelé sous le titre. */
  projectName?: string;
  /** Adresse de l'affaire (disposition épurée : sous la désignation de la première ligne). */
  projectAddress?: string;
  seller: PartieFacturePdf & { iban?: string; bic?: string; phone?: string; email?: string };
  buyer: PartieFacturePdf & { attention?: string };
}

const GRIS_TEXTE: [number, number, number] = [17, 24, 39];
const GRIS_DOUX: [number, number, number] = [107, 114, 128];
const GRIS_FILET: [number, number, number] = [209, 213, 219];
const MARGE = 14;

/**
 * Montant en euros (ou dans la devise de la facture) avec des espaces INSÉCABLES U+00A0 :
 * l'espace fine U+202F d'Intl n'existe pas dans les polices standard de jsPDF, et un
 * montant ne doit jamais se couper sur deux lignes.
 */
export function montantFacture(n: number, devise = 'EUR'): string {
  let texte: string;
  try {
    texte = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: devise }).format(Number.isFinite(n) ? n : 0);
  } catch {
    texte = `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0)} ${devise}`;
  }
  return texte.replace(/[\u202f\u00a0 ]/g, '\u00a0');
}

const dateFr = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR');
};

const quantite = (q: number): string =>
  new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 3 }).format(q || 0).replace(/[\u202f\u00a0]/g, '\u00a0');

export interface TotauxFacture {
  net: number;
  /** TVA par taux, dans l'ordre croissant des taux. */
  tva: { taux: number; base: number; montant: number }[];
  vat: number;
  gross: number;
}

/** Totaux de la facture : HT, TVA ventilée par taux, TTC. */
export function totauxFacture(items: readonly LigneFacturePdf[]): TotauxFacture {
  const parTaux = new Map<number, { base: number; montant: number }>();
  let net = 0;
  for (const it of items) {
    const ht = (Number(it.quantity) || 0) * (Number(it.unit_price) || 0);
    net += ht;
    const taux = Number(it.vat_rate) || 0;
    const courant = parTaux.get(taux) ?? { base: 0, montant: 0 };
    parTaux.set(taux, { base: courant.base + ht, montant: courant.montant + ht * (taux / 100) });
  }
  const tva = [...parTaux.entries()].sort((a, b) => a[0] - b[0]).map(([taux, v]) => ({ taux, ...v }));
  const vat = tva.reduce((s, t) => s + t.montant, 0);
  return { net, tva, vat, gross: net + vat };
}

/** Titre de la facture selon son type. */
export function titreFacture(config: Pick<ConfigFacture, 'titre' | 'titreAcompte'>, type?: string): string {
  if (type === 'avoir') return 'Avoir';
  return type === 'acompte' ? config.titreAcompte : config.titre;
}

/** Valeur d'une cellule du tableau des lignes. */
function cellule(id: ColonneFactureId, it: LigneFacturePdf, index: number, devise: string): string {
  switch (id) {
    case 'numero': return String(index + 1);
    case 'designation': return it.description || '';
    case 'quantite': return quantite(it.quantity);
    case 'prix_unitaire': return montantFacture(it.unit_price, devise);
    case 'tva': return `${quantite(it.vat_rate)}\u00a0%`;
    case 'total_ht': return montantFacture((Number(it.quantity) || 0) * (Number(it.unit_price) || 0), devise);
  }
}

const ALIGNEMENT: Record<ColonneFactureId, 'left' | 'center' | 'right'> = {
  numero: 'center', designation: 'left', quantite: 'center', prix_unitaire: 'right', tva: 'center', total_ht: 'right',
};

export interface OptionsFacturePdf {
  /** Logo du cabinet déjà chargé (loadLogoDataUrl) ; absent = pas de logo. */
  logo?: LogoImage | null;
}

/**
 * Construit la facture et rend le document jsPDF (à enregistrer, à télécharger ou à
 * afficher en aperçu). Ne télécharge rien.
 */
export async function construireFacturePdf(
  donnees: FacturePdfDonnees, settings: AgencySettings, config: ConfigFacture, options: OptionsFacturePdf = {},
): Promise<any> {
  if (config.disposition === 'epure') return construireFactureEpuree(donnees, settings, config, options);
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const theme: DocumentTheme = themeAvecModele(themeDe(settings), config);
  const reglages: AgencySettings = { ...settings, documentTheme: theme };
  const police = policePdf(theme);
  const compact = config.densite === 'compacte';
  const t = (normal: number) => (compact ? normal - 1 : normal);
  const interligne = compact ? 3.6 : 4.3;
  const devise = donnees.currency || 'EUR';
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const largeur = pageW - MARGE * 2;
  const basUtile = pageH - 18;

  const titre = titreFacture(config, donnees.invoice_type);
  const entete = {
    title: `${titre} N° ${donnees.invoice_number || ''}`.trim(),
    subtitle: donnees.projectName || undefined,
    date: dateFr(donnees.issue_date) || undefined,
    margin: MARGE,
    logo: options.logo ?? null,
    // Une facture est émise par le cabinet seul : ni bandeau de groupement, ni mandataire.
    partnerLogos: [],
    mandataire: null,
    piedDePage: config.piedDePageTexte || undefined,
  };
  let y = drawAgencyHeader(pdf, reglages, entete) + (compact ? 1 : 3);

  const police_ = (style: 'normal' | 'bold' | 'italic', taille: number, couleur = GRIS_TEXTE) => {
    pdf.setFont(police, style);
    pdf.setFontSize(taille);
    pdf.setTextColor(...couleur);
  };
  const place = (h: number) => {
    if (y + h > basUtile) { pdf.addPage(); y = drawAgencyHeader(pdf, reglages, entete) + 2; }
  };

  // ── Émetteur et destinataire ────────────────────────────────────────────
  const demi = (largeur - 10) / 2;
  const blocPartie = (libelle: string, lignes: string[], x: number): number => {
    police_('bold', t(7), GRIS_DOUX);
    pdf.text(libelle.toUpperCase(), x, y);
    let yy = y + interligne;
    lignes.filter(Boolean).forEach((l, i) => {
      police_(i === 0 ? 'bold' : 'normal', t(9));
      const morceaux = pdf.splitTextToSize(l, demi) as string[];
      pdf.text(morceaux, x, yy);
      yy += interligne * morceaux.length;
    });
    return yy;
  };
  const lignesVendeur = [
    donnees.seller.name, donnees.seller.address || '',
    donnees.seller.siret ? `SIRET : ${donnees.seller.siret}` : '',
    donnees.seller.vatNumber ? `TVA intracommunautaire : ${donnees.seller.vatNumber}` : '',
  ];
  const lignesClient = [
    donnees.buyer.name || 'Client',
    donnees.buyer.attention ? `À l'attention de : ${donnees.buyer.attention}` : '',
    donnees.buyer.address || 'Adresse non renseignée',
    donnees.buyer.siret ? `SIRET : ${donnees.buyer.siret}` : '',
    donnees.buyer.vatNumber ? `TVA intracommunautaire : ${donnees.buyer.vatNumber}` : '',
  ];
  const xGauche = MARGE;
  const xDroite = MARGE + demi + 10;
  const xClient = config.destinataire === 'gauche' ? xGauche : xDroite;
  let basParties = blocPartie('Destinataire', lignesClient, xClient);
  if (config.blocs.emetteur) {
    basParties = Math.max(basParties, blocPartie('Émetteur', lignesVendeur, xClient === xGauche ? xDroite : xGauche));
  }
  y = basParties + (compact ? 2 : 5);

  // ── Dates et références ─────────────────────────────────────────────────
  const infos: [string, string][] = [
    ['N° de facture', donnees.invoice_number || ''],
    ["Date d'émission", dateFr(donnees.issue_date)],
    ["Date d'échéance", dateFr(donnees.due_date) || 'À réception'],
  ];
  if (config.blocs.referenceAffaire && donnees.affaire_invoice_number) infos.push(['Réf. affaire', donnees.affaire_invoice_number]);
  const largeurInfo = largeur / infos.length;
  pdf.setDrawColor(...accentOu(theme, GRIS_FILET));
  pdf.setLineWidth(0.25);
  pdf.line(MARGE, y - interligne + 0.5, MARGE + largeur, y - interligne + 0.5);
  infos.forEach(([libelle, valeur], i) => {
    const x = MARGE + i * largeurInfo;
    police_('normal', t(7), GRIS_DOUX);
    pdf.text(libelle, x, y);
    police_('bold', t(9));
    pdf.text(valeur, x, y + interligne);
  });
  y += interligne + 2;
  pdf.line(MARGE, y, MARGE + largeur, y);
  y += compact ? 4 : 6;

  const styleTableau = tableauGris(MARGE, theme);
  // Style « filets » : pas de lignes alternées (autoTable les ajoute sinon d'office).
  if (theme.styleTableau === 'filets') styleTableau.alternateRowStyles = { fillColor: [255, 255, 255] };
  const marges = { ...styleTableau.margin, top: 20 };

  // ── Avancement par phase (facture d'acompte) ────────────────────────────
  const phases = donnees.phases || [];
  if (config.blocs.avancementPhases && donnees.invoice_type === 'acompte' && phases.length > 0) {
    place(14);
    police_('bold', t(9));
    pdf.text('Avancement par phase', MARGE, y);
    y += 2;
    autoTable(pdf, {
      ...styleTableau,
      margin: marges,
      startY: y,
      head: [['Phase', 'Avancement', 'Montant HT']],
      body: phases.map(p => [p.phase_name, `${quantite(p.avancement_pct)}\u00a0%`, montantFacture(p.montant_phase, devise)]),
      styles: { ...styleTableau.styles, fontSize: t(8), cellPadding: compact ? 1.2 : 1.8 },
      columnStyles: { 1: { halign: 'center', cellWidth: 30 }, 2: { halign: 'right', cellWidth: 'wrap' } },
      didParseCell: (cell: any) => {
        if (cell.section === 'head') cell.cell.styles.halign = (['left', 'center', 'right'] as const)[cell.column.index] ?? 'left';
      },
    });
    y = (pdf as any).lastAutoTable.finalY + (compact ? 4 : 6);
  }

  // ── Lignes de la facture ────────────────────────────────────────────────
  const colonnes = colonnesImprimees(config);
  const columnStyles: Record<number, Record<string, unknown>> = {};
  colonnes.forEach((c, i) => {
    columnStyles[i] = { halign: ALIGNEMENT[c.id], ...(c.id === 'designation' ? {} : { cellWidth: c.id === 'numero' ? 10 : 'wrap' }) };
  });
  autoTable(pdf, {
    ...styleTableau,
    margin: marges,
    startY: y,
    head: [colonnes.map(c => c.libelle)],
    body: donnees.items.map((it, i) => colonnes.map(c => cellule(c.id, it, i, devise))),
    styles: { ...styleTableau.styles, fontSize: t(8.5), cellPadding: compact ? 1.4 : 2.2 },
    headStyles: { ...styleTableau.headStyles, halign: 'left' },
    columnStyles,
    didParseCell: (cell: any) => {
      if (cell.section === 'head') cell.cell.styles.halign = ALIGNEMENT[colonnes[cell.column.index]?.id ?? 'designation'];
    },
  });
  y = (pdf as any).lastAutoTable.finalY + (compact ? 3 : 5);

  // ── Totaux ──────────────────────────────────────────────────────────────
  const totaux = totauxFacture(donnees.items);
  const lignesTotaux: string[][] = [['Total HT', montantFacture(totaux.net, devise)]];
  if (totaux.tva.length === 0) lignesTotaux.push(['TVA', montantFacture(0, devise)]);
  totaux.tva.forEach(tv => lignesTotaux.push([`TVA ${quantite(tv.taux)}\u00a0%`, montantFacture(tv.montant, devise)]));
  lignesTotaux.push(['Total TTC', montantFacture(totaux.gross, devise)]);
  place(lignesTotaux.length * 7 + 4);
  autoTable(pdf, {
    margin: { left: MARGE + largeur - 80, right: MARGE, top: 20, bottom: 18 },
    startY: y,
    tableWidth: 80,
    body: lignesTotaux,
    theme: 'plain',
    styles: { font: police, fontSize: t(9), textColor: GRIS_TEXTE, cellPadding: compact ? 1 : 1.5 },
    columnStyles: { 1: { halign: 'right', cellWidth: 'wrap' } },
    didParseCell: (cell: any) => {
      if (cell.row.index === lignesTotaux.length - 1) {
        cell.cell.styles.fontStyle = 'bold';
        cell.cell.styles.fontSize = t(10.5);
        cell.cell.styles.lineWidth = { top: 0.4 };
        cell.cell.styles.lineColor = accentOu(theme, GRIS_TEXTE);
      }
    },
  });
  y = (pdf as any).lastAutoTable.finalY + (compact ? 3 : 5);

  // ── Blocs de fin ────────────────────────────────────────────────────────
  const paragraphe = (texte: string, taille: number, couleur = GRIS_TEXTE, style: 'normal' | 'bold' | 'italic' = 'normal') => {
    police_(style, taille, couleur);
    const lignes = pdf.splitTextToSize(texte, largeur) as string[];
    const h = lignes.length * (taille * 0.42);
    place(h + 2);
    pdf.text(lignes, MARGE, y);
    y += h + (compact ? 1.5 : 2.5);
  };

  if (config.blocs.totalEnLettres) {
    const lettres = montantEnLettres(totaux.gross, devise === 'EUR' ? 'euro' : devise);
    if (lettres) paragraphe(`Arrêtée la présente facture à la somme de ${lettres} TTC.`, t(8.5), GRIS_TEXTE, 'italic');
  }
  if (config.blocs.coordonneesBancaires && (donnees.seller.iban || donnees.seller.bic)) {
    const banque = [donnees.seller.iban ? `IBAN : ${donnees.seller.iban}` : '', donnees.seller.bic ? `BIC : ${donnees.seller.bic}` : ''].filter(Boolean).join('    ');
    paragraphe('Règlement par virement bancaire', t(8.5), GRIS_TEXTE, 'bold');
    paragraphe(banque, t(8.5));
  }
  if (config.notes) paragraphe(config.notes, t(8.5));
  paragraphe(config.conditions, t(7), GRIS_DOUX);
  paragraphe('Facture conforme à la norme NF EN 16931 (Factur-X).', t(6.5), GRIS_DOUX);

  drawAgencyFooters(pdf, reglages, entete);
  return pdf;
}

/** Facture fictive pour l'aperçu d'un modèle : coordonnées réelles du cabinet, client et lignes d'exemple. */
export function factureExemple(settings: AgencySettings, type: 'standard' | 'acompte' = 'standard'): FacturePdfDonnees {
  const aujourdhui = new Date();
  const echeance = new Date(aujourdhui.getTime() + 30 * 24 * 60 * 60 * 1000);
  const texte = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    invoice_number: `FAC-${aujourdhui.getFullYear()}-001`,
    invoice_type: type,
    issue_date: aujourdhui.toISOString().slice(0, 10),
    due_date: echeance.toISOString().slice(0, 10),
    affaire_invoice_number: '26014-ACO-02',
    currency: texte(settings.currency) || 'EUR',
    projectName: 'Réhabilitation d’une école (exemple)',
    projectAddress: '2 rue de l’École, 54000 Nancy',
    items: [
      { description: 'Esquisse (ESQ), 100 % d’avancement', quantity: 1, unit_price: 4200, vat_rate: 20 },
      { description: 'Avant-projet sommaire (APS), 50 % d’avancement', quantity: 1, unit_price: 3150, vat_rate: 20 },
      { description: 'Tirages et reprographie', quantity: 3, unit_price: 45, vat_rate: 20 },
    ],
    phases: [
      { phase_id: 'esq', phase_name: 'Esquisse (ESQ)', avancement_pct: 100, montant_phase: 4200 },
      { phase_id: 'aps', phase_name: 'Avant-projet sommaire (APS)', avancement_pct: 50, montant_phase: 3150 },
    ],
    seller: {
      name: texte(settings.agencyName) || 'Nom du cabinet',
      address: texte(settings.address),
      phone: texte(settings.phone),
      email: texte(settings.email),
      siret: texte(settings.siret),
      vatNumber: texte(settings.vatNumber),
      iban: texte(settings.seller_iban) || 'FR76 0000 0000 0000 0000 0000 000',
      bic: texte(settings.seller_bic),
    },
    buyer: { name: 'Commune exemple', address: '1 place de la Mairie, 54000 Nancy', siret: '21540000000000', attention: 'Service des finances' },
  };
}
