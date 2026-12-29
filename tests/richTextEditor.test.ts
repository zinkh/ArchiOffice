// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Editor } from '@tiptap/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RichTextEditor } from '../src/components/RichTextEditor';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'fr' } }) }));
let root: Root; let box: HTMLDivElement;
afterEach(async () => { await act(async () => root.unmount()); box.remove(); vi.unstubAllGlobals(); });

// Espaces insécables : l'éditeur les réécrit en « &nbsp; », le texte enregistré les garde tels quels.
const SAVED = '<ul><li>Total</li></ul><p>1\u00a0200,00\u00a0€ HT</p>';

it('ouvrir, verrouiller ou déverrouiller l’éditeur n’annonce aucune modification', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const onChange = vi.fn();
  box = document.createElement('div'); document.body.append(box); root = createRoot(box);
  const render = (disabled: boolean) => act(async () => root.render(React.createElement(RichTextEditor, { value: SAVED, onChange, disabled })));
  const content = () => box.querySelector('.rt-content') as HTMLElement & { editor: Editor };
  await render(false);
  await render(true);
  expect(content().getAttribute('contenteditable')).toBe('false');
  await render(false);
  expect(content().getAttribute('contenteditable')).toBe('true');
  expect(onChange).not.toHaveBeenCalled();
  await act(async () => { content().editor.commands.insertContentAt(1, '<p>Ajout</p>'); });
  expect(onChange).toHaveBeenCalled();
  expect(onChange.mock.lastCall![0]).toContain('Ajout');
});
