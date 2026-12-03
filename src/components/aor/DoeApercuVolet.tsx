// Aperçu d'un document du DOE (PDF, image, tableur, Word) dans un volet fixé à droite, au lieu d'un
// téléchargement ou d'un nouvel onglet. Monté à la racine de la page (portail) : un parent transformé
// deviendrait le repère de l'élément `fixed`. Sur ordinateur, les fenêtres ouvertes se décalent pour
// rester visibles à côté (variable `--volet-droit`, voir `.modal-voile` dans index.css).
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import ApercuDocumentDialog, { octetsDepuisUrl } from '../ApercuDocumentDialog';
import { openSignedUrl, resolveSignedUrl } from '../../lib/signedStorageUrl';

export interface DocumentApercu {
  name: string;
  /** Référence de stockage (`file_url`), résolue en URL signée à l'ouverture. */
  file_url: string;
}

const LARGEUR_VOLET = 'min(50rem, 46vw)';

export function DoeApercuVolet({ document: doc, onClose }: { document: DocumentApercu | null; onClose: () => void }) {
  useEffect(() => {
    if (!doc || typeof window === 'undefined' || !window.matchMedia?.('(min-width: 1024px)').matches) return;
    const racine = window.document.documentElement;
    racine.style.setProperty('--volet-droit', LARGEUR_VOLET);
    return () => { racine.style.removeProperty('--volet-droit'); };
  }, [doc]);

  if (!doc) return null;
  return createPortal(
    <ApercuDocumentDialog
      key={doc.file_url}
      variante="volet"
      nom={doc.name}
      charger={async () => octetsDepuisUrl(await resolveSignedUrl(doc.file_url))}
      onOuvrir={() => void openSignedUrl(doc.file_url)}
      onClose={onClose}
    />,
    window.document.body,
  );
}
