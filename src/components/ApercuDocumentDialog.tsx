// Aperçu d'un document sans quitter l'écran : PDF et images affichés par le navigateur, tableurs en
// tableau (une feuille à la fois), Word et OpenDocument en texte. Partagé par les offres reçues de
// l'ACT (avec ses gestes de traitement et la navigation d'une pièce à l'autre) et par la GED.
// Le fichier est lu seulement à l'ouverture et jamais modifié ; au-delà de 25 Mo, ou pour un format
// que l'on ne sait pas lire, la fenêtre propose « Ouvrir » plutôt qu'un aperçu.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconChevronLeft, IconChevronRight, IconExternalLink, IconLoader2, IconX } from '@tabler/icons-react';
import { useEscapeKey } from '../hooks/useEscapeKey';
import { cn } from '../lib/utils';
import {
  APERCU_MAX_COLONNES, APERCU_MAX_LIGNES, APERCU_MAX_OCTETS, APERCU_MAX_PARAGRAPHES,
  feuillesApercu, mimeApercu, paragraphesApercu, typeApercu, type FeuilleApercu,
} from '../lib/apercuDocument';

/** Octets d'une URL signée (le jeton est dans l'URL : pas d'en-tête d'authentification à ajouter). */
export async function octetsDepuisUrl(url: string): Promise<ArrayBuffer> {
  const res = await ((window as any)._originalFetch || window.fetch)(url);
  if (!res.ok) throw new Error('Le fichier n’a pas pu être récupéré depuis l’espace de stockage.');
  const annonce = Number(res.headers.get('content-length'));
  if (annonce > APERCU_MAX_OCTETS) throw new Error('trop_gros');
  const octets: ArrayBuffer = await res.arrayBuffer();
  if (octets.byteLength > APERCU_MAX_OCTETS) throw new Error('trop_gros');
  return octets;
}

type Contenu =
  | { type: 'pdf' | 'image'; url: string }
  | { type: 'tableur'; feuilles: FeuilleApercu[] }
  | { type: 'texte'; paragraphes: string[]; tronque: boolean }
  | { type: 'inconnu'; raison?: string };

type Etat = { phase: 'chargement' } | { phase: 'erreur'; message: string } | { phase: 'pret'; contenu: Contenu };

export interface ApercuDocumentProps {
  nom: string;
  mime?: string | null;
  titre?: string;
  sousTitre?: string;
  /** Les octets du fichier. L'appelant remonte la fenêtre (`key`) quand le document change. */
  charger: () => Promise<ArrayBuffer>;
  onClose: () => void;
  /** Ouverture dans un nouvel onglet, proposée quand l'aperçu est impossible. */
  onOuvrir?: () => void;
  /** Gestes de traitement du document (pied de la fenêtre). */
  actions?: ReactNode;
  /** Pièce précédente / suivante : flèches du clavier comprises. */
  navigation?: { position: string; precedent?: () => void; suivant?: () => void };
  /** `volet` : panneau fixé à droite, sans voile, qui laisse l'écran utilisable à côté. */
  variante?: 'fenetre' | 'volet';
}

const BOUTON = 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-40';

export default function ApercuDocumentDialog({ nom, mime, titre, sousTitre, charger, onClose, onOuvrir, actions, navigation, variante = 'fenetre' }: ApercuDocumentProps) {
  const volet = variante === 'volet';
  const [etat, setEtat] = useState<Etat>({ phase: 'chargement' });
  const [feuilleActive, setFeuilleActive] = useState(0);
  const chargerRef = useRef(charger);
  chargerRef.current = charger;
  // Un volet ne réagit pas à Échap : la fenêtre ouverte à côté l'attend pour se fermer.
  useEscapeKey(!volet, onClose);

  useEffect(() => {
    let annule = false;
    let urlObjet: string | null = null;
    (async () => {
      try {
        const type = typeApercu(nom, mime);
        if (type === 'inconnu') { setEtat({ phase: 'pret', contenu: { type: 'inconnu' } }); return; }
        const octets = await chargerRef.current();
        if (annule) return;
        let contenu: Contenu;
        if (type === 'pdf' || type === 'image') {
          urlObjet = URL.createObjectURL(new Blob([octets], { type: mimeApercu(nom, mime) }));
          contenu = { type, url: urlObjet };
        } else if (type === 'tableur') {
          contenu = { type, feuilles: await feuillesApercu(octets) };
        } else {
          const lu = await paragraphesApercu(octets, nom);
          contenu = { type, paragraphes: lu.paragraphes, tronque: lu.tronque };
        }
        if (annule) { if (urlObjet) URL.revokeObjectURL(urlObjet); return; }
        setEtat({ phase: 'pret', contenu });
      } catch (e: any) {
        if (annule) return;
        if (e?.message === 'trop_gros') setEtat({ phase: 'pret', contenu: { type: 'inconnu', raison: 'Ce fichier est trop volumineux pour un aperçu (25 Mo au plus).' } });
        else setEtat({ phase: 'erreur', message: e?.message || 'L’aperçu n’a pas pu être préparé.' });
      }
    })();
    return () => { annule = true; if (urlObjet) URL.revokeObjectURL(urlObjet); };
  }, [nom, mime]);

  // Flèches gauche / droite : pièce précédente / suivante, sauf pendant une saisie.
  useEffect(() => {
    if (!navigation) return;
    const onKey = (e: KeyboardEvent) => {
      const cible = e.target as HTMLElement | null;
      if (cible && /^(INPUT|TEXTAREA|SELECT)$/.test(cible.tagName)) return;
      if (e.key === 'ArrowLeft' && navigation.precedent) { e.preventDefault(); navigation.precedent(); }
      if (e.key === 'ArrowRight' && navigation.suivant) { e.preventDefault(); navigation.suivant(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigation]);

  const muted = { color: 'var(--tblr-muted)' } as const;
  const contenu = etat.phase === 'pret' ? etat.contenu : null;
  const feuille = contenu?.type === 'tableur' ? contenu.feuilles[Math.min(feuilleActive, contenu.feuilles.length - 1)] : null;

  return (
    <div className={volet ? 'fixed inset-y-0 right-0 z-[55] flex w-full lg:w-[min(50rem,46vw)]' : 'fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-2 sm:p-4'} onClick={volet ? undefined : onClose}>
      <div
        role={volet ? 'complementary' : 'dialog'} aria-modal={volet ? undefined : true} aria-label={`Aperçu de ${titre || nom}`}
        className={volet ? 'w-full h-full flex flex-col overflow-hidden' : 'rounded-lg w-full max-w-5xl h-[92dvh] flex flex-col overflow-hidden'}
        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
        onClick={e => e.stopPropagation()}
      >
        <div className="px-4 py-3 flex items-start justify-between gap-3" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          <div className="min-w-0">
            <h3 className="text-sm font-bold break-words" style={{ color: 'var(--tblr-text)' }}>{titre || nom}</h3>
            {(sousTitre || titre) && <p className="text-[0.6875rem] break-words" style={muted}>{[titre ? nom : null, sousTitre].filter(Boolean).join(' · ')}</p>}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {navigation && (
              <>
                <button type="button" className={BOUTON} disabled={!navigation.precedent} onClick={navigation.precedent} aria-label="Pièce précédente" title="Pièce précédente (flèche gauche)"><IconChevronLeft size={14} /></button>
                <span className="text-[0.6875rem] tabular-nums px-1" style={muted} aria-live="polite">{navigation.position}</span>
                <button type="button" className={BOUTON} disabled={!navigation.suivant} onClick={navigation.suivant} aria-label="Pièce suivante" title="Pièce suivante (flèche droite)"><IconChevronRight size={14} /></button>
              </>
            )}
            <button type="button" onClick={onClose} aria-label="Fermer l’aperçu" className="ml-2" style={muted}><IconX size={18} /></button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-auto" style={{ background: 'var(--tblr-surface-2, var(--tblr-surface))' }}>
          {etat.phase === 'chargement' && (
            <p className="h-full flex items-center justify-center gap-2 text-xs" style={muted}><IconLoader2 size={16} className="animate-spin" /> Préparation de l’aperçu…</p>
          )}
          {etat.phase === 'erreur' && <p role="alert" className="p-6 text-xs text-red-600 dark:text-red-400">{etat.message}</p>}
          {contenu?.type === 'pdf' && <iframe src={contenu.url} title={`Aperçu de ${nom}`} className="w-full h-full border-0 bg-white" />}
          {contenu?.type === 'image' && <img src={contenu.url} alt={nom} className="max-w-full mx-auto block p-3" />}
          {contenu?.type === 'tableur' && (
            <div className="p-3 space-y-2">
              {contenu.feuilles.length === 0 ? <p className="text-xs" style={muted}>Ce classeur ne contient aucune donnée.</p> : (
                <>
                  {contenu.feuilles.length > 1 && (
                    <div className="flex flex-wrap gap-1" role="tablist" aria-label="Feuilles du classeur">
                      {contenu.feuilles.map((f, i) => (
                        <button key={f.nom} type="button" role="tab" aria-selected={i === feuilleActive} onClick={() => setFeuilleActive(i)}
                          className={cn('px-2 py-1 rounded-md text-[0.6875rem] font-bold', i === feuilleActive ? 'bg-[var(--tblr-primary)] text-white' : 'bg-zinc-100 dark:bg-zinc-800')}>
                          {f.nom}
                        </button>
                      ))}
                    </div>
                  )}
                  {feuille && (
                    <div className="overflow-auto rounded-lg" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
                      <table className="text-[0.6875rem] border-collapse">
                        <tbody>
                          {feuille.lignes.map((l, i) => (
                            <tr key={i} className={i === 0 ? 'font-bold' : undefined}>
                              {l.map((c, j) => <td key={j} className="px-2 py-1 align-top max-w-[22rem] break-words" style={{ borderBottom: '1px solid var(--tblr-border)', borderRight: '1px solid var(--tblr-border)' }}>{c}</td>)}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {feuille?.tronquee && <p className="text-[0.6875rem]" style={muted}>Aperçu limité aux {APERCU_MAX_LIGNES} premières lignes et {APERCU_MAX_COLONNES} premières colonnes : le fichier complet s’ouvre avec « Ouvrir ».</p>}
                </>
              )}
            </div>
          )}
          {contenu?.type === 'texte' && (
            <div className="p-4 max-w-3xl mx-auto space-y-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
              {contenu.paragraphes.length === 0 ? <p className="text-xs" style={muted}>Aucun texte lisible dans ce document.</p> : contenu.paragraphes.map((p, i) => <p key={i} className="break-words whitespace-pre-wrap">{p}</p>)}
              {contenu.tronque && <p className="text-[0.6875rem]" style={muted}>Aperçu limité aux {APERCU_MAX_PARAGRAPHES} premiers paragraphes. Le texte est affiché sans mise en page : « Ouvrir » donne le document complet.</p>}
            </div>
          )}
          {contenu?.type === 'inconnu' && (
            <p className="p-6 text-xs" style={muted}>{contenu.raison || 'Ce format ne peut pas être affiché ici.'}{onOuvrir ? ' Utilisez « Ouvrir » pour le consulter.' : ''}</p>
          )}
        </div>

        <div className="px-4 py-3 flex flex-wrap items-center justify-end gap-2" style={{ borderTop: '1px solid var(--tblr-border)' }}>
          {actions}
          {onOuvrir && <button type="button" className={BOUTON} onClick={onOuvrir}><IconExternalLink size={13} /> Ouvrir</button>}
          {!volet && <button type="button" className={BOUTON} onClick={onClose}>Fermer</button>}
        </div>
      </div>
    </div>
  );
}
