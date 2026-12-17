// ── Relance des lots infructueux d'un accord-cadre (module ACT, étape 4, F8) ─────────────────────────────────
// Logique pure, testée (__tests__/actRelance.test.ts). Elle PRÉPARE un brouillon de relance par titulaire de lot ;
// elle n'envoie rien : l'écran ouvre la fenêtre de message prérempli, que l'architecte relit puis envoie (ou non).
//
//  - lots à relancer : ceux que le récapitulatif (source unique, `actRecapitulatif.ts`) déclare infructueux, à relancer,
//    sans offre régulière ou sans offre ; un lot attribué ou encore en cours n'est jamais proposé ;
//  - destinataires : les titulaires du lot dans le listing de l'accord-cadre (même secteur), rapprochés des entreprises
//    consultées (SIRET puis nom) pour retrouver leurs adresses ; une adresse inconnue reste vide, jamais inventée ;
//  - un message par titulaire : chaque entreprise ne voit que son propre message.
import { destinatairesEntreprise } from './actEntreprises';
import { normaliserLot, normaliserNom, normaliserSecteur, siretExploitable, type TitulaireListing } from './accordCadreTitulaires';
import type { LigneRecapitulatif, StatutLotRecap } from './actRecapitulatif';

export const STATUTS_A_RELANCER: readonly StatutLotRecap[] = ['infructueux', 'a_relancer', 'sans_offre_reguliere', 'sans_offre'];

export interface EntrepriseRelance {
  id: string;
  nom: string;
  siret?: string | null;
  email?: string;
  emails_supplementaires?: string;
}

export interface DestinataireRelance {
  nom: string;
  siret: string;
  /** Entreprise de la consultation rapprochée, s'il y en a une. */
  entrepriseId: string | null;
  emails: string[];
  /** A déjà remis une offre sur ce lot (irrégulière ou partielle : le lot reste à relancer). */
  aRepondu: boolean;
}

export interface LotARelancer {
  lotId: string;
  lot: string;
  statut: StatutLotRecap;
  destinataires: DestinataireRelance[];
}

export interface ContexteRelance {
  lignes: LigneRecapitulatif[];
  listing: TitulaireListing[];
  entreprises: EntrepriseRelance[];
  /** Secteur de la consultation (« LN10 ») : un titulaire d'un autre secteur n'est pas relancé. Vide = tous. */
  secteur?: string | null;
  /** Numéro de lot d'un identifiant de lot (le récapitulatif ne porte que l'intitulé affiché). */
  numeroDuLot: (lotId: string) => string;
}

function entrepriseDe(t: TitulaireListing, entreprises: EntrepriseRelance[]): EntrepriseRelance | null {
  const siret = siretExploitable(t.siret);
  if (siret) {
    const e = entreprises.find(x => siretExploitable(x.siret) === siret);
    if (e) return e;
  }
  const n = normaliserNom(t.entreprise_nom);
  if (!n) return null;
  return entreprises.find(x => {
    const s = siretExploitable(x.siret);
    if (siret && s && s !== siret) return false;
    return normaliserNom(x.nom) === n;
  }) ?? null;
}

/** Titulaires du lot (secteur compris), un seul par entreprise (SIRET, à défaut nom normalisé). */
export function titulairesDuLot(listing: TitulaireListing[], lot: string, secteur?: string | null): TitulaireListing[] {
  const lotN = normaliserLot(lot);
  const secteurN = normaliserSecteur(secteur);
  const vus = new Set<string>();
  const res: TitulaireListing[] = [];
  for (const t of listing) {
    if (normaliserLot(t.lot) !== lotN) continue;
    const ts = normaliserSecteur(t.secteur);
    if (secteurN && ts && ts !== secteurN) continue;
    const cle = siretExploitable(t.siret) || normaliserNom(t.entreprise_nom);
    if (!cle || vus.has(cle)) continue;
    vus.add(cle);
    res.push(t);
  }
  return res;
}

export function lotsARelancer(ctx: ContexteRelance): LotARelancer[] {
  return ctx.lignes
    .filter(l => STATUTS_A_RELANCER.includes(l.statut))
    .map(l => {
      const destinataires = titulairesDuLot(ctx.listing, ctx.numeroDuLot(l.lotId) || l.lot, ctx.secteur).map(t => {
        const e = entrepriseDe(t, ctx.entreprises);
        return {
          nom: t.entreprise_nom,
          siret: siretExploitable(t.siret),
          entrepriseId: e?.id ?? null,
          emails: e ? destinatairesEntreprise(e) : [],
          aRepondu: !!e && l.classement.some(c => c.entrepriseId === e.id),
        };
      });
      return { lotId: l.lotId, lot: l.lot, statut: l.statut, destinataires };
    });
}

export interface BrouillonRelance { objet: string; corps: string }

const MOTIF_PAR_STATUT: Record<StatutLotRecap, string> = {
  infructueux: 'n\u2019a pas pu être attribué (lot déclaré infructueux)',
  a_relancer: 'n\u2019a pas pu être attribué et fait l\u2019objet d\u2019une nouvelle consultation',
  sans_offre_reguliere: 'n\u2019a reçu aucune offre régulière',
  sans_offre: 'n\u2019a reçu aucune offre',
  attribue: 'a été attribué',
  en_cours: 'est en cours d\u2019analyse',
};

/** Brouillon adressé à UN titulaire. Le texte est une base à relire : date de remise et contact restent à compléter. */
export function construireBrouillonRelance(p: { projectName: string; lot: string; statut: StatutLotRecap; dateLimite?: string | null }): BrouillonRelance {
  const corps = [
    'Bonjour,',
    '',
    `Dans le cadre de l\u2019accord-cadre dont vous êtes titulaire, le lot « ${p.lot} » de l\u2019opération « ${p.projectName} » ${MOTIF_PAR_STATUT[p.statut]}.`,
    '',
    `Nous vous sollicitons donc pour une offre sur ce lot${p.dateLimite ? `, à remettre avant le ${p.dateLimite}` : ' (date de remise à préciser)'}. Si vous ne souhaitez pas répondre, merci de nous en informer par retour de message.`,
    '',
    'Nous restons à votre disposition pour tout renseignement.',
    '',
    'Cordialement,',
  ].join('\n');
  return { objet: `${p.projectName} : relance du lot ${p.lot}`, corps };
}
