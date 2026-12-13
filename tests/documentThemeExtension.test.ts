// Extension du thème des documents aux fichiers produits par les agents et au dossier de
// références (Chromium). Le thème par défaut doit laisser ces documents inchangés.
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { fakeSupabaseAdmin, makeTenant } from './testServer';
import * as appTheme from '../src/lib/documentTheme';
import * as agentTheme from '../packages/archioffice-agents/src/server/documentTheme';
import { generateArtifact } from '../packages/archioffice-agents/src/server/artifacts';
import { agencyFooterLine, loadAgencyIdentity, type AgencyIdentity } from '../packages/archioffice-agents/src/server/agencyIdentity';
import { buildDossierHtml } from '../server/referencesDossier/template';
import { loadAgency } from '../server/referencesDossier/data';
import type { DossierAgency } from '../server/referencesDossier/types';

const AGENCY: AgencyIdentity = {
  name: 'Atelier Test', address: '1 rue Exemple', phone: '0600000000',
  email: 'contact@test.fr', siret: '000', vatNumber: 'FR00', ape: '', logo: null,
};
const avecTheme = (theme: unknown): AgencyIdentity => ({ ...AGENCY, theme: agentTheme.normaliserTheme(theme) });

async function lireZip(data: string): Promise<Record<string, string>> {
  const zip = await JSZip.loadAsync(Buffer.from(data, 'base64'));
  const sortie: Record<string, string> = {};
  for (const nom of Object.keys(zip.files)) if (!zip.files[nom].dir) sortie[nom] = await zip.files[nom].async('string');
  return sortie;
}

describe('parité des deux copies du thème', () => {
  const entrees: unknown[] = [
    undefined, null, 'x', {}, { police: 'serif' }, { police: 'comic' }, { couleurAccent: '#1f3a5f' }, { couleurAccent: 'rouge' },
    { logoHauteurMm: 2 }, { logoHauteurMm: 500 }, { logoHauteurMm: 13.26 }, { logoHauteurMm: 'abc' },
    { styleTableau: 'filets' }, { styleTableau: 'fluo' }, { piedDePageTexte: ' A\nB\t' }, { piedDePageTexte: 'x'.repeat(900) },
    { police: 'mono', couleurAccent: '#ABCDEF', logoHauteurMm: 22, styleTableau: 'accent', piedDePageTexte: 'Pied' },
  ];

  it('normalise toutes les entrées de la même façon', () => {
    for (const e of entrees) expect(agentTheme.normaliserTheme(e)).toEqual(appTheme.normaliserTheme(e));
  });

  it('traduit les polices et les couleurs de la même façon', () => {
    for (const police of ['sans', 'serif', 'mono'] as const) {
      const t = appTheme.normaliserTheme({ police });
      expect(agentTheme.policePdf(t)).toBe(appTheme.policePdf(t));
      expect(agentTheme.policeWord(t)).toBe(appTheme.policeWord(t));
      expect(agentTheme.policeExcel(t)).toBe(appTheme.policeExcel(t));
    }
    expect(agentTheme.hexVersRgb('#1F3A5F')).toEqual(appTheme.hexVersRgb('#1F3A5F'));
    expect(agentTheme.hexVersArgb('#1F3A5F')).toBe(appTheme.hexVersArgb('#1F3A5F'));
    expect(agentTheme.THEME_PAR_DEFAUT).toEqual(appTheme.THEME_PAR_DEFAUT);
  });
});

describe('documents produits par un agent', () => {
  it('pied de page : le texte du cabinet remplace la ligne composée', () => {
    expect(agencyFooterLine(AGENCY)).toContain('SIRET 000');
    expect(agencyFooterLine(avecTheme({ piedDePageTexte: 'Cabinet X' }))).toBe('Cabinet X');
  });

  it('DOCX sans thème : aucune police ni couleur d\'accent imposée', async () => {
    const a = await generateArtifact({ type: 'docx', filename: 'note', title: 'Note', content: '| A | B |\n|---|---|\n| 1 | 2 |' }, AGENCY);
    const fichiers = await lireZip(a.data);
    expect(fichiers['word/styles.xml']).not.toContain('Times New Roman');
    expect(Object.keys(fichiers).filter(n => n.startsWith('word/header')).map(n => fichiers[n]).join('')).not.toContain('1F3A5F');
  });

  it('DOCX avec thème : police du cabinet, accent sur l\'en-tête et sur le tableau', async () => {
    const a = await generateArtifact(
      { type: 'docx', filename: 'note', title: 'Note', content: '| A | B |\n|---|---|\n| 1 | 2 |' },
      avecTheme({ police: 'serif', couleurAccent: '#1f3a5f', styleTableau: 'accent' }),
    );
    const fichiers = await lireZip(a.data);
    expect(fichiers['word/styles.xml']).toContain('Times New Roman');
    expect(Object.keys(fichiers).filter(n => n.startsWith('word/header')).map(n => fichiers[n]).join('')).toContain('1F3A5F');
    expect(fichiers['word/document.xml']).toContain('1F3A5F');
  });

  it('Excel avec thème : police, accent et entête du tableau', async () => {
    const a = await generateArtifact(
      { type: 'excel', filename: 'suivi', title: 'Suivi', sheets: [{ name: 'Lots', rows: [['Lot', 'Montant'], ['GO', 1000]] }] },
      avecTheme({ police: 'mono', couleurAccent: '#1F3A5F', styleTableau: 'accent' }),
    );
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(a.data, 'base64') as any);
    const ws = wb.worksheets[0];
    expect(ws.getCell('A1').font?.name).toBe('Consolas');
    expect(ws.getCell('A1').font?.color?.argb).toBe('FF1F3A5F');
    expect((ws.getCell('A5').fill as any).fgColor.argb).toBe('FF1F3A5F');
    expect(ws.headerFooter.oddHeader).toContain('Consolas');
  });

  it('Excel sans thème : la charte d\'origine (Calibri, entête gris foncé)', async () => {
    const a = await generateArtifact(
      { type: 'excel', filename: 'suivi', title: 'Suivi', sheets: [{ name: 'Lots', rows: [['Lot', 'Montant'], ['GO', 1000]] }] },
      AGENCY,
    );
    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(a.data, 'base64') as any);
    const ws = wb.worksheets[0];
    expect(ws.getCell('A1').font?.name).toBe('Calibri');
    expect((ws.getCell('A5').fill as any).fgColor.argb).toBe('FF3C3C3C');
  });

  it('PDF : la police du thème est celle du document', async () => {
    const serif = await generateArtifact({ type: 'pdf', filename: 'p', content: 'texte' }, avecTheme({ police: 'serif' }));
    const defaut = await generateArtifact({ type: 'pdf', filename: 'p', content: 'texte' }, AGENCY);
    expect(Buffer.from(serif.data, 'base64').toString('latin1')).toContain('Times-Roman');
    expect(Buffer.from(defaut.data, 'base64').toString('latin1')).toContain('Helvetica');
  });

  it('loadAgencyIdentity relit le thème du cabinet', async () => {
    const tenant = makeTenant();
    fakeSupabaseAdmin.seed('settings', [{ id: `s-${tenant}`, tenant_id: tenant, agency_name: 'Cabinet Test', document_theme: { police: 'serif', couleurAccent: '#1f3a5f' } }]);
    const identite = await loadAgencyIdentity(fakeSupabaseAdmin, tenant);
    expect(identite.name).toBe('Cabinet Test');
    expect(identite.theme?.police).toBe('serif');
    expect(identite.theme?.couleurAccent).toBe('#1F3A5F');
  });

  it('loadAgencyIdentity sans thème enregistré : charte sobre', async () => {
    const tenant = makeTenant();
    fakeSupabaseAdmin.seed('settings', [{ id: `s-${tenant}`, tenant_id: tenant, agency_name: 'Cabinet Test' }]);
    const identite = await loadAgencyIdentity(fakeSupabaseAdmin, tenant);
    expect(identite.theme).toEqual(agentTheme.THEME_PAR_DEFAUT);
  });
});

describe('dossier de références (Chromium)', () => {
  const agency: DossierAgency = {
    name: 'AAZS', acronym: 'AAZS', manager: null, address: null, phone: null, email: null,
    siret: null, oaNumber: null, vatNumber: null, logoDataUrl: null,
  };

  it('sans accent choisi, garde l\'accent d\'origine de la fiche', () => {
    const html = buildDossierHtml({ agency, orientation: 'portrait', references: [] });
    expect(html).toContain('#b2242a');
  });

  it('avec un accent choisi, le substitue partout', () => {
    const html = buildDossierHtml({ agency: { ...agency, accent: '#1F3A5F' }, orientation: 'portrait', references: [] });
    expect(html).toContain('#1F3A5F');
    expect(html).not.toContain('#b2242a');
  });

  it('refuse un accent qui n\'est pas #RRGGBB (jamais injecté dans le CSS)', () => {
    const html = buildDossierHtml({ agency: { ...agency, accent: 'red;}</style><script>x</script>' }, orientation: 'portrait', references: [] });
    expect(html).toContain('#b2242a');
    expect(html).not.toContain('<script>x');
  });

  it('loadAgency lit la couleur d\'accent du thème du cabinet', async () => {
    const tenant = makeTenant();
    fakeSupabaseAdmin.seed('settings', [{ id: `s-${tenant}`, tenant_id: tenant, agency_name: 'Cabinet Test', document_theme: { couleurAccent: '#1f3a5f' } }]);
    expect((await loadAgency(fakeSupabaseAdmin, tenant)).accent).toBe('#1F3A5F');
    const autre = makeTenant();
    fakeSupabaseAdmin.seed('settings', [{ id: `s-${autre}`, tenant_id: autre, agency_name: 'Autre' }]);
    expect((await loadAgency(fakeSupabaseAdmin, autre)).accent).toBeNull();
  });
});
