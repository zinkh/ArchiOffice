// ── Export PDF d'une note d'honoraires ───────────────────────────────────────
// Reprend le modèle papier du cabinet (page de garde + annexe de ventilation
// par mission et par intervenant) avec l'en-tête/pied de page/pagination
// partagés (drawAgencyHeader/drawAgencyFooters, cf. pdfLetterhead.ts) — même
// convention que bpuExport.ts.
import type { AgencySettings } from './proposalExport';
import { drawAgencyHeader, drawAgencyFooters, loadLogoDataUrl, loadCotraitantLogos } from './pdfLetterhead';
import { montantEnLettres } from './numberToFrenchWords';
import type { NoteHonoraires, ContratMOE, NoteHonorairePhase, OrdreDeService } from '../types';

// Intl.NumberFormat('fr-FR', …) sépare les milliers par une espace fine
// insécable (U+202F) — jsPDF ne sait pas la placer dans les polices standard
// (Helvetica/WinAnsi) et la remplace silencieusement par un « / » dans le flux
// PDF généré (vérifié sur le contenu du PDF produit : `Tj` porte littéralement
// "18/898,25" au lieu de "18 898,25"). Une espace normale est un caractère
// WinAnsi ordinaire, correctement mesurée et rendue.
const fmt = (n?: number) =>
  new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    .format(n || 0)
    .replace(/[  ]/g, ' ');

const sanitize = (s: string) => (s || 'note').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w-]+/g, '_');

interface ProjectSummary {
  name: string;
  client?: string;
}

export async function exportNoteHonorairesToPDF(
  note: NoteHonoraires,
  contrat: ContratMOE | null | undefined,
  project: ProjectSummary,
  settings: AgencySettings,
  history: NoteHonoraires[] = [],
  amendments: OrdreDeService[] = [],
): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'),
  ]);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const logo = await loadLogoDataUrl(settings.logoUrl);
  const partnerLogos = await loadCotraitantLogos(contrat?.cotraitants);

  const letterhead = {
    title: `Note d'Honoraires N° ${note.numero || ''}`,
    subtitle: project.name,
    reference: note.date ? new Date(note.date).toLocaleDateString('fr-FR') : undefined,
    margin: 14,
    logo,
    partnerLogos,
  };
  let y = drawAgencyHeader(doc, settings, letterhead);

  const moeNames = [
    settings.agencyName,
    ...(contrat?.cotraitants || []).map(c => c.contact_name || c.specialty).filter(Boolean),
  ].filter(Boolean).join('\n');

  // ── Parties ────────────────────────────────────────────────────────────
  // La colonne des valeurs démarrait à un x fixe (60) sans rapport avec la
  // largeur réelle des libellés : « Coût prévisionnel des travaux HT : » à
  // 9 pt gras mesure ~52 mm, largement au-delà des 46 mm laissés entre le
  // début du libellé (x=14) et cette colonne — la valeur s'imprimait donc
  // par-dessus la fin du libellé. La position de la colonne est maintenant
  // dérivée du libellé le plus large RÉELLEMENT affiché (les champs sont
  // conditionnels — un projet sans coût prévisionnel n'affiche pas cette
  // ligne, et ne doit pas pour autant réserver sa place), avec une marge de
  // 3 mm avant la valeur.
  const budget = contrat?.budget_previsionnel;
  const changes = amendments.filter(o => o.project_id === note.project_id && o.status === 'approved'
    && (!o.type || o.type === 'travaux') && o.incidences_couts_type !== 'non'
    && (!note.date || (o.date_signature || o.date || '').slice(0, 10) <= note.date.slice(0, 10)));
  const extra = changes.reduce((sum, o) => sum + (Number(o.montant_devis_accepte ?? o.montant_devis_presente) || 0), 0);
  const champs: [string, string | undefined][] = [
    ['Concerne :', project.name],
    ["Maître d'Ouvrage :", project.client],
    ["Maître d'Œuvre :", moeNames],
    ['Objet :', note.objet],
    ['Coût prévisionnel des travaux HT :', budget == null ? 'Non renseigné' : `${fmt(Number(budget) + extra)} €`],
    ['Dont avenants travaux HT :', budget != null && extra !== 0 ? `${fmt(extra)} €` : undefined],
  ];
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
  const labelWidths = champs.filter(([, v]) => v).map(([label]) => doc.getTextWidth(label));
  const valueX = 14 + Math.max(16, ...labelWidths) + 3;

  const champ = (label: string, value?: string) => {
    if (!value) return;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(17, 24, 39);
    doc.text(label, 14, y);
    doc.setFont('helvetica', 'normal');
    const wrapped = doc.splitTextToSize(value, 196 - valueX) as string[];
    doc.text(wrapped, valueX, y);
    y += 5 * Math.max(1, wrapped.length);
  };

  y += 2;
  champs.forEach(([label, value]) => champ(label, value));
  y += 4;

  // ── Récapitulatif financier ────────────────────────────────────────────
  if (note.cotraitants_facturation?.length || note.sous_traitants_facturation?.length) {
    doc.setFont('helvetica', 'bold');
    doc.text(`Acompte de l’agence — ${settings.agencyName || 'Agence'}`, 14, y);
    y += 3;
  }
  autoTable(doc, {
    startY: y,
    body: [
      ['Montant des Honoraires Cumulés HT', `${fmt(note.montant_cumule_ht ?? note.montant_ht)} €`],
      ["Montant à l'Acompte Précédent HT", `${fmt(note.montant_cumule_precedent_ht ?? 0)} €`],
      ['Montant du Présent Acompte HT', `${fmt(note.montant_ht)} €`],
      [`TVA à ${note.tva_rate ?? 20} %`, `${fmt(note.montant_tva)} €`],
      ['Montant du Présent Acompte TTC', `${fmt(note.montant_ttc)} €`],
      ...(note.pct_facturation_cumule != null
        ? [['Avancement cumulé de la facturation', `${fmt(note.pct_facturation_cumule)} %`]]
        : []),
    ],
    styles: { fontSize: 9.5, textColor: [17, 24, 39] },
    columnStyles: { 1: { halign: 'right' } },
    didParseCell: (data: any) => {
      if (data.row.raw[0] === 'Montant du Présent Acompte HT' || data.row.raw[0] === 'Montant du Présent Acompte TTC') {
        data.cell.styles.fontStyle = 'bold';
      }
    },
  });
  y = (doc as any).lastAutoTable.finalY + 8;

  const cotraitants = note.cotraitants_facturation || [];
  const sousTraitants = note.sous_traitants_facturation || [];
  // Le nom affiché est relu depuis le contrat courant (par contact_id), pas
  // depuis le `nom` figé dans la note à sa création — sinon renommer un
  // intervenant dans le contrat après coup ne se répercute jamais sur les
  // notes déjà enregistrées. Un intervenant retiré du contrat depuis garde
  // son dernier nom connu plutôt qu'un intitulé vide.
  const liveName = (entry: { contact_id?: string; nom: string }, contratList: any[] | undefined) => {
    const rec = (contratList || []).find((c: any) => (c.contact_id || c.contact_name) === (entry.contact_id || entry.nom));
    return rec?.contact_name || rec?.specialty || entry.nom;
  };
  // Répartition nette des honoraires, sans présumer du règlement effectif.
  type Share = { name: string; role: string; previous: number; current: number };
  const shares = new Map<string, Share>();
  const agency = settings.agencyName || 'Agence';
  const payerOf = (st: typeof sousTraitants[number]) => {
    const rec = contrat?.sous_traitants?.find(s => (s.contact_id || s.contact_name) === (st.contact_id || st.nom));
    // Respecter l'imputation enregistrée avec l'acompte, même après modification du contrat.
    const source = st.payeur != null || st.paiement_direct_moa != null ? st : rec ?? st;
    return source.payeur ?? (source.paiement_direct_moa ? 'moa' : 'agence');
  };
  const memberFor = (payer: string, members: typeof cotraitants) => {
    if (payer === 'agence' || payer === 'moa') return undefined;
    const partner = contrat?.cotraitants?.find(c => c.id === payer || c.contact_id === payer);
    return members.find(c => (c.contact_id || c.nom) === (partner?.contact_id || partner?.contact_name || payer));
  };
  const allocate = (entry: NoteHonoraires, period: 'previous' | 'current') => {
    const add = (key: string, name: string, role: string, amount: number) => {
      const row = shares.get(key) ?? { name, role, previous: 0, current: 0 };
      row[period] += Math.round((Number(amount) || 0) * 100);
      shares.set(key, row);
    };
    add('agence', agency, 'Agence', entry.montant_ht);
    const members = entry.cotraitants_facturation || [];
    const credit = (ct: typeof members[number], amount: number) =>
      add('ct:' + (ct.contact_id || ct.nom), liveName(ct, contrat?.cotraitants), 'Cotraitant', amount);
    members.forEach(ct => credit(ct, ct.montant_ht));
    for (const st of entry.sous_traitants_facturation || []) {
      add('st:' + (st.contact_id || st.nom), liveName(st, contrat?.sous_traitants), 'Sous-traitant', st.montant_ht);
      const payer = payerOf(st);
      if (payer === 'moa') continue;
      const member = memberFor(payer, members);
      if (member) credit(member, -st.montant_ht);
      else add('agence', agency, 'Agence', -st.montant_ht);
    }
  };
  allocate(note, 'current');
  history.forEach(entry => allocate(entry, 'previous'));
  if (shares.size > 1) {
    const rows = [...shares.values()].sort((a, b) => a.role.localeCompare(b.role));
    const amounts = (previous: number, current: number) =>
      [previous, current, previous + current].map(cents => `${fmt(cents / 100)} €`);
    const sum = (period: 'previous' | 'current') => rows.reduce((total, row) => total + row[period], 0);
    if (y + 28 > 272) { doc.addPage(); y = 24; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.setTextColor(17, 24, 39);
    doc.text('Répartition nette des honoraires HT après sous-traitance', 14, y);
    autoTable(doc, {
      startY: y + 3,
      margin: { left: 14, right: 14, top: 24, bottom: 25 },
      head: [['Intervenant', 'Qualité', 'Cumul précédent', 'Cet acompte', 'Cumul actuel']],
      body: rows.map(row => [row.name, row.role, ...amounts(row.previous, row.current)]),
      foot: [['Total HT', '', ...amounts(sum('previous'), sum('current'))]],
      showFoot: 'lastPage', rowPageBreak: 'avoid',
      styles: { fontSize: 8, cellPadding: 1.6, textColor: [17, 24, 39] },
      headStyles: { fillColor: [60, 60, 60], textColor: 255 },
      footStyles: { fillColor: [225, 225, 225], textColor: [17, 24, 39] },
      didParseCell: ({ column, cell }) => {
        if (column.index >= 2) cell.styles.halign = 'right';
        if (column.index === 3) cell.styles.fontStyle = 'bold';
      },
    });
    y = (doc as any).lastAutoTable.finalY + 8;
    if (y + 32 > 272) { doc.addPage(); y = 24; }
  }

  doc.setFont('helvetica', 'italic'); doc.setFontSize(9); doc.setTextColor(17, 24, 39);
  const lettres = montantEnLettres(note.montant_ttc || 0);
  const arret = doc.splitTextToSize(`Acompte TTC de l’agence arrêté à la somme de : ${lettres}.`, 180) as string[];
  doc.text(arret, 14, y);
  y += 5 * arret.length + 8;

  doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
  doc.text(`Fait le ${new Date().toLocaleDateString('fr-FR')}`, 14, y);
  y += 6;
  doc.text(settings.architectName || settings.agencyName || '', 14, y);

  // ── Annexe par mission ──────────────────────────────────────────────
  const intervenants: { key: string; nom: string; isAgence: boolean }[] = [
    { key: '__agence__', nom: settings.agencyName || 'Agence', isAgence: true },
    ...cotraitants.map(c => ({ key: c.contact_id || c.nom, nom: liveName(c, contrat?.cotraitants), isAgence: false })),
    ...sousTraitants.map(s => ({ key: s.contact_id || s.nom, nom: liveName(s, contrat?.sous_traitants), isAgence: false })),
  ];

  if ((note.phases || []).length > 0) {
    const landscape = intervenants.length > 1;
    (doc as any).addPage('a4', landscape ? 'landscape' : 'portrait');
    const annexeLetterhead = { ...letterhead, title: `Annexe — Note N° ${note.numero || ''}`, subtitle: 'Ventilation par mission' };
    const ay = drawAgencyHeader(doc, settings, annexeLetterhead);

    const findPhase = (list: NoteHonorairePhase[] | undefined, phaseId: string) => (list || []).find(p => p.phase_id === phaseId);
    // Le pourcentage d'un membre du groupement est sa QUOTE-PART du montant de
    // la mission (`part_pct`), l'avancement étant porté une seule fois par le
    // groupement. Repli sur `avancement_pct` pour les notes enregistrées avant
    // cette refonte, où chaque intervenant portait son propre avancement.
    const pctFor = (p: NoteHonorairePhase) => p.part_pct ?? p.avancement_pct ?? 0;
    // Seuls les montants bruts de l'annexe comprennent les reversements.
    const includingSubcontractors = (key: string, phaseId?: string) => {
      const amount = sousTraitants.reduce((total, st) => {
        const payer = payerOf(st);
        if (payer === 'moa') return total;
        const member = memberFor(payer, cotraitants);
        if ((member?.contact_id || member?.nom || '__agence__') !== key) return total;
        const value = phaseId ? findPhase(st.phases, phaseId)?.montant_phase : st.montant_ht;
        return total + (Number(value) || 0);
      }, 0);
      return amount > 0 ? `\n(dont ${fmt(amount)} €\naux sous-traitants)` : '';
    };
    const cellFor = (intervenantKey: string, phaseId: string) => {
      if (intervenantKey === '__agence__') {
        const p = findPhase(note.phases, phaseId);
        return p ? `${pctFor(p)}% · ${fmt(p.montant_phase)} €${includingSubcontractors(intervenantKey, phaseId)}` : '—';
      }
      const owner = [...cotraitants, ...sousTraitants].find(c => (c.contact_id || c.nom) === intervenantKey);
      const p = findPhase(owner?.phases, phaseId);
      if (!p) return '—';
      // Un sous-traitant n'a pas de quote-part : il est réglé d'un montant.
      const estSousTraitant = sousTraitants.some(s => (s.contact_id || s.nom) === intervenantKey);
      return estSousTraitant ? `${fmt(p.montant_phase)} €` : `${pctFor(p)}% · ${fmt(p.montant_phase)} €${includingSubcontractors(intervenantKey, phaseId)}`;
    };
    const totalFor = (intervenantKey: string) => {
      if (intervenantKey === '__agence__') return note.montant_ht || 0;
      const owner = [...cotraitants, ...sousTraitants].find(c => (c.contact_id || c.nom) === intervenantKey);
      return owner?.montant_ht || 0;
    };
    // Total pour tout le groupement — la note d'honoraires facture l'équipe
    // entière, la colonne agence seule ne reflète que ce qui part en facture
    // brouillon. Ce sont les MEMBRES (agence + cotraitants) qui facturent le
    // maître d'ouvrage : ce qu'un membre reverse à ses sous-traitants est déjà
    // compris dans son montant, donc seuls les sous-traitants réglés en direct
    // par le maître d'ouvrage s'y ajoutent. Additionner toutes les colonnes
    // compterait deux fois la sous-traitance portée par un membre.
    const stMoa = sousTraitants.filter(st => payerOf(st) === 'moa');
    const groupementFor = (phaseId: string) =>
      (findPhase(note.phases, phaseId)?.montant_phase || 0)
      + cotraitants.reduce((s, ct) => s + (findPhase(ct.phases, phaseId)?.montant_phase || 0), 0)
      + stMoa.reduce((s, st) => s + (findPhase(st.phases, phaseId)?.montant_phase || 0), 0);
    const groupementTotal = (note.montant_ht || 0)
      + cotraitants.reduce((s, c) => s + (c.montant_ht || 0), 0)
      + stMoa.reduce((s, st) => s + (st.montant_ht || 0), 0);

    // Le pourcentage du groupement est saisi une fois par mission dans la note
    // (`phases[].avancement_pct`, cf. `NoteHonorairePhase`) : c'est la part de
    // la mission facturée pour toute l'équipe, que les colonnes de membres se
    // répartissent ensuite. Rien à recalculer ici.
    const formatPct = (value: number) => value.toLocaleString('fr-FR', { maximumFractionDigits: 4 }) + ' %';
    const groupementCell = (phaseId: string) => {
      const montant = groupementFor(phaseId);
      const pct = findPhase(note.phases, phaseId)?.avancement_pct;
      return `${formatPct(Number(pct) || 0)} · ${fmt(montant)} €`;
    };

    const body = (note.phases || []).map(phase => [
      phase.phase_name?.split('—')[0].trim() || phase.phase_id,
      formatPct(phase.avancement_precedent_pct ?? 0),
      formatPct((phase.avancement_precedent_pct ?? 0) + (Number(phase.avancement_pct) || 0)),
      groupementCell(phase.phase_id),
      ...intervenants.map(iv => cellFor(iv.key, phase.phase_id)),
    ]);
    const totalsRow = ['Total HT', '', '', `${fmt(groupementTotal)} €`, ...intervenants.map(iv => `${fmt(totalFor(iv.key))} €${includingSubcontractors(iv.key)}`)];

    autoTable(doc, {
      startY: ay,
      head: [['Mission', 'Cumul\nprécédent', 'Cumul\nactuel', 'Groupement\ncette note', ...intervenants.map(iv => iv.nom)]],
      body,
      foot: [totalsRow],
      rowPageBreak: 'avoid', showFoot: 'lastPage',
      styles: { fontSize: 7.5, textColor: [17, 24, 39] },
      headStyles: { fillColor: [60, 60, 60], textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
      footStyles: { fillColor: [225, 225, 225], textColor: [17, 24, 39], fontStyle: 'bold' },
      didParseCell: ({ column, cell, section }) => {
        if (column.index > 0) cell.styles.halign = 'right';
        if (column.index === 2 && section === 'body') cell.styles.fontStyle = 'bold';
      },
      margin: { left: 14, right: 14, bottom: 25 },
    });
  }

  drawAgencyFooters(doc, settings, letterhead);
  doc.save(`NH_${sanitize(note.numero || '')}_${sanitize(project.name)}.pdf`);
}
