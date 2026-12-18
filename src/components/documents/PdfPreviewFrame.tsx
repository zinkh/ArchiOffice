// Aperçu en direct d'un PDF construit par jsPDF : le document est régénéré peu
// après chaque changement (`cle`), puis affiché tel qu'il sera exporté. Pas de
// second moteur de rendu : ce que l'on voit est le fichier qui part.
import { useEffect, useRef, useState } from 'react';
import { IconAlertTriangle, IconLoader2 } from '@tabler/icons-react';

interface PdfPreviewFrameProps {
  /** Construit le document ; rend null quand il n'y a rien à montrer. */
  construire: () => Promise<{ output: (type: 'blob') => Blob } | null>;
  /** Change dès que le contenu change : relance la construction (après un court délai). */
  cle: string;
  titre: string;
  delaiMs?: number;
  className?: string;
}

export function PdfPreviewFrame({ construire, cle, titre, delaiMs = 400, className }: PdfPreviewFrameProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  const construireRef = useRef(construire);
  construireRef.current = construire;

  useEffect(() => {
    let annule = false;
    setEnCours(true);
    const minuteur = window.setTimeout(async () => {
      try {
        const pdf = await construireRef.current();
        if (annule) return;
        const nouvelle = pdf ? URL.createObjectURL(pdf.output('blob')) : null;
        setUrl(prec => { if (prec) URL.revokeObjectURL(prec); return nouvelle; });
        setErreur(null);
      } catch (e) {
        if (annule) return;
        console.error('[aperçu PDF]', e);
        setErreur((e as { message?: string } | null)?.message || 'Aperçu impossible.');
      } finally {
        if (!annule) setEnCours(false);
      }
    }, delaiMs);
    return () => { annule = true; window.clearTimeout(minuteur); };
  }, [cle, delaiMs]);

  // Libère le dernier aperçu au démontage.
  const urlRef = useRef(url);
  urlRef.current = url;
  useEffect(() => () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }, []);

  return (
    <div className={`relative overflow-hidden ${className ?? ''}`} style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', borderRadius: 8 }}>
      {url && <iframe src={`${url}#toolbar=0&navpanes=0&view=FitH`} title={titre} className="w-full h-full block" style={{ border: 0 }} />}
      {enCours && (
        <div className="absolute top-2 right-2 flex items-center gap-1.5 px-2 py-1 text-[0.6875rem] font-semibold"
          style={{ background: 'var(--tblr-surface)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)', borderRadius: 4 }}>
          <IconLoader2 size={14} className="animate-spin" /> Mise à jour de l’aperçu
        </div>
      )}
      {erreur && (
        <div role="alert" className="absolute inset-x-2 bottom-2 flex items-center gap-2 p-2 text-xs"
          style={{ background: 'var(--tblr-surface)', color: 'var(--tblr-danger)', border: '1px solid var(--tblr-border)', borderRadius: 4 }}>
          <IconAlertTriangle size={16} /> {erreur}
        </div>
      )}
    </div>
  );
}
