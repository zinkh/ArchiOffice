// Contrôle des licences des dépendances npm (directes et transitives), lues dans package-lock.json.
//
//   npm run licenses:check
//
// ArchiOffice est diffusé en SaaS et en application de bureau, sous sa propre licence, qui ajoute une
// restriction à un texte de type MIT : une dépendance GPL ou AGPL y serait incompatible. Le contrôle échoue
// donc sur toute licence absente ou hors de la liste ci-dessous. Ce n'est pas un avis juridique.
//
// Licence refusée : remplacer le paquet, ou, après examen, l'ajouter à EXCEPTIONS avec la raison.
// Limite : seuls les paquets npm sont vus, pas les binaires qu'ils contiennent (DLL de PostgreSQL, PostgREST...).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ALLOWED = new Set([
  '0BSD', 'Apache-2.0', 'BlueOak-1.0.0', 'BSD', 'BSD-2-Clause', 'BSD-3-Clause', 'CC0-1.0', 'IJG', 'ISC', 'MIT',
  'MIT-0', 'OFL-1.1', 'PSF-2.0', 'Python-2.0', 'Unlicense', 'WTFPL', 'Zlib',
]);

// Écritures non SPDX rencontrées dans les paquets.
const ALIASES = { 'Apache 2.0': 'Apache-2.0', 'MIT/X11': 'MIT', 'MIT OR SEE LICENSE IN FEEL-FREE.md': 'MIT' };

// Paquet accepté pour CETTE licence seulement : s'il en change, le contrôle échoue de nouveau.
// `license: null` = aucune licence dans package-lock.json.
export const EXCEPTIONS = [
  { name: /^web-push$/, license: 'MPL-2.0', reason: 'copyleft limité à ses propres fichiers, non modifiés' },
  { name: /^lightningcss(-.+)?$/, license: 'MPL-2.0', reason: 'outil de construction, non distribué' },
  { name: /^caniuse-lite$/, license: 'CC-BY-4.0', reason: 'données de construction, non distribuées' },
  { name: /^sentry$/, license: 'FSL-1.1-Apache-2.0', reason: 'outil de Sentry, absent du code livré ; usage non concurrent' },
  { name: /^(busboy|streamsearch)$/, license: null, reason: 'MIT, déclarée dans l\'ancien champ « licenses »' },
  { name: /^exif-parser$/, license: null, reason: 'MIT, d\'après son fichier LICENSE.md' },
  { name: /^buffers$/, license: null, reason: 'aucune licence trouvée ; via exceljs, absent du code livré, à éliminer' },
];

/** Vrai si l'expression SPDX est acceptable : un choix suffit pour OR, tous les termes sont exigés pour AND. */
export function isAllowed(expression) {
  if (!expression) return false;
  if (ALIASES[expression]) return ALLOWED.has(ALIASES[expression]);
  const tokens = expression.match(/\(|\)|[^\s()]+/g) ?? [];
  let i = 0;
  const parseTerm = () => {
    if (tokens[i] === '(') {
      i += 1;
      const value = parseOr();
      if (tokens[i] !== ')') throw new Error('parenthèse');
      i += 1;
      return value;
    }
    const id = tokens[i];
    i += 1;
    return ALLOWED.has(id);
  };
  const parseAnd = () => {
    let value = parseTerm();
    while (tokens[i] === 'AND') { i += 1; const right = parseTerm(); value = value && right; }
    return value;
  };
  const parseOr = () => {
    let value = parseAnd();
    while (tokens[i] === 'OR') { i += 1; const right = parseAnd(); value = value || right; }
    return value;
  };
  try {
    const value = parseOr();
    // Un reste non lu (« WITH », texte libre) n'est pas compris : refusé, donc examiné par une personne.
    return i === tokens.length && value;
  } catch {
    return false;
  }
}

/** Paquets refusés d'un package-lock.json (version 2 ou 3). */
export function findProblems(lock) {
  return Object.entries(lock.packages)
    .filter(([path, pkg]) => path.includes('node_modules/') && !pkg.link)
    .map(([path, pkg]) => ({
      name: pkg.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length),
      version: pkg.version,
      license: pkg.license ?? null,
      dev: Boolean(pkg.dev),
    }))
    .filter(p => !isAllowed(p.license))
    .filter(p => !EXCEPTIONS.some(e => e.name.test(p.name) && e.license === p.license));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  const problems = findProblems(lock);
  if (problems.length) {
    console.error('Licences à examiner (voir scripts/check-licenses.mjs) :');
    for (const p of problems) {
      console.error(`  ${p.name}@${p.version} : ${p.license ?? 'aucune licence déclarée'}${p.dev ? ' (développement)' : ''}`);
    }
    process.exit(1);
  }
  console.log('Licences des dépendances npm : aucune licence hors liste.');
}
