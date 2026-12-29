import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findProblems, isAllowed } from './check-licenses.mjs';

const lock = packages => ({ packages: { '': { name: 'archioffice' }, ...packages } });

test('refuse le copyleft fort et les licences absentes ou inconnues', () => {
  for (const l of ['GPL-3.0-or-later', 'AGPL-3.0-only', 'LGPL-2.1', 'CC-BY-NC-4.0', 'SEE LICENSE IN LICENSE', '', undefined]) {
    assert.equal(isAllowed(l), false, String(l));
  }
});

test('lit les expressions OR et AND', () => {
  assert.equal(isAllowed('(MIT OR GPL-3.0-or-later)'), true);
  assert.equal(isAllowed('MIT AND GPL-3.0-only'), false);
  assert.equal(isAllowed('(MIT AND Zlib)'), true);
  assert.equal(isAllowed('MIT AND (GPL-2.0 OR ISC)'), true);
  assert.equal(isAllowed('GPL-2.0 WITH Classpath-exception-2.0'), false);
});

test('signale un paquet transitif, y compris imbriqué', () => {
  const problems = findProblems(lock({
    'node_modules/a': { version: '1.0.0', license: 'MIT' },
    'node_modules/a/node_modules/@x/b': { version: '2.0.0', license: 'AGPL-3.0' },
  }));
  assert.deepEqual(problems.map(p => p.name), ['@x/b']);
});

test('une exception ne vaut que pour la licence examinée', () => {
  assert.equal(findProblems(lock({ 'node_modules/web-push': { license: 'MPL-2.0' } })).length, 0);
  assert.equal(findProblems(lock({ 'node_modules/web-push': { license: 'AGPL-3.0' } })).length, 1);
  assert.equal(findProblems(lock({ 'node_modules/autre': { license: 'MPL-2.0' } })).length, 1);
});
