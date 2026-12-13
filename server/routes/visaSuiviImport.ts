// Import du tableau Excel « Suivi VISA » : aperçu puis écriture.
// L'écran lit le classeur et envoie les feuilles déjà structurées (src/lib/visaImportParser.ts) ;
// le serveur revalide tout, rapproche chaque feuille d'un lot et d'une entreprise de l'affaire,
// regroupe les documents d'un même lot, d'une même entreprise et d'une même date de réception en
// UNE fiche, et n'écrit rien qu'il ne puisse rejouer : fiches et lignes portent une empreinte
// (`import_key`), un second import ne recrée donc rien et ne touche pas aux lignes retouchées.
import type { Express } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import type { FeuilleImportee, LigneImportee } from '../../src/lib/visaImportParser';
import { dateIso, entrepriseKey, estEtat, estType, normaliserIndice, normaliserNumeroLot, normaliserTexte, suiteKey } from '../../src/lib/visaSuivi';

type Row = Record<string, any>;

export interface ImportHelpers {
  chargerAffaire: (projectId: string, tenantId: string) => Promise<Row>;
  creerFiche: (...args: any[]) => Promise<Row>;
  insererLignes: (fiche: Row, entrees: Row[], tenantId: string, cles?: (string | null)[]) => Promise<Row[]>;
  recalculerStatut: (...args: any[]) => Promise<any>;
  lireLigne: (body: Row) => Row;
  gerer: (res: any, e: any, defaut: string) => any;
  Refus: new (status: number, message: string) => Error & { status: number };
}

type PolitiqueSansDate = 'fiche_sans_date' | 'precedente' | 'ignorer';
const POLITIQUES: PolitiqueSansDate[] = ['fiche_sans_date', 'precedente', 'ignorer'];

interface Choix { lot_id?: string; contact_id?: string; entreprise_nom?: string; ignorer?: boolean }

const MAX_FEUILLES = 80;
const MAX_LIGNES_FEUILLE = 3000;

const sha = (s: string) => createHash('sha1').update(s).digest('hex');
const texte = (v: unknown, max: number): string | null => {
  const s = typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v).trim();
  return s ? s.slice(0, max) : null;
};

interface GroupePlan {
  date: string | null;
  cle: string;
  lignes: { source: LigneImportee; entree: Row; cle: string; reprise: boolean }[];
}

interface FeuillePlan {
  feuille: FeuilleImportee;
  statutLot: 'ok' | 'ambigu' | 'absent';
  lot: Row | null;
  candidatsLot: Row[];
  statutEntreprise: 'ok' | 'ambigu' | 'non_rapproche' | 'absente';
  entreprise: { contact_id: string | null; entreprise_nom: string | null; entreprise_key: string | null } | null;
  candidatsEntreprise: { id: string; nom: string }[];
  groupes: GroupePlan[];
  refusees: { ligne: number; designation: string; raison: string }[];
  ignoreeParChoix: boolean;
}

function nomContact(c: Row): string {
  return String(c.company_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || '').trim();
}

/** « 4-1 » et « 4.1 » désignent le même lot dans les tableaux comme dans les fiches. */
function variantesNumero(n: string): string[] {
  const a = normaliserNumeroLot(n);
  return [...new Set([a, a.replace(/-/g, '.')])];
}

export function registerVisaSuiviImportRoutes(
  app: Express,
  { supabaseAdmin, getTenantId }: { supabaseAdmin: any; getTenantId: (userId: string) => Promise<string> },
  h: ImportHelpers,
) {
  const base = '/api/projects/:projectId/visa-suivi/import';

  /** Une feuille envoyée par le client n'est jamais crue sur parole : on reconstruit tout champ par champ. */
  function nettoyerFeuille(brut: any): FeuilleImportee {
    if (!brut || typeof brut !== 'object') throw new h.Refus(400, 'Feuille invalide.');
    const nom = texte(brut.nom, 200);
    if (!nom) throw new h.Refus(400, 'Une feuille sans nom a été envoyée.');
    const lignes: unknown[] = Array.isArray(brut.lignes) ? brut.lignes : [];
    if (lignes.length > MAX_LIGNES_FEUILLE) throw new h.Refus(400, `Feuille « ${nom} » : ${MAX_LIGNES_FEUILLE} lignes au plus.`);
    return {
      nom,
      numeros_lot: (Array.isArray(brut.numeros_lot) ? brut.numeros_lot : []).map((n: unknown) => texte(n, 40)).filter(Boolean) as string[],
      titre_lot: texte(brut.titre_lot, 300),
      entreprise: texte(brut.entreprise, 200),
      date_emission: dateIso(brut.date_emission),
      lignes: lignes.map((l: any, i) => ({
        ligne: Number.isInteger(l?.ligne) ? l.ligne : i + 1,
        type: estType(l?.type) ? l.type : 'dossier_technique',
        designation: texte(l?.designation, 500) ?? '',
        emetteur: texte(l?.emetteur, 300),
        indice: normaliserIndice(l?.indice),
        date_reception: dateIso(l?.date_reception),
        nb_exemplaires: Number.isInteger(l?.nb_exemplaires) ? l.nb_exemplaires : null,
        etat: estEtat(l?.etat) ? l.etat : 'en_attente',
        observations: texte(l?.observations, 4000),
        drapeaux: Array.isArray(l?.drapeaux) ? l.drapeaux.filter((d: unknown) => typeof d === 'string').slice(0, 8) : [],
      })) as LigneImportee[],
      a_fournir: (Array.isArray(brut.a_fournir) ? brut.a_fournir : [])
        .map((a: any) => ({ ligne: Number.isInteger(a?.ligne) ? a.ligne : 0, designation: texte(a?.designation, 500) ?? '' }))
        .filter((a: { designation: string }) => a.designation),
      observations_feuille: (Array.isArray(brut.observations_feuille) ? brut.observations_feuille : []).map((o: unknown) => texte(o, 1000)).filter(Boolean) as string[],
      intertitres_ignores: Number.isInteger(brut.intertitres_ignores) ? brut.intertitres_ignores : 0,
      ...(typeof brut.ignoree === 'string' ? { ignoree: brut.ignoree.slice(0, 300) } : {}),
    } as FeuilleImportee;
  }

  function lireCorps(req: any) {
    const corps = req.body ?? {};
    const feuillesBrutes: unknown[] = Array.isArray(corps.feuilles) ? corps.feuilles : [];
    if (feuillesBrutes.length === 0) throw new h.Refus(400, 'Aucune feuille à importer.');
    if (feuillesBrutes.length > MAX_FEUILLES) throw new h.Refus(400, `${MAX_FEUILLES} feuilles au plus.`);
    const politique: PolitiqueSansDate = POLITIQUES.includes(corps.sans_date) ? corps.sans_date : 'fiche_sans_date';
    const choix: Record<string, Choix> = corps.choix && typeof corps.choix === 'object' ? corps.choix : {};
    return { feuilles: feuillesBrutes.map(nettoyerFeuille), politique, choix };
  }

  /** Regroupe les lignes d'une feuille par date de réception selon la politique des lignes sans date. */
  function grouper(f: FeuilleImportee, politique: PolitiqueSansDate, lot: Row | null, ent: FeuillePlan['entreprise']) {
    const groupes = new Map<string, GroupePlan>();
    const refusees: FeuillePlan['refusees'] = [];
    const occurrences = new Map<string, number>();
    let derniere: string | null = null;
    for (const l of f.lignes) {
      let date = l.date_reception;
      let reprise = false;
      if (date) derniere = date;
      else if (politique === 'precedente' && derniere) { date = derniere; reprise = true; }
      else if (politique === 'ignorer') continue;
      let entree: Row;
      try {
        entree = h.lireLigne({
          type: l.type, designation: l.designation, emetteur: l.emetteur, indice: l.indice,
          date_reception: date, nb_exemplaires: l.nb_exemplaires, etat: l.etat,
          observations: [l.observations, reprise ? 'Date de réception reprise de la ligne précédente.' : null].filter(Boolean).join(' ; ') || null,
        });
      } catch (e: any) {
        refusees.push({ ligne: l.ligne, designation: l.designation, raison: e?.message || 'Ligne refusée.' });
        continue;
      }
      const cleGroupe = date ?? 'sans-date';
      let g = groupes.get(cleGroupe);
      if (!g) {
        g = { date, cle: `imp|${lot?.id ?? '?'}|${ent?.entreprise_key ?? '-'}|${cleGroupe}`, lignes: [] };
        groupes.set(cleGroupe, g);
      }
      const suite = suiteKey({ lotId: lot?.id, entrepriseKey: ent?.entreprise_key ?? '', type: entree.type, designation: entree.designation, emetteur: entree.emetteur });
      const racine = `${g.cle}|${suite}|${entree.indice ?? '-'}`;
      const n = (occurrences.get(racine) ?? 0) + 1;
      occurrences.set(racine, n);
      g.lignes.push({ source: l, entree, cle: `l:${sha(`${racine}|${n}`)}`, reprise });
    }
    const tries = [...groupes.values()].sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'));
    return { groupes: tries, refusees };
  }

  async function planifier(tenantId: string, projectId: string, feuilles: FeuilleImportee[], politique: PolitiqueSansDate, choix: Record<string, Choix>): Promise<FeuillePlan[]> {
    const { data: lotsBruts } = await supabaseAdmin.from('project_lots').select('id, lot_number, lot_title, contact_id')
      .eq('tenant_id', tenantId).eq('project_id', projectId);
    const lots = (lotsBruts ?? []) as Row[];
    const { data: contactsBruts } = await supabaseAdmin.from('contacts')
      .select('id, company_name, first_name, last_name').eq('tenant_id', tenantId);
    const contacts = (contactsBruts ?? []) as Row[];
    const parId = new Map(contacts.map(c => [c.id, c]));

    return feuilles.map((f): FeuillePlan => {
      const c = choix[f.nom] ?? {};
      const ignoreeParChoix = c.ignorer === true;

      // Lot : choix explicite, sinon rapprochement par numéro.
      let candidatsLot: Row[] = [];
      let lot: Row | null = null;
      let statutLot: FeuillePlan['statutLot'] = 'absent';
      if (c.lot_id) {
        lot = lots.find(l => l.id === c.lot_id) ?? null;
        statutLot = lot ? 'ok' : 'absent';
      } else {
        const cherches = new Set(f.numeros_lot.flatMap(variantesNumero));
        candidatsLot = lots.filter(l => variantesNumero(String(l.lot_number ?? '')).some(v => cherches.has(v)));
        if (candidatsLot.length === 1) { lot = candidatsLot[0]; statutLot = 'ok'; }
        else if (candidatsLot.length > 1) statutLot = 'ambigu';
      }
      if (!candidatsLot.length) candidatsLot = lots;

      // Entreprise : choix explicite, sinon rapprochement par le nom, sinon le contact du lot.
      let entreprise: FeuillePlan['entreprise'] = null;
      let statutEntreprise: FeuillePlan['statutEntreprise'] = 'absente';
      let candidatsEntreprise: { id: string; nom: string }[] = [];
      const nomFeuille = texte(c.entreprise_nom, 200) ?? f.entreprise;
      if (c.contact_id && parId.has(c.contact_id)) {
        const ct = parId.get(c.contact_id)!;
        const nom = nomContact(ct) || nomFeuille;
        entreprise = { contact_id: ct.id, entreprise_nom: nom, entreprise_key: entrepriseKey(ct.id, nom) || null };
        statutEntreprise = 'ok';
      } else if (nomFeuille) {
        const cible = normaliserTexte(nomFeuille);
        const exacts = contacts.filter(ct => normaliserTexte(nomContact(ct)) === cible);
        const proches = exacts.length ? exacts : contacts.filter(ct => {
          const n = normaliserTexte(nomContact(ct));
          return n.length >= 4 && cible.length >= 4 && (n.includes(cible) || cible.includes(n));
        });
        const duLot = lot?.contact_id ? proches.find(ct => ct.id === lot!.contact_id) : undefined;
        if (duLot || proches.length === 1) {
          const ct = duLot ?? proches[0];
          const nom = nomContact(ct) || nomFeuille;
          entreprise = { contact_id: ct.id, entreprise_nom: nom, entreprise_key: entrepriseKey(ct.id, nom) || null };
          statutEntreprise = 'ok';
        } else if (proches.length > 1) {
          candidatsEntreprise = proches.slice(0, 10).map(ct => ({ id: ct.id, nom: nomContact(ct) }));
          statutEntreprise = 'ambigu';
        } else {
          // Aucune fiche contact : l'entreprise est figée par son nom, comme l'écran le permet.
          entreprise = { contact_id: null, entreprise_nom: nomFeuille, entreprise_key: entrepriseKey(null, nomFeuille) || null };
          statutEntreprise = 'non_rapproche';
        }
      }

      const { groupes, refusees } = grouper(f, politique, lot, entreprise);
      return { feuille: f, statutLot, lot, candidatsLot, statutEntreprise, entreprise, candidatsEntreprise, groupes, refusees, ignoreeParChoix };
    });
  }

  const complet = (p: FeuillePlan) => !p.feuille.ignoree && !p.ignoreeParChoix && p.lot !== null && p.entreprise !== null
    && (p.statutEntreprise === 'ok' || p.statutEntreprise === 'non_rapproche');

  async function existants(tenantId: string, projectId: string) {
    const { data: fiches } = await supabaseAdmin.from('visas').select('id, import_key')
      .eq('tenant_id', tenantId).eq('project_id', projectId).not('import_key', 'is', null);
    const { data: lignes } = await supabaseAdmin.from('visa_documents').select('import_key')
      .eq('tenant_id', tenantId).eq('project_id', projectId).not('import_key', 'is', null);
    return {
      fiches: new Map<string, string>(((fiches ?? []) as Row[]).map(f => [f.import_key, f.id])),
      lignes: new Set<string>(((lignes ?? []) as Row[]).map(l => l.import_key)),
    };
  }

  app.post(`${base}/preview`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      await h.chargerAffaire(projectId, tenantId);
      const { feuilles, politique, choix } = lireCorps(req);
      const plans = await planifier(tenantId, projectId, feuilles, politique, choix);
      const deja = await existants(tenantId, projectId);
      res.json({
        sans_date: politique,
        feuilles: plans.map(p => ({
          nom: p.feuille.nom,
          ignoree: p.feuille.ignoree ?? (p.ignoreeParChoix ? 'Feuille ignorée à votre demande.' : null),
          prete: complet(p),
          lot: {
            statut: p.statutLot, lot_id: p.lot?.id ?? null, numeros: p.feuille.numeros_lot, titre: p.feuille.titre_lot,
            candidats: p.candidatsLot.slice(0, 60).map(l => ({ id: l.id, numero: l.lot_number, titre: l.lot_title })),
          },
          entreprise: {
            statut: p.statutEntreprise, nom: p.entreprise?.entreprise_nom ?? p.feuille.entreprise,
            contact_id: p.entreprise?.contact_id ?? null, candidats: p.candidatsEntreprise,
          },
          fiches: p.groupes.map(g => ({
            date: g.date, nb_lignes: g.lignes.length,
            existe: deja.fiches.has(g.cle),
            nb_nouvelles: g.lignes.filter(l => !deja.lignes.has(l.cle)).length,
          })),
          a_valider: p.groupes.flatMap(g => g.lignes)
            .filter(l => l.source.drapeaux.length > 0 || l.reprise)
            .map(l => ({ ligne: l.source.ligne, designation: l.source.designation, drapeaux: l.source.drapeaux, date_retenue: l.entree.date_reception ?? null, reprise: l.reprise })),
          refusees: p.refusees,
          a_fournir: p.feuille.a_fournir.length,
          observations_feuille: p.feuille.observations_feuille.length,
          intertitres_ignores: p.feuille.intertitres_ignores,
        })),
      });
    } catch (e) { h.gerer(res, e, 'Failed to preview visa import'); }
  });

  app.post(`${base}/commit`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      await h.chargerAffaire(projectId, tenantId);
      const { feuilles, politique, choix } = lireCorps(req);
      const plans = await planifier(tenantId, projectId, feuilles, politique, choix);
      const deja = await existants(tenantId, projectId);

      const bilan = { fiches_creees: 0, fiches_existantes: 0, lignes_creees: 0, lignes_deja_importees: 0, a_fournir_crees: 0 };
      const feuillesBilan: Row[] = [];
      for (const p of plans) {
        if (!complet(p)) {
          feuillesBilan.push({ nom: p.feuille.nom, importee: false, raison: p.feuille.ignoree ?? (p.ignoreeParChoix ? 'Ignorée à votre demande.' : 'Lot ou entreprise à compléter.') });
          continue;
        }
        try {
          let fichesCreees = 0, lignesCreees = 0;
          for (const g of p.groupes) {
            let ficheId = deja.fiches.get(g.cle);
            let fiche: Row;
            if (ficheId) {
              bilan.fiches_existantes += 1;
              const { data } = await supabaseAdmin.from('visas').select('*')
                .eq('id', ficheId).eq('tenant_id', tenantId).maybeSingle();
              fiche = data ?? { id: ficheId, project_id: projectId, lot_id: p.lot!.id, entreprise_key: p.entreprise!.entreprise_key };
            } else {
              fiche = await h.creerFiche(tenantId, projectId, p.lot!, p.entreprise!, {
                date_reception: g.date, import_key: g.cle,
                title: g.date ? undefined : `VISA lot ${p.lot!.lot_number} - ${p.entreprise!.entreprise_nom} - sans date de réception`,
              });
              ficheId = fiche.id;
              deja.fiches.set(g.cle, fiche.id);
              bilan.fiches_creees += 1; fichesCreees += 1;
            }
            const nouvelles = g.lignes.filter(l => !deja.lignes.has(l.cle));
            bilan.lignes_deja_importees += g.lignes.length - nouvelles.length;
            if (nouvelles.length) {
              await h.insererLignes(fiche, nouvelles.map(l => l.entree), tenantId, nouvelles.map(l => l.cle));
              nouvelles.forEach(l => deja.lignes.add(l.cle));
              bilan.lignes_creees += nouvelles.length; lignesCreees += nouvelles.length;
              await h.recalculerStatut(fiche, tenantId);
            }
          }
          // Documents à fournir : jamais deux fois la même désignation pour un lot.
          if (p.feuille.a_fournir.length) {
            const { data: presents } = await supabaseAdmin.from('visa_a_fournir').select('designation, position')
              .eq('tenant_id', tenantId).eq('project_id', projectId).eq('lot_id', p.lot!.id);
            const vus = new Set(((presents ?? []) as Row[]).map(r => normaliserTexte(r.designation)));
            let position = ((presents ?? []) as Row[]).reduce((m, r) => Math.max(m, Number(r.position ?? 0)), -1) + 1;
            for (const a of p.feuille.a_fournir) {
              const cle = normaliserTexte(a.designation);
              if (!cle || vus.has(cle)) continue;
              vus.add(cle);
              const { error } = await supabaseAdmin.from('visa_a_fournir').insert({
                id: randomUUID(), tenant_id: tenantId, project_id: projectId, lot_id: p.lot!.id,
                designation: a.designation, type: 'dossier_technique', position: position++,
              });
              if (error) throw error;
              bilan.a_fournir_crees += 1;
            }
          }
          feuillesBilan.push({ nom: p.feuille.nom, importee: true, fiches_creees: fichesCreees, lignes_creees: lignesCreees, refusees: p.refusees.length });
        } catch (e: any) {
          console.error('[visaSuiviImport]', p.feuille.nom, e);
          feuillesBilan.push({ nom: p.feuille.nom, importee: false, raison: e instanceof h.Refus ? e.message : "Erreur d'écriture : relancez l'import, rien ne sera dupliqué." });
        }
      }
      res.json({ ...bilan, feuilles: feuillesBilan });
    } catch (e) { h.gerer(res, e, 'Failed to import visa tracking'); }
  });
}
