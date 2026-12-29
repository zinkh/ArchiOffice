import { useSyncExternalStore } from 'react';

/**
 * Emplacement du sélecteur de section dans le fil d'Ariane (téléphone). Le fil d'Ariane vit dans la coquille de
 * l'application, le sélecteur dans la fiche affaire (il dépend de la mission chantier et du contrat) : la fiche y
 * dépose son bouton par un portail. `null` tant que le fil d'Ariane n'est pas affiché.
 */
let slot: HTMLElement | null = null;
const listeners = new Set<() => void>();

/** Référence stable à poser sur l'élément d'accueil. */
export function setProjectSectionSlot(element: HTMLElement | null): void {
  if (slot === element) return;
  slot = element;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useProjectSectionSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribe, () => slot, () => null);
}
