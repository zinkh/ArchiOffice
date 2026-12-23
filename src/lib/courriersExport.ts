// ── Export PDF et Excel du registre du courrier ─────────────────────────────
// Exporte la liste TELLE QU'AFFICHÉE (filtres compris), à la charte du cabinet. Seuls un retard,
// un pli refusé ou non réclamé sont en rouge. Les deux formats lisent les mêmes lignes.
import { drawAgencyHeader, drawAgencyFooters, fetchAgencySettings, loadLogoDataUrl, tableauGris } from './pdfLetterhead';
import { arEnRetard, dateRappelAr, etatCourrier, jourIso, referenceCourrier, reponseEnRetard, type EtatCourrier } from './courriers';
import type { Courrier, Project } from '../types';

export interface CourrierExportContext {
  projects: Pick<Project, 'id' | 'name'>[];
  /** Filtres actifs à l'écran, rappelés sous le titre. */
  filtres?: string[];
  today?: string;
}

export interface CourrierRow {
  numero: string;
  sens: string;
  date: string;
  objet: string;
  correspondant: string;
  affaire: string;
  mode: string;
  numeroSuivi: string;
  depot: string;
  etat: string;
  alerte: boolean;
}

// Pièces remises sur papier à des tiers : français, comme les autres exports (non traduits).
const SENS: Record<Courrier['sens'], string> = { entrant: 'Entrant', sortant: 'Sortant' };
const MODES: Record<Courrier['mode_envoi'], string> = {
  simple: 'Lettre simple', suivi: 'Lettre suivie', recommande_ar: 'Recommandé avec AR', main_propre: 'Remise en main propre', autre: 'Autre',
};
const ETATS: Record<EtatCourrier, string> = {
  a_deposer: 'À déposer', attente_ar: "En attente de l'AR", ar_recu: 'AR reçu', refuse: 'Refusé', non_reclame: 'Non réclamé',
  attente_decharge: 'Décharge à signer', decharge_signee: 'Décharge signée', reponse_attendue: 'Réponse attendue',
  a_traiter: 'À traiter', en_cours: 'En cours', traite: 'Traité',
};

const TITRE = 'Registre du courrier';
const MARGIN = 12;
const ROUGE: [number, number, number] = [185, 28, 28];
const COL_ETAT = 7;

const fmtJour = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '');

function libelleEtat(c: Courrier, etat: EtatCourrier): string {
  const date = etat === 'attente_ar' ? `avant le ${fmtJour(dateRappelAr(c))}`
    : etat === 'reponse_attendue' ? `avant le ${fmtJour(c.reponse_avant)}`
    : (etat === 'ar_recu' || etat === 'decharge_signee') ? `le ${fmtJour(c.date_ar)}`
    : (etat === 'refuse' || etat === 'non_reclame') && c.date_issue ? `le ${fmtJour(c.date_issue)}` : '';
  return date ? `${ETATS[etat]}, ${date}` : ETATS[etat];
}

export function buildCourrierRows(courriers: Courrier[], ctx: CourrierExportContext): CourrierRow[] {
  const today = ctx.today || jourIso();
  const affaires = new Map(ctx.projects.map(p => [p.id, p.name]));
  return courriers.map(c => {
    const etat = etatCourrier(c);
    return {
      numero: referenceCourrier(c),
      sens: SENS[c.sens],
      date: fmtJour(c.date_courrier),
      objet: c.objet,
      correspondant: [c.correspondant_societe, c.correspondant_nom].filter(Boolean).join(', '),
      affaire: c.project_id ? affaires.get(c.project_id) || '' : '',
      mode: MODES[c.mode_envoi],
      numeroSuivi: c.numero_suivi || '',
      depot: fmtJour(c.date_depot),
      etat: libelleEtat(c, etat),
      alerte: etat === 'refuse' || etat === 'non_reclame' || arEnRetard(c, today) || (etat === 'reponse_attendue' && reponseEnRetard(c, today)),
    };
  });
}

const compte = (n: number) => `${n} courrier${n > 1 ? 's' : ''}`;

export async function exportCourriersToPDF(courriers: Courrier[], ctx: CourrierExportContext): Promise<{ blob: Blob; filename: string }> {
  const [{ default: jsPDF }, { default: autoTable }, settings] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'), fetchAgencySettings(),
  ]);
  const rows = buildCourrierRows(courriers, ctx);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const letterhead = { title: TITRE, margin: MARGIN, logo: await loadLogoDataUrl(settings.logoUrl) };

  let y = drawAgencyHeader(doc, settings, letterhead) + 2;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.setTextColor(17, 24, 39);
  doc.text(TITRE, MARGIN, y);
  y += 6;
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(75, 85, 99);
  doc.text(`${compte(rows.length)}   ·   Édité le ${new Date().toLocaleDateString('fr-FR')}`, MARGIN, y);
  y += 4.5;
  if (ctx.filtres?.length) {
    const lignes = doc.splitTextToSize(`Filtres : ${ctx.filtres.join(' ; ')}`, doc.internal.pageSize.getWidth() - MARGIN * 2) as string[];
    doc.text(lignes, MARGIN, y);
    y += 4.5 * lignes.length;
  }

  const base = tableauGris(MARGIN);
  autoTable(doc, {
    ...base,
    startY: y + 2,
    head: [['N°', 'Sens', 'Date', 'Objet et correspondant', 'Affaire', "Mode d'envoi", 'Déposé le', 'État']],
    body: rows.map(r => [r.numero, r.sens, r.date, [r.objet, r.correspondant].filter(Boolean).join('\n'), r.affaire, [r.mode, r.numeroSuivi].filter(Boolean).join('\n'), r.depot, r.etat]),
    styles: { ...base.styles, fontSize: 8, cellPadding: 1.8, overflow: 'linebreak', valign: 'top' },
    columnStyles: { 0: { cellWidth: 24, fontStyle: 'bold' }, 1: { cellWidth: 17 }, 2: { cellWidth: 21 }, 4: { cellWidth: 42 }, 5: { cellWidth: 40 }, 6: { cellWidth: 21 }, 7: { cellWidth: 40 } },
    didParseCell: data => {
      if (data.section === 'body' && data.column.index === COL_ETAT && rows[data.row.index]?.alerte) data.cell.styles.textColor = ROUGE;
    },
  });

  drawAgencyFooters(doc, settings, letterhead);
  return { blob: doc.output('blob'), filename: `registre-du-courrier_${jourIso()}.pdf` };
}

export async function exportCourriersToExcel(courriers: Courrier[], ctx: CourrierExportContext): Promise<void> {
  const [{ exporterListe }, settings] = await Promise.all([import('./xlsxLetterhead'), fetchAgencySettings()]);
  const rows = buildCourrierRows(courriers, ctx);
  await exporterListe({
    fichier: `registre-du-courrier_${jourIso()}.xlsx`,
    nom: 'Courrier',
    title: TITRE,
    subtitle: [compte(rows.length), ...(ctx.filtres || [])].join(' ; '),
    settings,
    paysage: true,
    colonnes: [
      { cle: 'numero', header: 'N°', width: 13 },
      { cle: 'sens', header: 'Sens', width: 10 },
      { cle: 'date', header: 'Date', width: 12, align: 'center' },
      { cle: 'objet', header: 'Objet', width: 44 },
      { cle: 'correspondant', header: 'Correspondant', width: 32 },
      { cle: 'affaire', header: 'Affaire', width: 28 },
      { cle: 'mode', header: "Mode d'envoi", width: 22 },
      { cle: 'numeroSuivi', header: 'N° de suivi', width: 20 },
      { cle: 'depot', header: 'Déposé le', width: 12, align: 'center' },
      { cle: 'etat', header: 'État', width: 34 },
    ],
    lignes: rows.map(({ alerte: _alerte, ...cells }) => cells),
  });
}
