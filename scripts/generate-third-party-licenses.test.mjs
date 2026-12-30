import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  COMPOSANTS_BUREAU, VERSIONS_EXAMINEES, genererLicencesTierces, licenceRetenue, paquetsLivres,
} from './generate-third-party-licenses.mjs';

const lire = chemin => readFileSync(new URL(`../${chemin}`, import.meta.url), 'utf8');

test('les binaires embarqués sont ceux dont les licences ont été examinées', () => {
  const aRevoir = 'version changée : revoir COMPOSANTS_BUREAU, scripts/licences-tierces/ puis VERSIONS_EXAMINEES';
  const postgrest = /POSTGREST_VERSION: (\S+)/.exec(lire('.github/workflows/build-windows.yml'))?.[1];
  assert.equal(postgrest, VERSIONS_EXAMINEES.postgrest, `PostgREST, ${aRevoir}`);
  const lock = JSON.parse(lire('package-lock.json'));
  const pg = lock.packages['node_modules/@embedded-postgres/windows-x64']?.version;
  assert.equal(pg, VERSIONS_EXAMINEES.embeddedPostgres, `embedded-postgres, ${aRevoir}`);
});

test('chaque composant de bureau a son texte de licence', () => {
  for (const [nom, , , , textes] of COMPOSANTS_BUREAU) {
    for (const t of textes) assert.ok(existsSync(new URL(`./licences-tierces/${t}.txt`, import.meta.url)), `${nom} : ${t}`);
  }
});

test('retient la licence permissive quand il y a un choix', () => {
  assert.equal(licenceRetenue('(MIT OR GPL-3.0-or-later)'), 'MIT');
  assert.equal(licenceRetenue('(MPL-2.0 OR Apache-2.0)'), 'Apache-2.0');
  assert.equal(licenceRetenue('MIT'), null);
});

test('écarte les outils de développement, garde ceux qui sont livrés', () => {
  const noms = paquetsLivres({ packages: {
    '': {},
    'node_modules/a': { version: '1.0.0', license: 'MIT' },
    'node_modules/b/node_modules/a': { version: '1.0.0', license: 'MIT' },
    'node_modules/vitest': { version: '1.0.0', license: 'MIT', dev: true },
    'node_modules/workbox-window': { version: '7.0.0', license: 'MIT', dev: true },
    'node_modules/sentry': { version: '0.50.0', license: 'FSL-1.1-Apache-2.0' },
  } }).map(p => p.nom);
  assert.deepEqual(noms, ['a', 'workbox-window']);
});

test('le fichier généré contient les mentions exigées', () => {
  const texte = genererLicencesTierces();
  for (const attendu of [
    'GNU LESSER GENERAL PUBLIC LICENSE', 'libiconv-1.18.tar.gz', 'Independent JPEG Group',
    'web-push/-/web-push-', 'SIL OPEN FONT LICENSE', 'PostgreSQL Global Development Group',
  ]) assert.ok(texte.includes(attendu), attendu);
});
