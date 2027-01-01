// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const cibles = vi.hoisted(() => [] as any[]);
const DOC = vi.hoisted(() => ({ id: 'd', projectId: 'p', titre: 't', version: '1', dateCreation: '', statut: 'draft', totalHT: 0, TVA: 20, totalTTC: 0,
  lots: [{ id: 'l1', numero: '01', titre: 'Lot', sousTotal: 0, chapitres: [{ id: 'c1', numero: '1', titre: 'Chap', sousTotal: 0, lignes: [{ id: 'a', numero: '1.1', designation: 'Alpha', unite: 'u', quantite: 1, prixUnitaire: 1, prixTotal: 1, type: 'ouvrage', children: [] }] }] }] }));
vi.mock('../src/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } } }));
vi.mock('../src/hooks/useSettings', () => ({ useSettings: () => ({ settings: {} }) }));
vi.mock('../src/UserContext', async o => ({ ...await o<object>(), useUser: () => ({ currentUser: { id: 'u', system_role: 'admin' } }) }));
vi.mock('../src/hooks/useAutosavedDoc', () => ({ loadProDoc: async () => DOC, useAutosavedDoc: () => ({ doc: DOC, setDoc: () => {}, loading: false, saveStatus: 'saved', saveNow: async () => {} }) }));
vi.mock('../src/lib/api', async original => ({ ...await original<object>(), apiFetch: async () => [] }));
vi.mock('../src/components/pro/CCTPEditor', () => ({ CCTPEditor: (p: any) => { cibles.push(p.searchTarget?.id ?? null); return null; } }));
import '../src/i18n';
import { ProTab } from '../src/components/pro/ProTab';

let root: Root | undefined;
afterEach(async () => { await act(async () => root?.unmount()); cibles.length = 0; });
async function monter(articleAOuvrir: string | null) {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = window.matchMedia || ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} } as any));
  const el = document.createElement('div'); document.body.appendChild(el); root = createRoot(el); const onArticleOuvert = vi.fn();
  await act(async () => { root!.render(React.createElement(ProTab as any, { projectId: 'p', articleAOuvrir, onArticleOuvert })); });
  return { onArticleOuvert };
}
describe('ouverture d’un article depuis un autre écran', () => {
  it('ouvre l’article demandé une seule fois', async () => { const { onArticleOuvert } = await monter('a'); expect(cibles.at(-1)).toBe('a'); expect(onArticleOuvert).toHaveBeenCalledOnce(); });
  it('un article supprimé ou aucune demande : rien n’est ouvert', async () => { const { onArticleOuvert } = await monter('inconnu'); expect(cibles.at(-1)).toBeNull(); expect(onArticleOuvert).toHaveBeenCalledOnce(); await act(async () => root!.unmount()); root = undefined; const autre = await monter(null); expect(autre.onArticleOuvert).not.toHaveBeenCalled(); });
});
