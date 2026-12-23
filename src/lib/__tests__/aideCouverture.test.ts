import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { FICHES_AIDE } from '../aide/fiches';
import { ECRANS_A_DOCUMENTER, ECRANS_SANS_FICHE } from '../aide/couverture';

const racine = path.resolve(__dirname, '../../..');
const dossierVisuels = path.join(racine, 'public/aide');
const TAILLE_MAX_VISUEL = 400 * 1024;
/** À baisser à chaque fiche écrite pour un écran existant, jamais à augmenter. */
const PLAFOND_A_DOCUMENTER = 43;

/** Routes déclarées dans App.tsx, sans les simples redirections. */
function lireRoutes(source: string): string[] {
  const balises = source.split(/<Route\b/).slice(1);
  return balises.flatMap(balise => {
    if (!/^\s[^>]*?\bpath=/.test(balise)) return [];
    const chemin = balise.match(/^\s[^>]*?\bpath="([^"]+)"/)?.[1];
    if (!chemin) throw new Error(`Route au chemin non littéral dans App.tsx, illisible par ce test : ${balise.slice(0, 80)}`);
    return /^[^>]*element=\{<Navigate\b/.test(balise) ? [] : [chemin];
  });
}

function sansFiche(routes: string[]): string[] {
  const connues = new Set([...FICHES_AIDE.flatMap(f => f.routes), ...Object.keys(ECRANS_SANS_FICHE), ...ECRANS_A_DOCUMENTER]);
  return routes.filter(r => !connues.has(r));
}

function listerFichiers(dossier: string): string[] {
  return fs.readdirSync(dossier, { withFileTypes: true }).flatMap(e => {
    const complet = path.join(dossier, e.name);
    return e.isDirectory() ? listerFichiers(complet) : [complet];
  });
}

const routes = lireRoutes(fs.readFileSync(path.join(racine, 'src/App.tsx'), 'utf8'));
const visuels = FICHES_AIDE.flatMap(f => f.visuels.map(v => ({ ...v, cle: f.cle })));

/**
 * Un écart entre l'aide et App.tsx ne bloque pas les PR : il est signalé, puis rattrapé par la mise à jour groupée
 * de l'aide. Celle-ci lance ce test avec AIDE_STRICTE=1, qui le rend bloquant.
 */
function signaler(ecrans: string[], message: string) {
  if (process.env.AIDE_STRICTE === '1') expect(ecrans, message).toEqual([]);
  else if (ecrans.length > 0) process.stdout.write(`\n::warning title=Aide à compléter::${message} : ${ecrans.join(', ')}\n`);
}

describe("couverture de l'aide", () => {
  it("signale les écrans sans fiche d'aide", () => {
    signaler(sansFiche(routes), "Écran sans fiche dans src/lib/aide/fiches.ts");
  });

  it('un nouvel écran sans fiche est détecté, une redirection est ignorée', () => {
    const source = '<Route path="/courrier" element={<Courriers />} />\n<Route\n  path="/nouvel-ecran" element={<X />} />\n<Route path="/ancien" element={<Navigate to="/courrier" replace />} />';
    expect(sansFiche(lireRoutes(source))).toEqual(['/nouvel-ecran']);
    expect(() => lireRoutes('<Route path={CHEMIN} element={<X />} />')).toThrow(/non littéral/);
  });

  it('un écran figure dans une seule liste, un écran supprimé est signalé', () => {
    const declarees = [...FICHES_AIDE.flatMap(f => f.routes), ...Object.keys(ECRANS_SANS_FICHE), ...ECRANS_A_DOCUMENTER];
    expect(declarees.filter((r, i) => declarees.indexOf(r) !== i)).toEqual([]);
    signaler(declarees.filter(r => !routes.includes(r)), "Écran documenté mais absent de src/App.tsx");
  });

  it("la liste des écrans à documenter ne fait que diminuer", () => {
    expect(ECRANS_A_DOCUMENTER.length, 'Écrivez la fiche au lieu d\'allonger la liste. Si la liste a raccourci, baissez PLAFOND_A_DOCUMENTER.').toBe(PLAFOND_A_DOCUMENTER);
  });
});

describe("contenu des fiches d'aide", () => {
  it('chaque fiche est complète et sa clé est unique', () => {
    expect(new Set(FICHES_AIDE.map(f => f.cle)).size).toBe(FICHES_AIDE.length);
    for (const f of FICHES_AIDE) {
      expect(f.titre.trim() && f.resume.trim(), f.cle).toBeTruthy();
      expect(f.etapes.length, `${f.cle} : au moins deux étapes`).toBeGreaterThanOrEqual(2);
      expect(f.visuels.length, `${f.cle} : au moins une capture`).toBeGreaterThanOrEqual(1);
      expect(f.routes, f.cle).toContain(f.lien);
      expect(JSON.stringify(f), `${f.cle} : pas de tiret cadratin`).not.toContain('\u2014');
    }
  });

  it('chaque capture existe, est décrite et reste légère', () => {
    for (const v of visuels) {
      expect(v.src).toMatch(new RegExp(`^/aide/${v.cle}/[a-z0-9-]+\\.webp$`));
      expect(v.alt.trim() && v.legende.trim(), v.src).toBeTruthy();
      const fichier = path.join(racine, 'public', v.src);
      expect(fs.existsSync(fichier), `${v.src} introuvable`).toBe(true);
      expect(fs.statSync(fichier).size, `${v.src} trop lourd`).toBeLessThanOrEqual(TAILLE_MAX_VISUEL);
    }
  });

  it("aucune capture du dossier n'est oubliée", () => {
    const presents = listerFichiers(dossierVisuels).map(f => `/${path.relative(path.join(racine, 'public'), f).split(path.sep).join('/')}`);
    expect(presents.sort()).toEqual(visuels.map(v => v.src).sort());
  });
});
