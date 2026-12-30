// Écrit dist/licences-tierces.txt : les licences des composants tiers livrés avec ArchiOffice.
//
//   npm run licenses:notices      (lancé à la fin de `npm run build`)
//
// Le fichier part avec dist/ : servi par le site sur /licences-tierces.txt et copié par l'installeur Windows
// (resources/dist). Deux sources :
//   - les paquets npm de production, lus dans package-lock.json et node_modules : rien à tenir à jour ;
//   - les binaires de l'application de bureau (COMPOSANTS_BUREAU), dont les textes sont dans
//     scripts/licences-tierces/. À revoir quand PostgREST ou embedded-postgres change de version :
//     generate-third-party-licenses.test.mjs échoue alors.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAllowed } from './check-licenses.mjs';

const racine = fileURLToPath(new URL('..', import.meta.url));
const TEXTES = join(racine, 'scripts/licences-tierces');
const FICHIER_LICENCE = /^(.*[-_.])?(licen[cs]es?|copying|notice|unlicense)([-_.].*)?$/i;
const PAS_UN_TEXTE = /\.(m?js|cjs|ts|map|json|html|css)$/i;

/** Versions examinées pour COMPOSANTS_BUREAU. */
export const VERSIONS_EXAMINEES = { postgrest: 'v16.7', embeddedPostgres: '18.4.0-beta.17' };

/** Paquets marqués « développement » dans package-lock.json mais présents dans ce qui est livré. */
const DEV_LIVRES = /^(electron|tailwindcss|workbox-.+)$/;
/** Paquets de production installés mais jamais livrés (outil en ligne de commande de Sentry). */
const NON_LIVRES = /^(sentry|@sentry\/bundler-plugins)$/;

// nom, version, licence, adresse des sources, fichiers de scripts/licences-tierces/.
export const COMPOSANTS_BUREAU = [
  ['Electron', null, 'MIT', 'https://github.com/electron/electron', ['electron']],
  ['PostgreSQL', '18.4', 'PostgreSQL', 'https://www.postgresql.org/ftp/source/v18.4/', ['postgresql']],
  ['PostgREST', '16.7', 'MIT', 'https://github.com/PostgREST/postgrest/tree/v16.7', ['postgrest']],
  ['GNU libiconv (libiconv-2.dll)', '1.18', 'LGPL-2.1-or-later', 'https://ftp.gnu.org/pub/gnu/libiconv/libiconv-1.18.tar.gz', ['lgpl-2.1']],
  ['GNU gettext, libintl (libintl-9.dll)', '0.19.8', 'LGPL-2.1-or-later', 'https://ftp.gnu.org/pub/gnu/gettext/gettext-0.19.8.tar.gz', ['lgpl-2.1']],
  ['GMP (dans postgrest.exe)', null, 'LGPL-3.0-or-later OR GPL-2.0-or-later', 'https://gmplib.org/', ['lgpl-3', 'gpl-3']],
  ['Bibliothèques du compilateur GHC (dans postgrest.exe)', null, 'BSD-3-Clause', 'https://gitlab.haskell.org/ghc/ghc', ['ghc']],
  ['OpenSSL', '3.5.6', 'Apache-2.0', 'https://github.com/openssl/openssl/tree/openssl-3.5.6', ['openssl']],
  ['ICU', '77.1', 'Unicode-3.0', 'https://github.com/unicode-org/icu/tree/release-77-1', ['icu']],
  ['libxml2', '2.15.3', 'MIT', 'https://github.com/GNOME/libxml2/tree/v2.15.3', ['libxml2']],
  ['libxslt', '1.1.45', 'MIT', 'https://github.com/GNOME/libxslt/tree/v1.1.45', ['libxslt']],
  ['curl', '8.20.0', 'curl', 'https://github.com/curl/curl/tree/curl-8_20_0', ['curl']],
  ['zlib', '1.3.2', 'Zlib', 'https://github.com/madler/zlib/tree/v1.3.2', ['zlib']],
  ['LZ4', '1.10.0', 'BSD-2-Clause', 'https://github.com/lz4/lz4/tree/v1.10.0', ['lz4']],
  ['Zstandard', '1.5.7', 'BSD-3-Clause', 'https://github.com/facebook/zstd/tree/v1.5.7', ['zstd']],
  ['winpthreads (mingw-w64)', null, 'MIT AND BSD-3-Clause', 'https://github.com/mingw-w64/mingw-w64', ['winpthreads']],
  ['wxWidgets', '3.2.10', 'wxWindows Library Licence 3.1', 'https://github.com/wxWidgets/wxWidgets/tree/v3.2.10', ['wxwidgets', 'lgpl-2.1']],
];

const lireTexte = nom => readFileSync(join(TEXTES, `${nom}.txt`), 'utf8');
const normaliser = t => t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
const TITRE = '='.repeat(78);
const FILET = '-'.repeat(78);
const section = titre => `${TITRE}\n${titre}\n${TITRE}`;

/** Paquets npm livrés, sans doublon nom@version, triés. Un même paquet peut être installé à plusieurs endroits. */
export function paquetsLivres(lock) {
  const vus = new Map();
  for (const [chemin, p] of Object.entries(lock.packages)) {
    if (!chemin.includes('node_modules/') || p.link) continue;
    const nom = p.name ?? chemin.slice(chemin.lastIndexOf('node_modules/') + 'node_modules/'.length);
    if (NON_LIVRES.test(nom) || (p.dev && !DEV_LIVRES.test(nom))) continue;
    const cle = `${nom}@${p.version}`;
    if (!vus.has(cle)) vus.set(cle, { nom, version: p.version, licence: p.license ?? null, sources: p.resolved ?? null, chemin });
  }
  return [...vus.values()].sort((a, b) => a.nom.localeCompare(b.nom) || a.version.localeCompare(b.version));
}

/** Licence retenue quand le paquet en propose plusieurs au choix (ex. MIT plutôt que GPL). */
export function licenceRetenue(expression) {
  if (!/ OR /.test(expression ?? '')) return null;
  const options = expression.replace(/^\(|\)$/g, '').split(' OR ').map(o => o.trim());
  return options.find(o => o === 'MIT') ?? options.find(isAllowed) ?? null;
}

function textesDuPaquet(dossier) {
  const textes = [];
  const parcourir = d => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) { if (e.name !== 'node_modules') parcourir(join(d, e.name)); }
      else if (FICHIER_LICENCE.test(e.name) && !PAS_UN_TEXTE.test(e.name)) textes.push(normaliser(readFileSync(join(d, e.name), 'utf8')));
    }
  };
  parcourir(dossier);
  return [...new Set(textes)].filter(Boolean);
}

function auteur(manifeste) {
  const a = manifeste.author ?? manifeste.contributors?.[0];
  const nom = typeof a === 'string' ? a : a?.name;
  return nom?.replace(/\s*[<(].*$/, '').trim() || `les auteurs de ${manifeste.name}`;
}

function partieBureau(lock) {
  const electron = lock.packages['node_modules/electron']?.version ?? null;
  const lignes = COMPOSANTS_BUREAU.map(([nom, version, licence, sources, textes]) =>
    `${nom}${version || nom === 'Electron' ? ` ${version ?? electron}` : ''}\n  Licence : ${licence}\n  Sources : ${sources}\n  Texte : ${textes.join(', ')}`);
  const textes = [...new Set(COMPOSANTS_BUREAU.flatMap(c => c[4]))];
  return [
    section("1. COMPOSANTS BINAIRES DE L'APPLICATION DE BUREAU (WINDOWS)"),
    'Ces composants sont livrés avec l\'installeur Windows seulement, sans modification.',
    'libiconv et libintl sont des bibliothèques séparées (DLL), que vous pouvez remplacer par une version modifiée.',
    "Chromium et ses composants : voir LICENSES.chromium.html dans le dossier d'installation.",
    "Microsoft Visual C++ Redistributable : installé tel quel, sous les conditions de licence de Microsoft.",
    lignes.join('\n\n'),
    ...textes.map(t => `${FILET}\nTexte : ${t}\n${FILET}\n${normaliser(lireTexte(t))}`),
    `${FILET}\nBibliothèques Haskell contenues dans postgrest.exe\n${FILET}`,
    'Nom et version | licence | titulaire. Sources : https://hackage.haskell.org/package/<nom et version>\n' +
      'Les textes MIT, ISC, BSD-2-Clause et BSD-3-Clause sont en partie 3, le texte Apache-2.0 est celui d\'OpenSSL ci-dessus.',
    normaliser(lireTexte('postgrest-bibliotheques')),
  ].join('\n\n');
}

function partieNpm(paquets) {
  const parTexte = new Map();
  const sansTexte = [];
  for (const p of paquets) {
    const dossier = join(racine, p.chemin);
    // Binaire d'une autre plateforme : ni installé, ni livré par ce build.
    if (!existsSync(join(dossier, 'package.json'))) continue;
    const manifeste = JSON.parse(readFileSync(join(dossier, 'package.json'), 'utf8'));
    const licence = p.licence ?? manifeste.licenses?.map(l => l.type).join(', ') ?? 'voir le texte';
    const retenue = licenceRetenue(p.licence);
    const ligne = `${p.nom} ${p.version} | ${licence}${retenue ? ` (retenue : ${retenue})` : ''}${p.sources ? ` | ${p.sources}` : ''}`;
    const textes = textesDuPaquet(dossier);
    if (!textes.length) { sansTexte.push(`${ligne} | ${auteur(manifeste)}`); continue; }
    const cle = textes.join(`\n\n${FILET}\n\n`);
    parTexte.set(cle, [...(parTexte.get(cle) ?? []), ligne]);
  }
  return [
    section('2. PAQUETS NPM'),
    'Nom et version | licence | sources. Les paquets qui partagent le même texte sont regroupés.',
    "Les fichiers sous MPL-2.0 (web-push) ne sont pas modifiés ; leurs sources sont à l'adresse indiquée.",
    'This software is based in part on the work of the Independent JPEG Group.',
    ...[...parTexte].map(([texte, lignes]) => `${FILET}\n${lignes.join('\n')}\n${FILET}\n${texte}`),
    section('3. PAQUETS PUBLIÉS SANS FICHIER DE LICENCE, ET TEXTES TYPES'),
    'Nom et version | licence déclarée | sources | titulaire.',
    sansTexte.join('\n'),
    ...['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause'].map(l => `${FILET}\n${l}\n${FILET}\n${normaliser(lireTexte(`spdx-${l}`))}`),
  ].join('\n\n');
}

export function genererLicencesTierces() {
  const lock = JSON.parse(readFileSync(join(racine, 'package-lock.json'), 'utf8'));
  return [
    'LICENCES DES COMPOSANTS TIERS D\'ARCHIOFFICE',
    'ArchiOffice utilise les composants ci-dessous, chacun sous sa propre licence. Cette liste comprend tous les\n' +
      "paquets dont dépend l'application, même si une partie seulement de leur code est livrée.",
    partieBureau(lock),
    partieNpm(paquetsLivres(lock)),
    section('4. POLICES'),
    `Liberation Sans, sous SIL Open Font License 1.1\n\n${normaliser(readFileSync(join(racine, 'src/assets/fonts/LICENSE-LiberationSans.txt'), 'utf8'))}`,
  ].join('\n\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sortie = join(racine, 'dist/licences-tierces.txt');
  mkdirSync(dirname(sortie), { recursive: true });
  // BOM : le Bloc-notes et le navigateur lisent alors les accents sans se fier à l'en-tête du serveur.
  const texte = `\uFEFF${genererLicencesTierces()}`;
  writeFileSync(sortie, texte);
  console.log(`Licences tierces écrites dans dist/licences-tierces.txt (${Math.round(texte.length / 1024)} Ko)`);
}
