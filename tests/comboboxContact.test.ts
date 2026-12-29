// @vitest-environment jsdom
// Sélecteurs dans une fenêtre : clavier, Échap limité à la liste, et fiche contact
// qui n'envoie pas le formulaire de l'écran qui l'a ouverte.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContactAutocomplete } from '../src/components/ContactAutocomplete';
import { ContactModal } from '../src/components/ContactModal';
import { MultiSelectDropdown } from '../src/components/MultiSelectDropdown';
import { ModalShell } from '../src/components/ui/ModalShell';
import type { Contact } from '../src/types';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../src/lib/api', () => ({ apiFetch: vi.fn(async () => ({})), fetchJson: vi.fn(async () => []) }));
vi.mock('../src/lib/contactCategories', () => ({ ensureContactCategory: vi.fn(async () => {}), resolveCategoryName: (n?: string) => n || '' }));
vi.mock('../src/components/ContactFormFields', () => ({
  ContactFormFields: ({ onChange }: { onChange: (p: object) => void }) =>
    React.createElement('button', { type: 'button', id: 'saisir', onClick: () => onChange({ last_name: 'Dupont' }) }),
}));

const h = React.createElement;
const contacts = ['Martin', 'Durand', 'Petit'].map((n, i) => ({ id: `c${i}`, first_name: 'Alex', last_name: n, company_name: '' })) as Contact[];

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.getClientRects = function () { return [{}] as unknown as DOMRectList; };
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

const render = (node: React.ReactNode) => act(async () => { root.render(h(MemoryRouter, null, node)); });
const input = () => document.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
const key = (el: Element, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
const click = (el: Element) => act(async () => { (el as HTMLElement).focus(); (el as HTMLElement).click(); });
const type = (value: string) => act(async () => {
  input().focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), value);
  input().dispatchEvent(new Event('input', { bubbles: true }));
});

describe('ContactAutocomplete', () => {
  it('choisit un contact avec les flèches et Entrée', async () => {
    const onChange = vi.fn();
    await render(h(ContactAutocomplete, { contacts, value: '', onChange, onAddNew: vi.fn() }));
    await click(input());
    await key(input(), 'ArrowDown');
    await key(input(), 'ArrowDown');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[1].id);
    await key(input(), 'Enter');
    expect(onChange).toHaveBeenCalledWith('c0');
    expect(options()).toHaveLength(0);
  });

  it('retient le premier résultat d\'une recherche, jamais la création, avec Entrée', async () => {
    const onChange = vi.fn(); const onAddNew = vi.fn();
    await render(h(ContactAutocomplete, { contacts, value: '', onChange, onAddNew }));
    await type('dur');
    await key(input(), 'Enter');
    expect(onChange).toHaveBeenCalledWith('c1');
    await type('inconnu');
    await key(input(), 'Enter');
    expect(onAddNew).not.toHaveBeenCalled();
    await click(options()[0]);
    expect(onAddNew).toHaveBeenCalledWith('inconnu');
  });

  it('ne s\'ouvre pas au seul focus', async () => {
    await render(h(ContactAutocomplete, { contacts, value: '', onChange: vi.fn() }));
    await act(async () => input().focus());
    expect(options()).toHaveLength(0);
  });

  it('Échap ferme la liste, puis seulement la fenêtre', async () => {
    const onClose = vi.fn();
    await render(h(ModalShell, { title: 'Affaire', onClose, children: h(ContactAutocomplete, { contacts, value: '', onChange: vi.fn() }) }));
    await click(input());
    expect(options().length).toBeGreaterThan(0);
    await key(input(), 'Escape');
    expect(options()).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
    await key(input(), 'Escape');
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('MultiSelectDropdown', () => {
  it('parcourt les cases aux flèches et Échap laisse la fenêtre ouverte', async () => {
    const onClose = vi.fn(); const onChange = vi.fn();
    const select = h(MultiSelectDropdown, { options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], selected: [], onChange, placeholder: 'Lots', searchable: true, ariaLabel: 'Lots' });
    await render(h(ModalShell, { title: 'Affaire', onClose, children: select }));
    await click(document.querySelector('[aria-label="Lots"]')!);
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(boxes).toHaveLength(2);
    await key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement).toBe(boxes[0]);
    await key(boxes[0], 'ArrowDown');
    expect(document.activeElement).toBe(boxes[1]);
    await click(boxes[1]);
    expect(onChange).toHaveBeenCalledWith(['b']);
    await key(boxes[1], 'Escape');
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(0);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('ContactModal ouverte depuis une autre fenêtre', () => {
  it('n\'envoie pas le formulaire parent et demande avant de perdre la saisie', async () => {
    const envoiParent = vi.fn((e: React.FormEvent) => e.preventDefault());
    const onClose = vi.fn(); const onSuccess = vi.fn(); const fermerParent = vi.fn();
    const ecran = (isOpen: boolean) => h(ModalShell, {
      title: 'Affaire', onClose: fermerParent,
      children: h('form', { onSubmit: envoiParent }, h(ContactModal, { isOpen, onClose, onSuccess })),
    });
    await render(ecran(false));
    await render(ecran(true));
    await click(document.querySelector('#saisir')!);
    await key(document.activeElement!, 'Escape');
    expect(document.querySelector('[role="alertdialog"]')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(fermerParent).not.toHaveBeenCalled();
    const form = document.querySelector('#saisir')!.closest('form')!;
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
    expect(onSuccess).toHaveBeenCalledOnce();
    expect(envoiParent).not.toHaveBeenCalled();
  });
});
