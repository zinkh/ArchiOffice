import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildAgentTools, executeAgentAction } from '../packages/archioffice-agents/src/server/tools';
import { capabilitiesFromAgent } from '../packages/archioffice-agents/src/types';

const NO_CAPS = { action_scopes: [] as string[], web_fetch_enabled: false, mail_enabled: false, mail_send_enabled: false, geo_enabled: false, docs_read_enabled: false };
const auth = { authorization: 'Bearer x' };
const caps = (scopes: string[]) => capabilitiesFromAgent({ ...NO_CAPS, action_scopes: scopes });
type Handler = (url: string, method: string, body: any) => any;

const stub = (routes: Record<string, any | Handler>) => {
  const mock = vi.fn(async (url: string, init?: any) => {
    const method = init?.method || 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const key = Object.keys(routes).find(k => { const [m, ...p] = k.split(' '); return m === method && url.includes(p.join(' ')); });
    const r = key ? routes[key] : [];
    return { ok: true, status: 200, json: async () => (typeof r === 'function' ? r(url, method, body) : r) };
  });
  vi.stubGlobal('fetch', mock);
  return mock;
};
const sent = (m: ReturnType<typeof stub>, method: string, part: string) =>
  m.mock.calls.filter(c => (c[1]?.method || 'GET') === method && c[0].includes(part)).map(c => (typeof c[1]?.body === 'string' ? JSON.parse(c[1].body) : undefined));
const run = (scopes: string[], name: string, args: any) => executeAgentAction('http://localhost', auth, caps(scopes), { name, args }) as Promise<{ response: any }>;

describe('outils métier : situations, notices, consultation, facture, agenda', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('sont proposés selon le périmètre', () => {
    const names = (s: string[]) => buildAgentTools(caps(s)).map(t => t.name);
    expect(names(['marches_entreprises'])).toContain('manage_situations');
    expect(names(['projects'])).toEqual(expect.arrayContaining(['manage_project_notices', 'manage_consultation']));
    expect(names(['invoices'])).toContain('create_invoice_from_note');
    expect(names(['meetings'])).toContain('manage_calendar');
    expect(names(['contacts'])).not.toEqual(expect.arrayContaining(['manage_situations']));
  });

  describe('accords-cadres', () => {
    const accords = [
      { id: 'ac1', type_marche: 'accord_cadre', entreprise_nom: 'Dupont SARL', lot_numero: '02', mode_execution: 'marches_subsequents', montant_maxi_ht: 1000, statut_signature: 'signe', offre_snapshot: { prix: { a1: 45 } } },
      { id: 'ac2', type_marche: 'accord_cadre', accord_cadre_groupe_id: 'ac1', entreprise_nom: 'Martin SAS', lot_numero: '02', statut_signature: 'signe', offre_snapshot: { prix: { a1: 48 } } },
    ];
    const suivi = { accordCadre: accords[0], titulaires: accords, subsequents: [{ id: 's1', numero_subsequent: 1, entreprise_nom: 'Dupont SARL', montant_ht: 450 }], consommation: { cumulHT: 450, resteMaxiHT: 550, statut: 'normal' } };

    it('est proposé avec le périmètre des marchés', () => {
      expect(buildAgentTools(caps(['marches_entreprises'])).map(t => t.name)).toContain('manage_accord_cadre');
    });

    it('liste le plafond partagé et les titulaires', async () => {
      stub({ 'GET /api/marches-entreprises/p1': accords, 'GET /api/marches-entreprises/ac1/subsequents': suivi });
      const r = await run(['marches_entreprises'], 'manage_accord_cadre', { project_id: 'p1', action: 'list' });
      expect(r.response.accords_cadres).toHaveLength(1);
      expect(r.response.accords_cadres[0]).toMatchObject({ maximum_ht: 1000, consomme_ht: 450, reste_ht: 550 });
      expect(r.response.accords_cadres[0].titulaires).toHaveLength(2);
    });

    it('émet un subséquent en deux temps, aux prix du bordereau', async () => {
      const m = stub({ 'GET /api/marches-entreprises/p1': accords, 'GET /api/marches-entreprises/ac1/subsequents': suivi, 'POST /api/marches-entreprises/ac1/subsequents': { id: 's2', numero_subsequent: 2, montant_ht: 90 } });
      const args = { project_id: 'p1', action: 'emit', marche: 'dupont sarl', objet: 'Salle B', lignes: [{ article_id: 'a1', designation: 'Carrelage', unite: 'm²', quantite: 2 }] };
      const first = await run(['marches_entreprises'], 'manage_accord_cadre', args);
      expect(first.response).toMatchObject({ needs_confirmation: true, concerne: { montant_ht: 90, reste_disponible_ht: 550 } });
      expect(sent(m, 'POST', '/subsequents')).toHaveLength(0);
      const ok = await run(['marches_entreprises'], 'manage_accord_cadre', { ...args, confirm: true });
      expect(ok.response.success).toBe(true);
      expect(sent(m, 'POST', '/subsequents')[0].lignes[0]).toMatchObject({ articleId: 'a1', prixUnitaire: 45 });
    });

    it('attribue une remise en concurrence après confirmation', async () => {
      const m = stub({ 'GET /api/marches-entreprises/p1': accords, 'POST /api/accord-cadre-consultations/c1/attribuer': { subsequent: { id: 's3', numero_subsequent: 3, montant_ht: 500 } } });
      const args = { project_id: 'p1', action: 'consult_award', consultation_id: 'c1', marche: 'martin sas' };
      expect((await run(['marches_entreprises'], 'manage_accord_cadre', args)).response.needs_confirmation).toBe(true);
      expect(sent(m, 'POST', '/attribuer')).toHaveLength(0);
      const ok = await run(['marches_entreprises'], 'manage_accord_cadre', { ...args, confirm: true });
      expect(ok.response.subsequent).toMatchObject({ numero: 3 });
      expect(sent(m, 'POST', '/attribuer')[0]).toMatchObject({ marche_id: 'ac2' });
    });
  });

  describe('situations', () => {
    const marches = [{ id: 'mk1', entreprise_nom: 'SARL Martin', lot_numero: '02', lot_titre: 'GROS OEUVRE', montant_ht: 100000 }];
    const situations = [{ id: 's1', marche_id: 'mk1', numero_situation: 1, etat: 'Validée', montant_presente_ht: 30000, montant_admis_ht: 28000, mode_saisie: 'simple' }];

    it('liste le cumul admis et la période', async () => {
      stub({ 'GET /api/marches-entreprises/p1': marches, 'GET /api/situations/p1': [...situations, { id: 's2', marche_id: 'mk1', numero_situation: 2, etat: 'Brouillon', montant_presente_ht: 50000 }] });
      const r = await run(['marches_entreprises'], 'manage_situations', { project_id: 'p1', action: 'list' });
      const rows = r.response.marches[0].situations;
      expect(rows[0]).toMatchObject({ cumul_admis_ht: 28000, periode_ht: 28000, etat: 'Certificat établi' });
      expect(rows[1]).toMatchObject({ cumul_admis_ht: 50000, periode_ht: 22000 });
    });

    it('ajoute une situation par le nom de l\'entreprise et refuse un cumul qui recule', async () => {
      const m = stub({ 'GET /api/marches-entreprises/p1': marches, 'GET /api/situations/p1': situations, 'POST /api/situations': { id: 's2', numero_situation: 2 } });
      const low = await run(['marches_entreprises'], 'manage_situations', { project_id: 'p1', action: 'add', marche: 'sarl martin', montant_presente_ht: 20000 });
      expect(low.response.error).toContain('inférieur');
      const ok = await run(['marches_entreprises'], 'manage_situations', { project_id: 'p1', action: 'add', marche: 'sarl martin', montant_presente_ht: '45 000,50', reference_entreprise: 'SIT-2' });
      expect(ok.response.success).toBe(true);
      expect(sent(m, 'POST', '/api/situations')).toEqual([{ project_id: 'p1', marche_id: 'mk1', montant_presente_ht: 45000.5, reference_entreprise: 'SIT-2' }]);
    });

    it('verrouille une situation certifiée, la certifie et la rouvre en deux temps', async () => {
      const m = stub({ 'GET /api/marches-entreprises/p1': marches, 'GET /api/situations/p1': [situations[0], { id: 's2', marche_id: 'mk1', numero_situation: 2, etat: 'Brouillon', montant_presente_ht: 50000 }], 'PUT /api/situations/': { id: 'x' } });
      const locked = await run(['marches_entreprises'], 'manage_situations', { project_id: 'p1', action: 'update', id: 's1', montant_admis_ht: 1 });
      expect(locked.response.error).toContain('verrouillés');
      const cert = await run(['marches_entreprises'], 'manage_situations', { project_id: 'p1', action: 'certify', marche: 'SARL Martin', numero: 2, date_certificat: '2026-10-12' });
      expect(cert.response.success).toBe(true);
      expect(sent(m, 'PUT', '/api/situations/s2')).toEqual([{ etat: 'Validée', date_certificat: '2026-10-12' }]);
      const first = await run(['marches_entreprises'], 'manage_situations', { project_id: 'p1', action: 'reopen', id: 's1' });
      expect(first.response.needs_confirmation).toBe(true);
      await run(['marches_entreprises'], 'manage_situations', { project_id: 'p1', action: 'reopen', id: 's1', confirm: true });
      expect(sent(m, 'PUT', '/api/situations/s1')).toEqual([{ etat: 'Brouillon', date_certificat: null }]);
    });

    it('ne calcule ni n\'émet de certificat de paiement', () => {
      const t = buildAgentTools(caps(['marches_entreprises'])).find(x => x.name === 'manage_situations')!;
      expect(t.description).toContain('ne les calcule pas');
    });
  });

  describe('notices', () => {
    it('lit puis remplace une notice seulement après confirmation', async () => {
      const m = stub({
        'GET /notices': [{ kind: 'security', phase: 'PC', status: 'redige', content: 'Ancien', instructions: '' }],
        'PUT /notices/security/PC': (_u: string, _m: string, b: any) => ({ kind: 'security', phase: 'PC', status: 'redige', content: b.content }),
      });
      const read = await run(['projects'], 'manage_project_notices', { project_id: 'p1', action: 'read', kind: 'security', phase: 'PC' });
      expect(read.response.contenu).toBe('Ancien');
      expect(read.response.note).toContain('à vérifier');
      const first = await run(['projects'], 'manage_project_notices', { project_id: 'p1', action: 'write', kind: 'security', phase: 'PC', content: 'Nouveau' });
      expect(first.response.needs_confirmation).toBe(true);
      expect(m.mock.calls.some(c => c[1]?.method === 'PUT')).toBe(false);
      await run(['projects'], 'manage_project_notices', { project_id: 'p1', action: 'write', kind: 'security', phase: 'PC', content: 'Nouveau', confirm: true });
      expect(sent(m, 'PUT', '/notices/security/PC')[0]).toMatchObject({ content: 'Nouveau' });
    });

    it('valide le type et la phase', async () => {
      stub({ 'GET /notices': [] });
      expect((await run(['projects'], 'manage_project_notices', { project_id: 'p1', action: 'read', kind: 'x', phase: 'PC' })).response.error).toContain('kind');
      expect((await run(['projects'], 'manage_project_notices', { project_id: 'p1', action: 'read', kind: 'security', phase: 'ZZ' })).response.error).toContain('phase');
    });
  });

  describe('consultation ACT', () => {
    const lots = [{ id: 'l1', lot_number: '01', lot_title: 'GO' }, { id: 'l2', lot_number: '02', lot_title: 'CHARPENTE' }];
    const act = { consultation: { entreprises: [{ id: 'e1', nom: 'Dupont SARL', contact_id: 'c1', lots_ids: ['l1'], envoyer_dce: true }], offres: [{ id: 'o1' }] } };

    it('ajoute une entreprise, complète les lots d\'une déjà consultée et garde le reste de la consultation', async () => {
      const m = stub({
        'GET /api/projects/p1/act': act, 'GET /api/projects/p1/lots': lots,
        'GET /api/contacts': [{ id: 'c1', company_name: 'Dupont SARL' }, { id: 'c2', company_name: 'Martin Charpente', email: 'm@x.fr' }],
        'PUT /api/projects/p1/act': { id: 'a' },
      });
      const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'add', entreprises: [{ nom: 'Martin Charpente', lots: ['02'] }, { contact_id: 'c1', lots: ['02'] }] });
      expect(r.response.ajoutees).toHaveLength(2);
      const [put] = sent(m, 'PUT', '/act');
      expect(put.consultation.offres).toEqual([{ id: 'o1' }]);
      expect(put.consultation.entreprises[0].lots_ids).toEqual(['l1', 'l2']);
      expect(put.consultation.entreprises[1]).toMatchObject({ nom: 'Martin Charpente', contact_id: 'c2', lots_ids: ['l2'], envoyer_dce: true });
      expect(r.response.couverture_par_lot.every((c: any) => c.a_etoffer)).toBe(true);
    });

    it('enregistre une relance et déduit le statut, refuse un lot inconnu', async () => {
      const m = stub({ 'GET /api/projects/p1/act': act, 'GET /api/projects/p1/lots': lots, 'PUT /api/projects/p1/act': { id: 'a' } });
      const bad = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'update', entreprises: [{ entreprise: 'Dupont SARL', lots: ['99'] }] });
      expect(bad.response.error).toBeDefined();
      const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'update', entreprises: [{ entreprise: 'dupont sarl', dce_transmis_le: '2026-10-01', relance_le: '2026-10-05' }] });
      expect(r.response.entreprises[0].statut).toBe('À relancer');
      expect(sent(m, 'PUT', '/act')[0].consultation.entreprises[0]).toMatchObject({ dce_transmis_le: '2026-10-01', relance_le: '2026-10-05' });
    });

    describe('lecture-modification-réécriture : jamais sur une lecture échouée', () => {
      const stubStatut = (statut: number, actBody: any = {}) => {
        const mock = vi.fn(async (url: string, init?: any) => {
          const method = init?.method || 'GET';
          if (method === 'GET' && url.includes('/act')) return { ok: statut < 400, status: statut, json: async () => actBody };
          if (method === 'GET' && url.includes('/lots')) return { ok: true, status: 200, json: async () => lots };
          return { ok: true, status: 200, json: async () => ({ id: 'a' }) };
        });
        vi.stubGlobal('fetch', mock);
        return mock;
      };
      const ajout = { project_id: 'p1', action: 'add', entreprises: [{ nom: 'Martin Charpente', lots: ['02'] }] };
      const aucunPut = (m: ReturnType<typeof stubStatut>) => expect(m.mock.calls.some(c => c[1]?.method === 'PUT')).toBe(false);

      it.each([[500, /CONSULTATION_READ_FAILED/], [403, /Accès refusé/], [404, /introuvable/]])('lecture en %i : aucune écriture, motif distinct', async (statut, motif) => {
        const m = stubStatut(statut);
        const r = await run(['projects'], 'manage_consultation', ajout);
        expect(JSON.stringify(r.response)).toMatch(motif);
        aucunPut(m);
      });

      it('refuse de réécrire une consultation illisible (chaîne JSON invalide)', async () => {
        const m = stubStatut(200, { consultation: '{pas du json', updated_at: '2026-12-10T10:00:00.000Z' });
        const r = await run(['projects'], 'manage_consultation', ajout);
        expect(JSON.stringify(r.response)).toMatch(/illisible/);
        aucunPut(m);
      });

      it('lit une consultation stockée en chaîne JSON sans la traiter comme vide', async () => {
        const m = stubStatut(200, { consultation: JSON.stringify({ offres: [{ id: 'o1' }], entreprises: [] }), updated_at: '2026-12-10T10:00:00.000Z' });
        await run(['projects'], 'manage_consultation', ajout);
        expect(sent(m as any, 'PUT', '/act')[0].consultation.offres).toEqual([{ id: 'o1' }]);
      });

      it('envoie base_updated_at (écriture conditionnelle)', async () => {
        const m = stubStatut(200, { consultation: { entreprises: [], offres: [{ id: 'o1' }] }, updated_at: '2026-12-10T10:00:00.000Z' });
        await run(['projects'], 'manage_consultation', ajout);
        expect(sent(m as any, 'PUT', '/act')[0].base_updated_at).toBe('2026-12-10T10:00:00.000Z');
      });

      it('une consultation absente (null) reste une première ouverture légitime', async () => {
        const m = stubStatut(200, null);
        await run(['projects'], 'manage_consultation', ajout);
        expect(sent(m as any, 'PUT', '/act')).toHaveLength(1);
      });
    });

    it('retire en deux temps', async () => {
      const m = stub({ 'GET /api/projects/p1/act': act, 'GET /api/projects/p1/lots': lots, 'PUT /api/projects/p1/act': { id: 'a' } });
      const first = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'remove', entreprises: [{ entreprise: 'Dupont SARL' }] });
      expect(first.response.needs_confirmation).toBe(true);
      expect(m.mock.calls.some(c => c[1]?.method === 'PUT')).toBe(false);
      await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'remove', entreprises: [{ entreprise: 'Dupont SARL' }], confirm: true });
      expect(sent(m, 'PUT', '/act')[0].consultation.entreprises).toEqual([]);
    });

    describe('offres reçues', () => {
      const actOffres = {
        consultation: {
          entreprises: [{ id: 'e1', nom: 'Dupont SARL', contact_id: 'c1', lots_ids: ['l1'] }, { id: 'e2', nom: 'Martin SAS', lots_ids: ['l2'] }],
          offres: [{ id: 'o1', lot_id: 'l1', entreprise_id: 'e1', montant_base: 1000, mode_saisie: 'total', conforme: true, note_technique: 0 }, { id: 'o2', lot_id: 'l2', entreprise_id: 'e2', montant_base: 5000, mode_saisie: 'postes', conforme: true, note_technique: 0 }],
          estimation: 'gardée',
        },
      };
      const routes = { 'GET /api/projects/p1/act': actOffres, 'GET /api/projects/p1/lots': lots, 'PUT /api/projects/p1/act': { id: 'a' } };

      describe('analyse des offres', () => {
        const grilleAct = {
          consultation: {
            ...actOffres.consultation,
            criteres: [{ id: 'prix', nom: 'Prix', poids: 60 }, { id: 'meth', nom: 'Méthodologie', poids: 40, points_max: 5 }],
            offres: [
              { id: 'o1', lot_id: 'l1', entreprise_id: 'e1', montant_base: 1000, mode_saisie: 'total', conforme: true },
              { id: 'o3', lot_id: 'l1', entreprise_id: 'e2', montant_base: 1250, mode_saisie: 'total', conforme: true, notes_criteres: { meth: 5 } },
            ],
          },
        };
        const r2 = { ...routes, 'GET /api/projects/p1/act': grilleAct };

        it('enregistre les points par critère (identifiant ou nom) et les commentaires', async () => {
          const m = stub(r2);
          const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', notes_criteres: { 'méthodologie': 4 }, analyse_financiere: 'Poste 1.5.1 élevé', pistes_economie: '- Portail manuel' }] });
          expect(r.response.success).toBe(true);
          const o = sent(m, 'PUT', '/act')[0].consultation.offres.find((x: any) => x.id === 'o1');
          expect(o).toMatchObject({ notes_criteres: { meth: 4 }, analyse_financiere: 'Poste 1.5.1 élevé', pistes_economie: '- Portail manuel', montant_base: 1000 });
        });

        it('refuse un critère inconnu, le prix, la valeur technique et des points hors barème', async () => {
          const m = stub(r2);
          for (const notes of [{ zzz: 3 }, { prix: 3 }, { meth: 9 }, { tech: 50 }]) {
            const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', notes_criteres: notes }] });
            expect(r.response.error).toBeDefined();
          }
          expect(m.mock.calls.some(c => c[1]?.method === 'PUT')).toBe(false);
        });

        it('rend les notes calculées et le rang', async () => {
          stub(r2);
          const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'list_offres', lot: '01' });
          const [dupont, martin] = r.response.offres;
          // Dupont : prix 60, méthodologie 0 = 60 ; Martin : prix 48, méthodologie 40 = 88
          expect(dupont.notes).toMatchObject({ prix: 60, total: 60, rang: 2 });
          expect(martin.notes).toMatchObject({ prix: 48, total: 88, rang: 1 });
          expect(martin.notes.criteres[0]).toMatchObject({ id: 'meth', points: 5, sur: 5, note: 40 });
        });

        it("set_analyse_lot garde les autres lots et refuse une proposition inconnue", async () => {
          const m = stub({ ...r2, 'GET /api/projects/p1/act': { consultation: { ...grilleAct.consultation, analyses_lots: { l2: { negociations: 'à garder' } } } } });
          const bad = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_analyse_lot', analyses: [{ lot: '01', proposition_moe: 'peut-être' }] });
          expect(bad.response.error).toBeDefined();
          const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_analyse_lot', analyses: [{ lot: '01', proposition_moe: 'negociation', negociations: 'Confirmer les prix' }] });
          expect(r.response.success).toBe(true);
          expect(sent(m, 'PUT', '/act')[0].consultation.analyses_lots).toEqual({ l2: { negociations: 'à garder' }, l1: { proposition_moe: 'negociation', negociations: 'Confirmer les prix' } });
        });

        it("set_objet écrit marche.objet sans toucher au reste du marché", async () => {
          const m = stub({ ...r2, 'GET /api/projects/p1/act': { consultation: { ...grilleAct.consultation, marche: { moa_nom: 'Mairie' } } } });
          await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_objet', objet: 'Construction d\'une école' });
          expect(sent(m, 'PUT', '/act')[0].consultation.marche).toEqual({ moa_nom: 'Mairie', objet: 'Construction d\'une école' });
          stub({ ...r2, 'GET /api/projects/p1/act': { consultation: { ...grilleAct.consultation, marche: { objet: 'X' } } } });
          const l = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'list' });
          expect(l.response.objet).toBe('X');
          expect(l.response.criteres[1]).toMatchObject({ id: 'meth', bareme: 5 });
        });
      });

      it('liste les offres par lot et par entreprise, avec filtre', async () => {
        stub(routes);
        const all = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'list_offres' });
        expect(all.response.offres).toHaveLength(2);
        expect(all.response.offres[0]).toMatchObject({ lot: '01', entreprise: 'Dupont SARL', montant_base_ht: 1000, mode_saisie: 'total' });
        const one = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'list_offres', lot: '02' });
        expect(one.response.offres).toHaveLength(1);
      });

      it('crée et modifie un total HT sans toucher au reste de la consultation', async () => {
        const m = stub(routes);
        const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'dupont sarl', montant_base_ht: '1 250,50', conforme: false, motif_non_conformite: 'hors délai' }] });
        expect(r.response.success).toBe(true);
        const [put] = sent(m, 'PUT', '/act');
        expect(put.consultation.estimation).toBe('gardée');
        expect(put.consultation.offres.find((o: any) => o.id === 'o1')).toMatchObject({ montant_base: 1250.5, mode_saisie: 'total', conforme: false, motif_nc: 'hors délai' });
      });

      it('crée une offre absente pour une entreprise déjà consultée', async () => {
        const m = stub({ ...routes, 'GET /api/projects/p1/act': { consultation: { ...actOffres.consultation, offres: [] } } });
        await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', montant_base_ht: 800 }] });
        const [put] = sent(m, 'PUT', '/act');
        expect(put.consultation.offres[0]).toMatchObject({ lot_id: 'l1', entreprise_id: 'e1', montant_base: 800, mode_saisie: 'total', conforme: true });
        expect(put.consultation.entreprises).toHaveLength(2);
      });

      it("ajoute le lot à une entreprise déjà consultée sur un autre lot", async () => {
        const m = stub(routes);
        const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '02', entreprise: 'Dupont SARL', montant_base_ht: 700 }] });
        expect(r.response.lots_ajoutes_aux_entreprises).toEqual([{ entreprise: 'Dupont SARL', lot: '02' }]);
        expect(r.response.entreprises_ajoutees_a_la_consultation).toBeUndefined();
        const [put] = sent(m, 'PUT', '/act');
        expect(put.consultation.entreprises.find((e: any) => e.id === 'e1').lots_ids).toEqual(['l1', 'l2']);
        expect(put.consultation.offres.find((o: any) => o.lot_id === 'l2' && o.entreprise_id === 'e1')).toMatchObject({ montant_base: 700 });
      });

      it("ajoute à la consultation une entreprise qui n'y figure pas, liée à sa fiche contact, sans DCE à envoyer", async () => {
        const m = stub({ ...routes, 'GET /api/contacts': [{ id: 'c9', company_name: 'Durand Couverture' }] });
        const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '02', entreprise: 'Durand Couverture', montant_base_ht: 9000 }] });
        expect(r.response.entreprises_ajoutees_a_la_consultation).toEqual([{ nom: 'Durand Couverture', contact_id: 'c9' }]);
        const [put] = sent(m, 'PUT', '/act');
        const durand = put.consultation.entreprises.find((e: any) => e.nom === 'Durand Couverture');
        expect(durand).toMatchObject({ contact_id: 'c9', lots_ids: ['l2'], envoyer_dce: false });
        expect(put.consultation.offres.find((o: any) => o.entreprise_id === durand.id)).toMatchObject({ lot_id: 'l2', montant_base: 9000, mode_saisie: 'total' });
        expect(put.consultation.entreprises).toHaveLength(3);
      });

      it("pose offre_recue_le à aujourd'hui, sans écraser une date existante, et accepte une date donnée", async () => {
        const aujourdhui = new Date().toISOString().slice(0, 10);
        const m = stub({ ...routes, 'GET /api/contacts': [{ id: 'c9', company_name: 'Durand Couverture' }] });
        const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '02', entreprise: 'Durand Couverture', montant_base_ht: 9000 }, { lot: '01', entreprise: 'Dupont SARL', montant_base_ht: 900 }] });
        const ents = sent(m, 'PUT', '/act')[0].consultation.entreprises;
        expect(ents.find((e: any) => e.nom === 'Durand Couverture').offre_recue_le).toBe(aujourdhui);
        expect(ents.find((e: any) => e.id === 'e1').offre_recue_le).toBe(aujourdhui);
        expect(r.response.offre_recue_le_posee).toHaveLength(2);

        const m2 = stub({ ...routes, 'GET /api/projects/p1/act': { consultation: { ...actOffres.consultation, entreprises: [{ ...actOffres.consultation.entreprises[0], offre_recue_le: '2026-10-01' }, actOffres.consultation.entreprises[1]] } } });
        await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', montant_base_ht: 950 }] });
        expect(sent(m2, 'PUT', '/act')[0].consultation.entreprises[0].offre_recue_le).toBe('2026-10-01');
        await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', montant_base_ht: 960, offre_recue_le: '2026-11-12' }] });
        expect(sent(m2, 'PUT', '/act')[1].consultation.entreprises[0].offre_recue_le).toBe('2026-11-12');
        const bad = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', montant_base_ht: 970, offre_recue_le: '12/11/2026' }] });
        expect(bad.response.error).toBeDefined();
      });

      it('marque une offre partielle avec son périmètre, et le retire quand elle ne l\'est plus', async () => {
        const m = stub(routes);
        const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', montant_base_ht: 1000, partielle: true, perimetre: 'Chape liquide uniquement' }] });
        expect(r.response.success).toBe(true);
        expect(sent(m, 'PUT', '/act')[0].consultation.offres.find((o: any) => o.id === 'o1')).toMatchObject({ partielle: true, perimetre: 'Chape liquide uniquement', montant_base: 1000 });
        expect(r.response.offres.find((o: any) => o.entreprise === 'Dupont SARL')).toMatchObject({ partielle: true, perimetre: 'Chape liquide uniquement' });

        const partielle = { consultation: { ...actOffres.consultation, offres: [{ ...actOffres.consultation.offres[0], partielle: true, perimetre: 'Chape' }, actOffres.consultation.offres[1]] } };
        const m2 = stub({ ...routes, 'GET /api/projects/p1/act': partielle });
        await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', partielle: false }] });
        expect(sent(m2, 'PUT', '/act')[0].consultation.offres.find((o: any) => o.id === 'o1')).toMatchObject({ partielle: false, perimetre: '' });
        const liste = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'list_offres' });
        expect(liste.response.offres[0]).toMatchObject({ partielle: true, perimetre: 'Chape' });
      });

      it("n'ajoute pas l'entreprise quand la saisie est refusée", async () => {
        const m = stub({ ...routes, 'GET /api/contacts': [{ id: 'c9', company_name: 'Durand Couverture' }] });
        const r = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '02', entreprise: 'Durand Couverture', montant_base_ht: -1 }] });
        expect(r.response.error).toBeDefined();
        expect(sent(m, 'PUT', '/act')).toHaveLength(0);
      });

      it('refuse un montant invalide et ne réécrit pas une valeur identique', async () => {
        const avecDate = { consultation: { ...actOffres.consultation, entreprises: [{ ...actOffres.consultation.entreprises[0], offre_recue_le: '2026-10-01' }, actOffres.consultation.entreprises[1]] } };
        const m = stub({ ...routes, 'GET /api/projects/p1/act': avecDate });
        const bad = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', montant_base_ht: -5 }] });
        expect(bad.response.error).toBeDefined();
        const same = await run(['projects'], 'manage_consultation', { project_id: 'p1', action: 'set_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL', montant_base_ht: 1000 }] });
        expect(same.response.error).toBeDefined();
        expect(sent(m, 'PUT', '/act')).toHaveLength(0);
      });

      it('demande confirmation avant de remplacer un total calculé poste par poste', async () => {
        const m = stub(routes);
        const args = { project_id: 'p1', action: 'set_offre', offres: [{ lot: '02', entreprise: 'Martin SAS', montant_base_ht: 4000 }] };
        const first = await run(['projects'], 'manage_consultation', args);
        expect(first.response.needs_confirmation).toBe(true);
        expect(first.response.concerne[0]).toMatchObject({ total_calcule_actuel: 5000, nouveau_total: 4000 });
        expect(sent(m, 'PUT', '/act')).toHaveLength(0);
        await run(['projects'], 'manage_consultation', { ...args, confirm: true });
        expect(sent(m, 'PUT', '/act')[0].consultation.offres.find((o: any) => o.id === 'o2')).toMatchObject({ montant_base: 4000, mode_saisie: 'total' });
      });

      it('retire une offre en deux temps', async () => {
        const m = stub(routes);
        const args = { project_id: 'p1', action: 'remove_offre', offres: [{ lot: '01', entreprise: 'Dupont SARL' }] };
        expect((await run(['projects'], 'manage_consultation', args)).response.needs_confirmation).toBe(true);
        expect(sent(m, 'PUT', '/act')).toHaveLength(0);
        await run(['projects'], 'manage_consultation', { ...args, confirm: true });
        expect(sent(m, 'PUT', '/act')[0].consultation.offres.map((o: any) => o.id)).toEqual(['o2']);
      });
    });
  });

  describe('facturation', () => {
    const note = { id: 'n1', numero: 'NH-1', objet: 'ESQ', montant_ht: 1000, montant_tva: 200, montant_ttc: 1200 };

    it("présente les montants avant de générer la facture d'une note", async () => {
      const m = stub({ 'GET /api/notes_honoraires': [note], 'POST /api/notes_honoraires/n1/facture': { invoice: { id: 'i1', invoice_number: 'FAC-1', status: 'Draft', amount: 1000, total_amount: 1200 } } });
      const first = await run(['invoices'], 'create_invoice_from_note', { note_id: 'n1' });
      expect(first.response.needs_confirmation).toBe(true);
      expect(first.response.concerne).toMatchObject({ montant_ht: 1000, montant_ttc: 1200 });
      expect(m.mock.calls.some(c => c[1]?.method === 'POST')).toBe(false);
      const done = await run(['invoices'], 'create_invoice_from_note', { note_id: 'n1', confirm: true });
      expect(done.response.invoice).toMatchObject({ id: 'i1', statut: 'Draft' });
    });

    it('rend la facture existante sans redemander de confirmation', async () => {
      stub({ 'GET /api/notes_honoraires': [{ ...note, invoice_id: 'i1' }], 'POST /api/notes_honoraires/n1/facture': { invoice: { id: 'i1', status: 'Sent' }, already_existed: true } });
      const r = await run(['invoices'], 'create_invoice_from_note', { note_id: 'n1' });
      expect(r.response.already_existed).toBe(true);
    });

    it("la ressource factures accepte les lignes et ignore un numéro de facture", async () => {
      const m = stub({ 'GET /api/invoices': [], 'POST /api/invoices': { id: 'i2' } });
      const r = await run(['invoices'], 'create_record', { resource: 'invoices', data: { project_id: 'p1', items: [{ description: 'Honoraires', quantity: 1, unit_price: 1000, vat_rate: 20 }], invoice_number: 'FAC-999' } });
      expect(r.response.champs_ignores).toEqual(['invoice_number']);
      expect(sent(m, 'POST', '/api/invoices')[0].items).toHaveLength(1);
    });
  });

  describe('agenda', () => {
    it("agrège Google, réunions, jalons et tâches de la période", async () => {
      stub({
        'GET /api/google-calendar/events': [{ id: 'google-c-e1', title: 'Visite', date: '2026-10-14', start: '2026-10-14T09:00:00+02:00' }],
        'GET /api/meetings': [{ id: 'm1', title: 'Réunion', date: '2026-10-13', project_id: 'p1' }, { id: 'm2', title: 'Hors période', date: '2026-12-01' }],
        'GET /api/milestones': [{ id: 'j1', title: 'Dépôt PC', due_date: '2026-10-15', completed: false }, { id: 'j2', title: 'Fait', due_date: '2026-10-15', completed: true }],
        'GET /api/tasks': [{ id: 't1', title: 'Relancer', due_date: '2026-10-12', status: 'todo' }, { id: 't2', title: 'Finie', due_date: '2026-10-12', status: 'done' }],
      });
      const r = await run(['meetings'], 'manage_calendar', { action: 'agenda', start: '2026-10-12', end: '2026-10-16' });
      expect(r.response.evenements.map((e: any) => e.titre)).toEqual(['Relancer', 'Réunion', 'Visite', 'Dépôt PC']);
      expect(r.response.periode).toEqual({ start: '2026-10-12', end: '2026-10-16' });
      expect((await run(['meetings'], 'manage_calendar', { action: 'agenda', start: '2026-01-01', end: '2026-12-31' })).response.error).toContain('92');
    });

    it('crée, déplace et supprime (en deux temps) un événement Google', async () => {
      const m = stub({ 'POST /api/google-calendar/events': { id: 'google-c-e9', title: 'RDV', link: 'https://g/e9' }, 'PATCH /api/google-calendar/events/': { success: true }, 'DELETE /api/google-calendar/events/': { success: true } });
      const c = await run(['meetings'], 'manage_calendar', { action: 'create_event', title: 'RDV', date: '2026-10-20', start_time: '10:00' });
      expect(c.response.id).toBe('google-c-e9');
      expect(sent(m, 'POST', '/api/google-calendar/events')[0]).toMatchObject({ title: 'RDV', date: '2026-10-20', start_time: '10:00' });
      await run(['meetings'], 'manage_calendar', { action: 'update_event', id: 'google-c-e9', date: '2026-10-21' });
      expect(m.mock.calls.some(c2 => c2[1]?.method === 'PATCH')).toBe(true);
      const first = await run(['meetings'], 'manage_calendar', { action: 'delete_event', id: 'google-c-e9' });
      expect(first.response.needs_confirmation).toBe(true);
      expect(m.mock.calls.some(c2 => c2[1]?.method === 'DELETE')).toBe(false);
      await run(['meetings'], 'manage_calendar', { action: 'delete_event', id: 'google-c-e9', confirm: true });
      expect(m.mock.calls.some(c2 => c2[1]?.method === 'DELETE')).toBe(true);
      expect((await run(['meetings'], 'manage_calendar', { action: 'update_event', id: 'meeting-1', title: 'x' })).response.error).toContain('google-');
    });
  });
});
