// Exports for the HR pages (Suivi du temps / Congés): weekly personal timesheet
// and congés fiches as PDF, the admin employee×project matrix and the monthly
// accountant summary as Excel. Tous portent la charte du cabinet (en-tête,
// pied, pagination P1|2) : pdfLetterhead.ts et xlsxLetterhead.ts. jsPDF et
// ExcelJS ne sont chargés que lorsqu'un export tourne.
import type { AgencySettings as BaseAgencySettings } from './proposalExport';
import { drawAgencyHeader, drawAgencyFooters, loadLogoDataUrl, tableauGris } from './pdfLetterhead';
import {
  ajouterFeuille, chargerLogo, enregistrerClasseur, nouveauClasseur, FORMAT_EURO, FORMAT_NOMBRE,
} from './xlsxLetterhead';
import type { Stagiaire } from './stagiairesApi';
import type { TimeEntry, TimeAdminMatrix, TimeMonthlySummaryEntry, LeaveBalanceAllEntry } from '../types';

export type AgencySettings = BaseAgencySettings;

function sanitizeFilename(name: string) {
  return name.replace(/[^a-zA-Z0-9_\-]/g, '_');
}

function formatHours(h: number): string {
  const hours = Math.floor(h);
  const minutes = Math.round((h - hours) * 60);
  return `${hours}h${minutes.toString().padStart(2, '0')}`;
}

// ── Weekly personal timesheet (PDF) ──────────────────────────────────────────

export async function exportWeeklyTimesheetPdf(params: {
  userName: string;
  weekStartStr: string;
  weekEndStr: string;
  entries: TimeEntry[];
  projectName: (id: string | null | undefined) => string;
  totalHours: number;
  agencySettings: AgencySettings;
}): Promise<void> {
  const { userName, weekStartStr, weekEndStr, entries, projectName, totalHours, agencySettings } = params;
  const [{ default: jsPDF }, { default: autoTable }, logo] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    loadLogoDataUrl(agencySettings.logoUrl),
  ]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const letterhead = { title: 'Fiche hebdomadaire de temps travaillé', subtitle: `${userName} — semaine du ${weekStartStr} au ${weekEndStr}`, margin: 14, logo };
  const startY = drawAgencyHeader(doc, agencySettings, letterhead);

  const sorted = [...entries].sort((a, b) => a.start_time.localeCompare(b.start_time));
  const rows = sorted.map(e => [
    e.entry_date,
    projectName(e.project_id),
    new Date(e.start_time).toTimeString().slice(0, 5),
    e.end_time ? new Date(e.end_time).toTimeString().slice(0, 5) : '—',
    e.end_time ? formatHours((new Date(e.end_time).getTime() - new Date(e.start_time).getTime()) / 3_600_000) : '—',
  ]);

  autoTable(doc, {
    ...tableauGris(),
    startY,
    head: [['Date', 'Affaire', 'Début', 'Fin', 'Heures']],
    body: rows,
    styles: { fontSize: 9, textColor: [17, 24, 39], cellPadding: 2.5 },
    foot: [['', '', '', 'Total', formatHours(totalHours)]],
  });

  drawAgencyFooters(doc, agencySettings, letterhead);
  doc.save(`Fiche_hebdo_${sanitizeFilename(userName)}_${weekStartStr}.pdf`);
}

// ── Admin: hours per employee × per project (Excel) ──────────────────────────

export async function exportAdminMatrixExcel(
  matrix: TimeAdminMatrix, periodLabel: string, agencySettings: AgencySettings = {},
): Promise<void> {
  const [wb, logo] = await Promise.all([nouveauClasseur(), chargerLogo(agencySettings)]);

  const byUserProject: Record<string, number> = {};
  for (const c of matrix.cells) byUserProject[`${c.user_id}::${c.project_id || '__none__'}`] = c.hours;

  const f = ajouterFeuille(wb, {
    nom: 'Heures par affaire', settings: agencySettings, logo,
    title: 'Heures par salarié et par affaire',
    subtitle: periodLabel,
    colonnes: [
      { header: 'Salarié', width: 26 },
      ...matrix.projects.map(p => ({ header: p.name, width: 14, align: 'right' as const, numFmt: FORMAT_NOMBRE })),
      { header: 'Sans affaire', width: 14, align: 'right', numFmt: FORMAT_NOMBRE },
      { header: 'Total', width: 12, align: 'right', numFmt: FORMAT_NOMBRE },
    ],
  });
  for (const emp of matrix.employees) {
    const projectCells = matrix.projects.map(p => byUserProject[`${emp.id}::${p.id}`] || 0);
    const noneCell = byUserProject[`${emp.id}::__none__`] || 0;
    const total = projectCells.reduce((s, v) => s + v, 0) + noneCell;
    f.ligne([emp.name, ...projectCells.map(h => Number(h.toFixed(2))), Number(noneCell.toFixed(2)), Number(total.toFixed(2))]);
  }

  await enregistrerClasseur(wb, `Heures_par_affaire_${sanitizeFilename(periodLabel)}.xlsx`);
}

// ── Admin: monthly total per employee, for the accountant (Excel) ────────────

export async function exportMonthlySummaryExcel(
  monthLabel: string, rows: TimeMonthlySummaryEntry[], agencySettings: AgencySettings = {},
): Promise<void> {
  const [wb, logo] = await Promise.all([nouveauClasseur(), chargerLogo(agencySettings)]);

  const f = ajouterFeuille(wb, {
    nom: 'Heures mensuelles', settings: agencySettings, logo,
    title: 'Heures travaillées',
    subtitle: monthLabel,
    paysage: false,
    colonnes: [
      { header: 'Salarié', width: 30 },
      { header: 'Heures travaillées', width: 20, align: 'right', numFmt: FORMAT_NOMBRE },
    ],
  });
  for (const r of rows) f.ligne([r.name, Number(r.total_hours.toFixed(2))]);
  f.total(['TOTAL', Number(rows.reduce((s, r) => s + r.total_hours, 0).toFixed(2))]);

  await enregistrerClasseur(wb, `Heures_mensuelles_${sanitizeFilename(monthLabel)}.xlsx`);
}

// ── Congés: global table, all employees (PDF) ────────────────────────────────

export async function exportLeaveBalancesTablePdf(yearLabel: string, rows: LeaveBalanceAllEntry[], agencySettings: AgencySettings): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }, logo] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    loadLogoDataUrl(agencySettings.logoUrl),
  ]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const letterhead = { title: 'Soldes de congés', subtitle: `Situation au ${new Date().toLocaleDateString('fr-FR')} — année ${yearLabel}`, margin: 14, logo };
  const startY = drawAgencyHeader(doc, agencySettings, letterhead);

  const findBalance = (r: LeaveBalanceAllEntry, type: 'conges_payes' | 'rtt') => r.balances.find(b => b.leave_type === type);
  const body = rows.map(r => {
    const cp = findBalance(r, 'conges_payes');
    const rtt = findBalance(r, 'rtt');
    return [
      r.name,
      cp ? cp.allocated_days : '', cp ? cp.used_days : '', cp ? cp.remaining_days : '',
      rtt ? rtt.allocated_days : '', rtt ? rtt.used_days : '', rtt ? rtt.remaining_days : '',
    ];
  });

  autoTable(doc, {
    ...tableauGris(),
    startY,
    head: [['Salarié', 'CP alloué', 'CP pris', 'CP restant', 'RTT alloué', 'RTT pris', 'RTT restant']],
    body,
    styles: { fontSize: 9, textColor: [17, 24, 39], cellPadding: 2.5 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
  });

  drawAgencyFooters(doc, agencySettings, letterhead);
  doc.save(`Soldes_conges_${yearLabel}.pdf`);
}

// ── Congés: individual fiche (PDF) ────────────────────────────────────────────

export async function exportLeaveBalanceFichePdf(entry: LeaveBalanceAllEntry, agencySettings: AgencySettings): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }, logo] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    loadLogoDataUrl(agencySettings.logoUrl),
  ]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const letterhead = { title: `Fiche de congés — ${entry.name}`, subtitle: `Situation au ${new Date().toLocaleDateString('fr-FR')} — année ${entry.year}`, margin: 14, logo };
  const startY = drawAgencyHeader(doc, agencySettings, letterhead);

  const LABELS: Record<string, string> = { conges_payes: 'Congés payés', rtt: 'RTT' };
  autoTable(doc, {
    ...tableauGris(),
    startY,
    head: [['Type', 'Alloué', 'Pris', 'Restant']],
    body: entry.balances.map(b => [LABELS[b.leave_type] || b.leave_type, b.allocated_days, b.used_days, b.remaining_days]),
    styles: { fontSize: 9, textColor: [17, 24, 39], cellPadding: 2.5 },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' } },
  });

  drawAgencyFooters(doc, agencySettings, letterhead);
  doc.save(`Fiche_conges_${sanitizeFilename(entry.name)}_${entry.year}.pdf`);
}

// ── Stagiaires : attestation de stage (PDF) et registre pour la comptabilité ──

const nomComplet = (s: Pick<Stagiaire, 'prenom' | 'nom'>): string => [s.prenom, s.nom].filter(Boolean).join(' ');
const dateLongue = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
const eurosTexte = (n: number) => `${n.toFixed(2).replace('.', ',')} euros`;
const moisLibelle = (aaaaMm: string) => new Date(`${aaaaMm}-01T00:00:00`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

/** Date de fin retenue : celle de l'interruption quand le stage a été arrêté avant son terme. */
const finEffective = (s: Stagiaire) => (s.interrompu && s.date_interruption ? s.date_interruption : s.date_fin);

/** Attestation de stage : identité, établissement, période, durée effective (jours et heures de présence). */
export async function exportAttestationStagePdf(s: Stagiaire, agencySettings: AgencySettings): Promise<void> {
  const [{ default: jsPDF }, logo] = await Promise.all([import('jspdf'), loadLogoDataUrl(agencySettings.logoUrl)]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const margin = 20;
  const letterhead = { title: 'Attestation de stage', subtitle: `${nomComplet(s)}`, margin, logo };
  let y = drawAgencyHeader(doc, agencySettings, letterhead) + 6;
  const largeur = doc.internal.pageSize.getWidth() - margin * 2;
  const agence = agencySettings.name || 'Le cabinet';

  const paragraphe = (texte: string, gras = false) => {
    doc.setFont('helvetica', gras ? 'bold' : 'normal');
    doc.setFontSize(11);
    doc.setTextColor(17, 24, 39);
    const lignes = doc.splitTextToSize(texte, largeur) as string[];
    doc.text(lignes, margin, y);
    y += lignes.length * 5.6 + 4;
  };

  const fin = finEffective(s);
  const periode = `du ${dateLongue(s.date_debut)} au ${dateLongue(fin)}`;
  paragraphe(`${agence} atteste que :`);
  paragraphe(nomComplet(s).toUpperCase(), true);
  const cursus = [s.formation, s.niveau].filter(Boolean).join(', ');
  const termine = s.statut === 'termine' || s.statut === 'interrompu';
  paragraphe(`${s.ecole ? `étudiant(e) à ${s.ecole}${cursus ? ` (${cursus})` : ''}, ` : ''}${termine ? 'a effectué' : 'effectue'} un stage au sein de notre structure ${periode}.`);
  if (s.mission) paragraphe(`Missions confiées : ${s.mission}`);
  paragraphe(`${termine ? 'Durée effective de présence' : 'Durée de présence prévue'} : ${s.calcul.joursPresence} jours, soit ${s.calcul.heures} heures, sur la base de ${s.heures_par_semaine} heures par semaine${s.jours_absence ? `, hors ${s.jours_absence} jour(s) d'absence` : ''}.`);
  if (s.interrompu) paragraphe('Le stage a été interrompu avant la date de fin prévue par la convention.');
  paragraphe(s.gratification_mensuelle != null
    ? `Gratification mensuelle prévue à la convention : ${eurosTexte(s.gratification_mensuelle)}.`
    : s.calcul.gratificationDue
      ? 'Une gratification est due au titre de la durée du stage (article L124-6 du code de l\'éducation).'
      : 'La durée de présence n\'ouvre pas droit à gratification (au plus 44 jours, soit 308 heures).');
  paragraphe('Cette attestation est délivrée pour servir et valoir ce que de droit.');

  y += 6;
  paragraphe(`Fait le ${dateLongue(new Date().toISOString().slice(0, 10))}`);
  paragraphe(`Pour ${agence}`, true);

  drawAgencyFooters(doc, agencySettings, letterhead);
  doc.save(`Attestation_stage_${sanitizeFilename(nomComplet(s))}.pdf`);
}

/** Registre PDF : une ligne par stagiaire, avec le minimum légal total. */
export async function exportRegistreStagiairesPdf(rows: Stagiaire[], agencySettings: AgencySettings): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }, logo] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'), loadLogoDataUrl(agencySettings.logoUrl),
  ]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const letterhead = { title: 'Registre des stagiaires', subtitle: `Situation au ${new Date().toLocaleDateString('fr-FR')}`, margin: 14, logo };
  const startY = drawAgencyHeader(doc, agencySettings, letterhead);
  autoTable(doc, {
    ...tableauGris(),
    startY,
    head: [['Stagiaire', 'Établissement', 'Début', 'Fin', 'Jours', 'Heures', 'Minimum légal', 'Prévu']],
    body: rows.map(s => [
      nomComplet(s), s.ecole || '', dateLongue(s.date_debut), dateLongue(finEffective(s)),
      s.calcul.joursPresence, s.calcul.heures,
      s.calcul.gratificationDue ? eurosTexte(s.calcul.minimumTotal) : 'Non due',
      s.calcul.prevuTotal != null ? eurosTexte(s.calcul.prevuTotal) : '',
    ]),
    styles: { fontSize: 9, textColor: [17, 24, 39], cellPadding: 2.5 },
    columnStyles: { 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right', cellWidth: 'wrap' }, 7: { halign: 'right', cellWidth: 'wrap' } },
  });
  drawAgencyFooters(doc, agencySettings, letterhead);
  doc.save('Registre_stagiaires.pdf');
}

/** Registre Excel pour la comptabilité : un registre et une feuille de la gratification due mois par mois. */
export async function exportRegistreStagiairesExcel(rows: Stagiaire[], agencySettings: AgencySettings = {}): Promise<void> {
  const [wb, logo] = await Promise.all([nouveauClasseur(), chargerLogo(agencySettings)]);

  const registre = ajouterFeuille(wb, {
    nom: 'Stagiaires', settings: agencySettings, logo,
    title: 'Registre des stagiaires', subtitle: `Situation au ${new Date().toLocaleDateString('fr-FR')}`,
    colonnes: [
      { header: 'Stagiaire', width: 26 }, { header: 'Établissement', width: 28 },
      { header: 'Début', width: 14 }, { header: 'Fin', width: 14 },
      { header: 'Jours de présence', width: 16, align: 'right', numFmt: FORMAT_NOMBRE },
      { header: 'Heures', width: 12, align: 'right', numFmt: FORMAT_NOMBRE },
      { header: 'Minimum légal', width: 16, align: 'right', numFmt: FORMAT_EURO },
      { header: 'Gratification prévue', width: 20, align: 'right', numFmt: FORMAT_EURO },
    ],
  });
  for (const s of rows) {
    registre.ligne([
      nomComplet(s), s.ecole || '', s.date_debut, finEffective(s),
      s.calcul.joursPresence, s.calcul.heures,
      s.calcul.gratificationDue ? s.calcul.minimumTotal : 0,
      s.calcul.prevuTotal ?? '',
    ]);
  }

  const mensuel = ajouterFeuille(wb, {
    nom: 'Gratification par mois', settings: agencySettings, logo,
    title: 'Gratification minimale due par mois', subtitle: 'Base : 15 % du plafond horaire de la Sécurité sociale',
    colonnes: [
      { header: 'Stagiaire', width: 26 }, { header: 'Mois', width: 18 },
      { header: 'Jours', width: 10, align: 'right', numFmt: FORMAT_NOMBRE },
      { header: 'Heures', width: 10, align: 'right', numFmt: FORMAT_NOMBRE },
      { header: 'Taux horaire', width: 14, align: 'right', numFmt: FORMAT_EURO },
      { header: 'Minimum dû', width: 14, align: 'right', numFmt: FORMAT_EURO },
    ],
  });
  let total = 0;
  for (const s of rows) {
    if (!s.calcul.gratificationDue) continue;
    for (const l of s.calcul.lignes) {
      mensuel.ligne([nomComplet(s), moisLibelle(l.mois), l.joursPresence, l.heures, l.tauxHoraire, l.minimum]);
      total += l.minimum;
    }
  }
  mensuel.total(['TOTAL', '', '', '', '', Number(total.toFixed(2))]);

  await enregistrerClasseur(wb, 'Registre_stagiaires.xlsx');
}
