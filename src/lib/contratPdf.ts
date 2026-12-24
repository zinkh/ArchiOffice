// Contrat de maîtrise d'œuvre en PDF, à la charte du cabinet, suivi de ses annexes :
// convention de cotraitance et conventions de sous-traitance (conventionsMoe.ts).
import type { ContratMOE } from '../types';
import { conventionsDuContrat } from './conventionsMoe';
import { dessinerConvention } from './conventionsPdf';
import { drawAgencyHeader, drawAgencyFooters, loadCotraitantIdentities, loadLogoDataUrl, loadGroupementHeader, fetchAgencySettings } from './pdfLetterhead';

export const TYPE_CONTRAT_LABELS: Record<string, string> = {
  construction_neuve: 'Construction neuve',
  rehabilitation: 'Réhabilitation / Rénovation',
  concours: "Concours d'architecture",
  amo: 'Mission AMO',
  diagnostic: 'Diagnostic / Audit',
  urbanisme: 'Urbanisme / PLU',
};

export const TYPE_MOA_LABELS: Record<string, string> = {
  prive: 'Maître d\'ouvrage privé',
  public: 'Maître d\'ouvrage public',
  copropriete: 'Copropriété',
};

export function fmtMontant(n?: number | null) {
  if (n == null) return 'À compléter';
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n).replace(/\u202f/g, '\u00a0');
}

const fmtPart = (n: number): string => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n);

export async function generateContratPdf(contrat: ContratMOE) {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const W = 210;
  const margin = 20;
  const GRIS_TEXTE: [number, number, number] = [17, 24, 39];
  const GRIS_DOUX: [number, number, number] = [107, 114, 128];
  const GRIS_FOND: [number, number, number] = [243, 244, 246];

  // En-tête et pied du cabinet, comme les autres documents.
  const settings = await fetchAgencySettings();
  const logo = await loadLogoDataUrl(settings.logoUrl);
  // Le mandataire (cotraitant) tient l'en-tête principal ; le cabinet et les
  // autres cotraitants passent dans le bandeau « En groupement avec ».
  const { mandataire, partnerLogos } = await loadGroupementHeader(contrat.cotraitants);
  const letterhead = {
    title: "Contrat de maîtrise d'œuvre",
    subtitle: TYPE_CONTRAT_LABELS[contrat.type_contrat] ?? contrat.type_contrat,
    reference: contrat.numero ? `Réf. : ${contrat.numero}` : undefined,
    margin, logo, partnerLogos, mandataire,
  };
  const headerEnd = drawAgencyHeader(doc, settings, letterhead);
  doc.setTextColor(...GRIS_DOUX);
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.text(TYPE_MOA_LABELS[contrat.type_moa] ?? contrat.type_moa, margin, headerEnd + 1);

  let y = headerEnd + 9;

  // Numérotation continue : une section absente (calendrier, assurance) ne laisse pas de trou.
  let numeroSection = 0;
  const sectionTitle = (title: string) => {
    doc.setFillColor(...GRIS_FOND);
    doc.rect(margin, y, W - 2 * margin, 7, 'F');
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...GRIS_TEXTE);
    numeroSection += 1;
    doc.text(`${numeroSection}. ${title}`, margin + 3, y + 5);
    y += 11;
  };

  const field = (label: string, value: string, x: number, colW: number) => {
    doc.setFontSize(8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...GRIS_DOUX);
    doc.text(label.toUpperCase(), x, y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...GRIS_TEXTE);
    doc.text(value || 'À compléter', x, y + 5);
    return y + 10;
  };

  // Parties
  sectionTitle('PARTIES AU CONTRAT');
  const colW = (W - 2 * margin - 5) / 2;
  field('Maître d\'Ouvrage', contrat.client_name || 'À compléter', margin, colW);
  const savedY = y;
  field('Cabinet d\'Architecture (MOE)', settings.agencyName || 'À compléter', margin + colW + 5, colW);
  y = savedY + 10;

  // Objet
  sectionTitle('OBJET DE LA MISSION');
  y = field('Intitulé du projet', contrat.intitule_projet || 'À compléter', margin, W - 2 * margin) + 1;
  y = field('Adresse des travaux', contrat.adresse_travaux || 'À compléter', margin, W - 2 * margin) + 1;
  const savedY2 = y;
  field('Surface de plancher', contrat.surface_plancher ? `${contrat.surface_plancher} m²` : 'À compléter', margin, colW);
  field('Budget prévisionnel TTC', fmtMontant(contrat.budget_previsionnel), margin + colW + 5, colW);
  y = savedY2 + 10;

  // Missions
  sectionTitle('MISSIONS CONFIÉES');
  const missionsIncluses = (contrat.missions_list || []).filter(m => m.incluse);
  if (missionsIncluses.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Mission', 'Part honoraires (%)']],
      body: missionsIncluses.map(m => [m.name, m.pct != null && m.pct > 0 ? `${fmtPart(m.pct)} %` : 'À compléter']),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [60, 60, 60], textColor: 255 },
      alternateRowStyles: { fillColor: GRIS_FOND },
    });
    y = (doc as any).lastAutoTable.finalY + 8;
  }

  // Honoraires
  sectionTitle('HONORAIRES');
  if (contrat.mode_honoraires === 'forfait') {
    field('Mode', 'Forfait', margin, colW);
    const savedY3 = y;
    field('Montant HT', fmtMontant(contrat.montant_honoraires), margin + colW + 5, colW);
    y = savedY3 + 10;
  } else {
    field('Mode', 'Pourcentage du coût travaux', margin, colW);
    const savedY3 = y;
    field('Taux', contrat.taux_honoraires ? `${fmtPart(contrat.taux_honoraires)} %` : 'À compléter', margin + colW + 5, colW);
    y = savedY3 + 10;
  }
  y = field('Indice de révision', contrat.indice_revision || 'BT01', margin, colW) + 1;

  // Calendrier
  if (contrat.date_debut || contrat.date_fin) {
    sectionTitle('CALENDRIER');
    const savedY4 = y;
    field('Date de début', contrat.date_debut ? new Date(contrat.date_debut).toLocaleDateString('fr-FR') : 'À compléter', margin, colW);
    field('Date de fin prévisionnelle', contrat.date_fin ? new Date(contrat.date_fin).toLocaleDateString('fr-FR') : 'À compléter', margin + colW + 5, colW);
    y = savedY4 + 10;
  }

  // Clauses
  if (y > 240) { doc.addPage(); y = 24; }
  sectionTitle('CLAUSES PARTICULIÈRES');
  const clauses: string[][] = [];
  if (contrat.clause_mediation) clauses.push(['Médiation', 'En cas de litige, les parties s\'engagent à recourir à la médiation avant toute procédure judiciaire.']);
  if (contrat.clause_propriete_intellectuelle) clauses.push(['Propriété intellectuelle', 'Les plans, documents et créations produits par le MOE demeurent sa propriété intellectuelle. Leur utilisation est soumise au respect du droit d\'auteur.']);
  if (contrat.clause_resiliation) clauses.push(['Résiliation', contrat.clause_resiliation]);
  if (clauses.length > 0) {
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      head: [['Clause', 'Contenu']],
      body: clauses,
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [60, 60, 60], textColor: 255 },
      columnStyles: { 0: { cellWidth: 35, fontStyle: 'bold' } },
    });
    y = (doc as any).lastAutoTable.finalY + 8;
  }

  // Assurance
  if (contrat.assureur || contrat.numero_police) {
    sectionTitle('ASSURANCE PROFESSIONNELLE');
    field('Assureur', contrat.assureur || 'À compléter', margin, colW);
    const savedY5 = y;
    field('N° de police', contrat.numero_police || 'À compléter', margin + colW + 5, colW);
    y = savedY5 + 10;
  }

  // Équipe : les conventions suivent le contrat, chacune sur sa propre page.
  const membres = [...(contrat.cotraitants || []), ...(contrat.sous_traitants || [])];
  const identites = await loadCotraitantIdentities(membres);
  const conventions = conventionsDuContrat(contrat, { settings, identites: new Map(identites.map(i => [i.contactId, i])) });
  if (conventions.length > 0) {
    if (y > 240) { doc.addPage(); y = 24; }
    sectionTitle('ANNEXES');
    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    conventions.forEach((convention, i) => {
      if (y > 275) { doc.addPage(); y = 24; }
      const membre = convention.type === 'sous_traitance' ? ` avec ${convention.parties[1].nom}` : '';
      doc.text(`Annexe ${i + 1} : ${convention.titre}${membre}`, margin + 3, y);
      y += 5;
    });
  }

  // Signatures
  if (y > 240) { doc.addPage(); y = 24; }
  y += 10;
  doc.setFillColor(...GRIS_FOND);
  doc.rect(margin, y, W - 2 * margin, 35, 'F');
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...GRIS_TEXTE);
  doc.text('Fait en deux exemplaires originaux', W / 2, y + 6, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text('Le Maître d\'Ouvrage', margin + colW / 2, y + 15, { align: 'center' });
  doc.text('Le Maître d\'Œuvre', margin + colW + 5 + colW / 2, y + 15, { align: 'center' });
  doc.text('Signature et cachet :', margin + 5, y + 25);
  doc.text('Signature et cachet :', margin + colW + 10, y + 25);

  conventions.forEach((convention, i) => dessinerConvention(doc, convention, i + 1, autoTable as never));

  drawAgencyFooters(doc, settings, letterhead);

  doc.save(`Contrat_MOE_${contrat.numero || contrat.intitule_projet || 'nouveau'}.pdf`);
}

