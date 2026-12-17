// ── Rapport d'analyse des offres, version DÉTAILLÉE ───────────────────────────
// Construit une fois le contenu sous forme de blocs neutres (testé sans navigateur) ; le PDF (`actRaoDetailPdf.ts`) et le
// Word (`actRaoDetailDocx.ts`) les rendent à l'identique, comme le PV d'OPR. La version synthétique reste celle de `generateRAO`.
//
// Plan : 1. Présentation de la consultation (objet, lots, critères, définition des notes, estimation) ;
// 2. Entreprises consultées et réponses ; 3. Analyse des offres, lot par lot (classement à l'ouverture, une fiche par offre,
// classement après analyse, négociations, propositions) ; 4. Synthèse des offres pressenties.
import { LIBELLES_IRREGULARITE, type Irregularite } from './actRegularite';
import { sectionRegularisationsRao, type DemandeRegularisation } from './actRegularisation';
import { LIBELLES_PIECE_OFFRE, type PieceOffre } from './actDateLimite';
import { BASE_KEY, montantVerifie, trouverNegociation, type Negociation } from './actNegociation';
import { PROPOSITIONS_MOE, blocsDeTexte, aDuTexte, type AnalyseLot, type AnalyseOffre } from './actAnalyseDetail';
import {
  bareme, classerOffres, coefficient, estPrix, totalPonderations, type CritereNote, type OffreNotable,
} from './actNotation';
import { aDesSousCriteres, detailCritere, mentionBonusVisite, type CritereAvecSousCriteres } from './actSousCriteres';
import { aDejaVisite } from './actVisites';
import {
  estimationDuLot, reponsesParLot, syntheseConsultes, type EntrepriseRao, type LotRao,
} from './actRaoSynthese';

export type BlocRao =
  | { t: 'chapitre'; texte: string }
  | { t: 'titre2'; texte: string }
  | { t: 'titre3'; texte: string }
  | { t: 'texte'; texte: string; gras?: boolean }
  | { t: 'puces'; items: string[] }
  | { t: 'tableau'; entete: string[]; lignes: string[][]; pied?: string[]; droite?: number[]; accent?: number[] }
  /** Cadre à remplir à la main (décision de la commission, quand elle n'est pas encore saisie). */
  | { t: 'saisie'; libelle: string; lignes: number }
  /** Saut de page ; `force` : toujours, même quand les sauts de page sont désactivés. */
  | { t: 'saut'; force?: boolean };

export interface OffreRaoDetail extends OffreNotable, AnalyseOffre {
  /** Notes du mémoire par sous-critère (clé `critère:sous-critère`), voir actSousCriteres.ts. */
  notes_sous_criteres?: Record<string, number>;
  id?: string;
  lot_id: string;
  entreprise_id: string;
  motif_nc?: string;
  perimetre?: string;
  /** Signalements d'irrégularité et pièces horodatées : levées et décisions motivées reprises à la fiche de l'offre. */
  irregularites?: Irregularite[];
  pieces?: PieceOffre[];
}

export interface EntreeRaoDetail {
  projectName: string;
  /** Objet du marché ; à défaut, le nom de l'affaire. */
  objet?: string;
  lots: LotRao[];
  entreprises: EntrepriseRao[];
  /** Offres au prix courant (négociation comprise), comme le RAO synthétique. */
  offres: OffreRaoDetail[];
  /** Offres telles qu'ouvertes : sert au « montant à l'ouverture » et, avec les négociations, au « montant vérifié ». */
  offresOuverture?: { lot_id: string; entreprise_id: string; montant_base: number }[];
  negociations?: Negociation[];
  /** Demandes de régularisation (historique daté) : reprises à la fiche de l'offre concernée. */
  regularisations?: DemandeRegularisation[];
  criteres: CritereAvecSousCriteres[];
  attributions: { lot_id: string; entreprise_id: string; montant: number }[];
  analysesLots?: Record<string, AnalyseLot>;
  synthese?: Record<string, { estimation_pro_base?: number }>;
  comparatif?: { lot_id: string; articles: { is_subtotal?: boolean; estimatif?: number }[] }[];
  afficherEstimation: boolean;
  sautsDePage: boolean;
}

export interface RaoDetaille { titre: string; blocs: BlocRao[] }

const euros = (n: number | null | undefined) =>
  n == null ? '-' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n).replace(/[  ]/g, ' ');
const nombre = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');
const pct = (n: number) => `${n > 0 ? '+' : ''}${(Math.round(n * 10) / 10).toFixed(1).replace('.', ',')} %`;

const CRITERES_PAR_DEFAUT: CritereAvecSousCriteres[] = [
  { id: 'prix', nom: 'Prix des prestations', poids: 60 },
  { id: 'tech', nom: 'Valeur technique', poids: 40 },
];

/** Les paragraphes d'un texte saisi : texte ordinaire et puces, dans l'ordre. */
function blocsParagraphes(texte?: string): BlocRao[] {
  const sortie: BlocRao[] = [];
  let puces: string[] = [];
  const vider = () => { if (puces.length) { sortie.push({ t: 'puces', items: puces }); puces = []; } };
  for (const b of blocsDeTexte(texte)) {
    if (b.puce) puces.push(b.texte);
    else { vider(); sortie.push({ t: 'texte', texte: b.texte }); }
  }
  vider();
  return sortie;
}

/** Entreprise pressentie d'un lot : aucune si la maîtrise d'œuvre relance ; sinon l'attributaire, à défaut la mieux classée. */
export function pressentiDuLot(
  lot: LotRao, e: Pick<EntreeRaoDetail, 'offres' | 'criteres' | 'attributions' | 'analysesLots'>,
): { entrepriseId: string; montant: number } | null {
  const prop = e.analysesLots?.[lot.id]?.proposition_moe;
  if (prop === 'relance' || prop === 'infructueux') return null;
  const attribution = e.attributions.find(a => a.lot_id === lot.id);
  if (attribution) return { entrepriseId: attribution.entreprise_id, montant: attribution.montant };
  const premier = classerOffres(e.offres.filter(o => o.lot_id === lot.id), e.criteres.length ? e.criteres : CRITERES_PAR_DEFAUT)
    .find(l => l.rang === 1);
  return premier ? { entrepriseId: premier.offre.entreprise_id, montant: premier.offre.montant_base } : null;
}

export function construireRaoDetaille(e: EntreeRaoDetail): RaoDetaille {
  const criteres = e.criteres.length ? e.criteres : CRITERES_PAR_DEFAUT;
  const autres = criteres.filter(c => !estPrix(c));
  const nomEntreprise = (id: string) => e.entreprises.find(x => x.id === id)?.nom || '-';
  const estimation = (lot: LotRao) => estimationDuLot(lot.id, e.synthese, e.comparatif);
  const blocs: BlocRao[] = [];
  const saut = (force = false) => { if (force || e.sautsDePage) blocs.push({ t: 'saut', force }); };

  // ── 1. Présentation de la consultation ─────────────────────────────────────
  blocs.push({ t: 'chapitre', texte: '1. Présentation de la consultation' });
  blocs.push({ t: 'titre2', texte: 'Objet du marché' });
  blocs.push({ t: 'texte', texte: e.objet?.trim() || `Le présent rapport concerne la consultation des entreprises pour l'opération « ${e.projectName} ».` });

  blocs.push({ t: 'titre2', texte: 'Décomposition des lots' });
  blocs.push({ t: 'texte', texte: `La prestation se subdivise en ${e.lots.length} lot${e.lots.length > 1 ? 's' : ''} et est traitée en lots séparés.` });
  blocs.push({ t: 'tableau', entete: ['Lot', 'Désignation'], lignes: e.lots.map(l => [l.lot_number, l.lot_title]) });

  blocs.push({ t: 'titre2', texte: 'Critères de jugement des offres' });
  blocs.push({ t: 'texte', texte: `Le jugement des offres repose sur ${criteres.length} critère${criteres.length > 1 ? 's' : ''}, pondérés comme suit :` });
  blocs.push({
    t: 'tableau', entete: ['Critère', 'Pondération'],
    lignes: criteres.map(c => [c.nom || 'Critère sans nom', `${c.poids} %`]),
    pied: ['Total', `${totalPonderations(criteres)} %`], droite: [1],
  });

  blocs.push({ t: 'titre2', texte: 'Définition des notes attribuées par critère' });
  const prix = criteres.find(estPrix);
  const puces: string[] = [];
  if (prix) puces.push(`Prix : note attribuée = (montant de l'offre conforme la moins élevée / montant de l'offre du candidat) x ${prix.poids}.`);
  puces.push(`Note globale = somme des notes de chaque critère${totalPonderations(criteres) === 100 ? ', sur 100' : ''}. Une offre non conforme n'est pas notée ; une offre partielle n'est ni notée ni classée.`);
  blocs.push({ t: 'puces', items: puces });
  if (autres.length) {
    blocs.push({ t: 'texte', texte: 'Chaque critère est noté avec le barème suivant :' });
    blocs.push({
      t: 'tableau', entete: ['Critère', 'Barème', 'Coefficient', 'Note maximum'],
      lignes: autres.map(c => [c.nom || 'Critère sans nom', `De 0 à ${bareme(c)}`, nombre(coefficient(c)), nombre(c.poids)]),
      droite: [2, 3],
    });
  }

  if (e.afficherEstimation) {
    const lignes = e.lots.map(l => ({ l, est: estimation(l) }));
    if (lignes.some(x => x.est !== null)) {
      blocs.push({ t: 'titre2', texte: "Récapitulatif de l'estimation des travaux" });
      blocs.push({
        t: 'tableau', entete: ['Lot', 'Désignation', 'Montant HT'],
        lignes: lignes.map(({ l, est }) => [l.lot_number, l.lot_title, euros(est)]),
        pied: ['', 'Total', euros(lignes.reduce((n, x) => n + (x.est ?? 0), 0))], droite: [2],
      });
    }
  }

  // ── 2. Entreprises consultées et réponses ──────────────────────────────────
  saut();
  const synth = syntheseConsultes(e.entreprises, e.offres, e.lots);
  blocs.push({ t: 'chapitre', texte: '2. Entreprises consultées et réponses' });
  blocs.push({
    t: 'texte',
    texte: `${synth.consultees} entreprise${synth.consultees > 1 ? 's' : ''} consultée${synth.consultees > 1 ? 's' : ''}, ${synth.ayantRepondu} ayant remis une offre`
      + `${synth.tauxReponse === null ? '' : ` (${synth.tauxReponse} %)`}, ${synth.sansReponse} sans offre.`,
  });
  const reponses = reponsesParLot(e.lots, e.entreprises, e.offres);
  blocs.push({
    t: 'tableau', entete: ['Lot', 'Consultées', 'Offres remises', 'Situation'],
    lignes: reponses.map(r => [
      r.lot, String(r.consultees), String(r.offres),
      r.consultees === 0 ? 'Aucune entreprise consultée' : r.aucuneReponse ? 'Aucune réponse' : `${r.offres} offre${r.offres > 1 ? 's' : ''} reçue${r.offres > 1 ? 's' : ''}`,
    ]),
    droite: [1, 2], accent: reponses.map((r, i) => (r.aucuneReponse ? i : -1)).filter(i => i >= 0),
  });

  // ── 3. Analyse des offres, lot par lot ─────────────────────────────────────
  blocs.push({ t: 'chapitre', texte: '3. Analyse des offres' });
  e.lots.forEach(lot => {
    const offresLot = e.offres.filter(o => o.lot_id === lot.id);
    const analyse = e.analysesLots?.[lot.id];
    const est = estimation(lot);
    saut();
    blocs.push({ t: 'titre2', texte: `Lot n° ${lot.lot_number} – ${lot.lot_title}` });

    if (offresLot.length === 0) {
      blocs.push({ t: 'texte', texte: 'Aucune offre reçue pour ce lot.' });
    } else {
      // Classement à l'ouverture des plis
      blocs.push({ t: 'titre3', texte: "Classement à l'ouverture des plis" });
      if (e.afficherEstimation && est !== null) blocs.push({ t: 'texte', texte: `Rappel estimation de la maîtrise d'œuvre : ${euros(est)} HT`, gras: true });
      blocs.push({ t: 'texte', texte: `${offresLot.length} entreprise${offresLot.length > 1 ? 's ont' : ' a'} remis une offre :` });
      blocs.push({
        t: 'tableau',
        entete: ['Entreprise', "Montant de l'offre à l'ouverture", "Montant de l'offre vérifiée"],
        lignes: offresLot.map(o => {
          const ouvert = e.offresOuverture?.find(x => x.lot_id === o.lot_id && x.entreprise_id === o.entreprise_id);
          const base = (ouvert ?? o).montant_base;
          const verifie = montantVerifie(
            { ...o, montant_base: base } as Parameters<typeof montantVerifie>[0],
            trouverNegociation(e.negociations, o.lot_id, o.entreprise_id), BASE_KEY,
          );
          return [nomEntreprise(o.entreprise_id), euros(base), euros(verifie)];
        }),
        droite: [1, 2],
      });
      const notables = offresLot.filter(o => o.conforme !== false && !o.partielle && o.montant_base > 0);
      if (e.afficherEstimation && est !== null && notables.length) {
        const mini = Math.min(...notables.map(o => o.montant_base));
        const ecart = pct(((mini - est) / est) * 100);
        blocs.push({ t: 'texte', texte: mini > est
          ? `L'offre la moins élevée est supérieure à l'estimation de la maîtrise d'œuvre (${ecart}).`
          : `L'offre la moins élevée est inférieure ou égale à l'estimation de la maîtrise d'œuvre (${ecart}).` });
      }

      // Une fiche par offre
      blocs.push({ t: 'titre3', texte: 'Analyse des offres' });
      const notation = classerOffres(offresLot, criteres);
      for (const o of offresLot) {
        const ligne = notation.find(l => l.offre === o);
        blocs.push({ t: 'titre3', texte: `Offre ${nomEntreprise(o.entreprise_id)}` });
        if (o.conforme === false) blocs.push({ t: 'texte', texte: `Offre non conforme : ${o.motif_nc || 'motif non précisé'}.`, gras: true });
        for (const i of o.irregularites ?? []) {
          if (!i.levee) continue;
          blocs.push({ t: 'texte', texte: `Signalement levé (${LIBELLES_IRREGULARITE[i.code]}) : ${i.motif} Levée décidée par ${i.levee.par} le ${new Date(i.levee.le).toLocaleDateString('fr-FR')}, motif : ${i.levee.motif}`, gras: true });
        }
        for (const p of o.pieces ?? []) {
          const d = p.decision_tardive;
          if (!d) continue;
          blocs.push({ t: 'texte', texte: `Pièce remise hors délai (${LIBELLES_PIECE_OFFRE[p.type]}${p.libelle ? `, ${p.libelle}` : ''}) : ${d.decision === 'acceptee' ? 'acceptée' : 'refusée'} par ${d.par} le ${new Date(d.le).toLocaleDateString('fr-FR')}, motif : ${d.motif}`, gras: true });
        }
        const regularisations = sectionRegularisationsRao(
          (e.regularisations ?? []).filter(d => d.lot_id === lot.id && d.entreprise_id === o.entreprise_id),
        );
        for (const r of regularisations) blocs.push({ t: 'texte', texte: `${r.titre}. ${r.detail}`, gras: true });
        if (o.partielle) blocs.push({ t: 'texte', texte: `Offre partielle${o.perimetre ? ` : ${o.perimetre}` : ''}. Elle n'est ni notée ni classée.`, gras: true });
        if (e.afficherEstimation && est !== null && o.montant_base > 0) {
          blocs.push({ t: 'texte', texte: `Montant : ${euros(o.montant_base)} HT, soit ${pct(((o.montant_base - est) / est) * 100)} par rapport à l'estimation.` });
        }
        if (aDuTexte(o.analyse_financiere)) blocs.push({ t: 'texte', texte: 'Analyse financière', gras: true }, ...blocsParagraphes(o.analyse_financiere));
        if (aDuTexte(o.analyse_technique)) blocs.push({ t: 'texte', texte: 'Analyse technique', gras: true }, ...blocsParagraphes(o.analyse_technique));
        if (ligne?.notable && autres.length) {
          blocs.push({
            t: 'tableau', entete: ['Critère', 'Points', 'Coefficient', 'Note'],
            lignes: ligne.criteres.map(c => [c.critere.nom || 'Critère sans nom', nombre(c.points), nombre(c.coefficient), nombre(c.note)]),
            pied: ['Total des critères hors prix', '', '', nombre(ligne.criteres.reduce((n, c) => n + c.note, 0))], droite: [1, 2, 3],
          });
        }
        // Bonus de visite de site : élément extérieur au mémoire, tracé et plafonné au barème du sous-critère.
        if (ligne?.notable) {
          const visite = aDejaVisite(e.entreprises.find(x => x.id === o.entreprise_id) ?? {});
          for (const c of criteres.filter(aDesSousCriteres)) {
            for (const l of detailCritere(c, o.notes_sous_criteres, visite).lignes) {
              const mention = mentionBonusVisite(l);
              if (mention) blocs.push({ t: 'texte', texte: mention });
            }
          }
        }
        if (aDuTexte(o.conclusion)) blocs.push({ t: 'texte', texte: 'Conclusion', gras: true }, ...blocsParagraphes(o.conclusion));
        if (aDuTexte(o.pistes_economie)) blocs.push({ t: 'texte', texte: "Pistes d'économie", gras: true }, ...blocsParagraphes(o.pistes_economie));
      }

      // Classement après analyse
      blocs.push({ t: 'titre3', texte: 'Classement après analyse' });
      blocs.push({
        t: 'tableau',
        entete: ['Entreprise', 'Note prix', ...autres.map(c => c.nom || 'Critère'), 'Total', 'Rang'],
        lignes: notation.map(l => [
          nomEntreprise(l.offre.entreprise_id),
          l.notable ? nombre(l.notePrix ?? 0) : l.offre.conforme === false ? 'NC' : '-',
          ...autres.map((_, k) => (l.notable ? nombre(l.criteres[k]?.note ?? 0) : '-')),
          l.total === null ? (l.offre.conforme === false ? 'NC' : '-') : nombre(l.total),
          l.rang === null ? '-' : String(l.rang),
        ]),
        droite: Array.from({ length: autres.length + 3 }, (_, k) => k + 1),
      });
    }

    // Négociations et propositions
    if (aDuTexte(analyse?.negociations)) {
      blocs.push({ t: 'titre3', texte: 'Négociations' }, ...blocsParagraphes(analyse?.negociations));
    }
    blocs.push({ t: 'titre3', texte: "Proposition de la maîtrise d'œuvre" });
    blocs.push({ t: 'texte', texte: analyse?.proposition_moe ? PROPOSITIONS_MOE[analyse.proposition_moe] : 'Non renseignée.', gras: !!analyse?.proposition_moe });
    blocs.push(...blocsParagraphes(analyse?.proposition_moe_texte));
    blocs.push({ t: 'titre3', texte: "Proposition de la commission d'attribution" });
    if (aDuTexte(analyse?.proposition_commission)) blocs.push(...blocsParagraphes(analyse?.proposition_commission));
    else blocs.push({ t: 'saisie', libelle: "Décision de la commission d'attribution", lignes: 3 });
  });

  // ── 4. Synthèse des offres pressenties : toujours sur une page neuve ───────
  saut(true);
  blocs.push({ t: 'chapitre', texte: '4. Synthèse des offres pressenties' });
  blocs.push({
    t: 'tableau', entete: ['Lot', 'Désignation', 'Entreprise pressentie', 'Offre', "Proposition de la maîtrise d'œuvre"],
    lignes: e.lots.map(lot => {
      const p = pressentiDuLot(lot, e);
      const prop = e.analysesLots?.[lot.id]?.proposition_moe;
      return [lot.lot_number, lot.lot_title, p ? nomEntreprise(p.entrepriseId) : '/', p ? euros(p.montant) : '', prop ? PROPOSITIONS_MOE[prop] : ''];
    }),
    droite: [3],
  });

  return { titre: "Rapport d'analyse des offres (détaillé)", blocs };
}
