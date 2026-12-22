// Espace public de dépôt des offres : la page qu'ouvre une entreprise consultée
// depuis son lien personnel. Sans compte : le jeton du lien (/depot/:token) est
// la seule clé. Sobre à dessein, et lisible sur téléphone (un artisan dépose
// souvent son devis depuis son chantier).
//
// Deux manières de remettre une offre, cumulables : la saisir en ligne ou
// déposer des documents (PDF, Word, Excel, ODS, ODT). Rien n'est intégré aux
// offres du cabinet sans validation de l'architecte.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  IconAlertTriangle, IconCheck, IconDownload, IconExternalLink, IconFilePlus, IconLoader2, IconPlus, IconTrash, IconUpload,
} from '@tabler/icons-react';
import {
  DEPOT_ACCEPT, DEPOT_KIND_LABELS, DEPOT_TABLEURS, MAX_DEPOT_OCTETS, MAX_FICHIER_OCTETS, MAX_FICHIERS_PAR_DEPOT,
  MAX_LIGNES_SAISIE, controlerLot, extensionDe, formatOctets, validerSaisie, type DepotKind,
} from '../lib/consultationDepot';
import { euros, formaterDate, formaterDateHeure } from '../lib/depotAffichage';
import { libelleVisite } from '../lib/actVisites';
import type { ChoixQuantite } from '../lib/quantitesConfirmation';
import { MAX_OBJET_CARACTERES, MAX_QUESTION_CARACTERES, validerQuestion } from '../lib/depotQuestions';

interface Contexte {
  operation: string | null;
  entreprise: string;
  cabinet: { nom: string | null; logo: string | null; adresse: string | null; email: string | null; telephone: string | null };
  lots: Array<{ id: string; lot_number: string; lot_title: string }>;
  deadline_at: string | null;
  en_retard: boolean;
  instructions: string | null;
  pieces: Array<{ id: string; nom: string; taille: number | null }>;
  /** Pièces du DCE qui concernent cette entreprise (`lots` nul = tous les lots), avec leurs fichiers. */
  dce?: Array<{
    id: string; nom: string; type_doc: string; lots: string[] | null;
    fichiers: Array<{ id: string; nom: string; taille: number | null }>;
    /** Liens externes d'un dossier partagé (https, assainis par le serveur). */
    liens?: Array<{ libelle: string; url: string }>;
  }>;
  depots: Array<{ id: string; lot_id: string | null; kind: DepotKind; version: number; nom: string | null; taille: number | null; hors_delai: boolean; recu_le: string }>;
  /** Visite de site : le créneau de l'entreprise, à défaut les créneaux proposés (jamais une visite échue ; `confirmable` : pas encore commencée). */
  visite?: { creneau: string | null; propositions: string[]; lieu: string | null; consignes: string | null; confirmable?: boolean; confirmee_le?: string | null } | null;
  /** Questions de l'entreprise (avec la réponse du cabinet quand elle existe) et réponses rendues publiques. */
  questions?: {
    date_limite: string | null; ouvertes: boolean;
    mes_questions: Array<{ id: string; objet: string | null; question: string; lot_id: string | null; envoyee_le: string; reponse: string | null; reponse_le: string | null }>;
    reponses_publiques: Array<{ id: string; objet: string | null; question: string; reponse: string; reponse_le: string | null }>;
  } | null;
  /** Additifs au DCE qui concernent cette entreprise (du plus récent au plus ancien) et date de son accusé de réception. */
  additifs?: Array<{ id: string; numero: number; date: string; motif: string; pieces: Array<{ libelle: string; indice: string | null }>; accuse_le: string | null }>;
  /** Quantités que le cabinet demande de confirmer (présent seulement après sa demande), avec la réponse déjà donnée. */
  quantites?: {
    demandees_le: string;
    lots: Array<{ lot: string; lignes: Array<{
      ligne_id: string; code: string; titre: string; unite: string; quantite_dossier: number; quantite_entreprise: number;
      reponse: { choix: ChoixQuantite; quantite: number | null } | null;
    }> }>;
  } | null;
  /** Tout le dossier en une archive : nombre de fichiers et taille connue ; absent s'il n'y a rien à rassembler. */
  dossier_zip?: { fichiers: number; taille: number | null } | null;
}

interface Recu { recu_le: string; hors_delai: boolean; accuse_envoye: boolean; elements: string[]; empreintes: string[] }

const CHAMP = 'w-full text-sm px-3 py-2 border rounded-lg outline-none focus:ring-2 focus:ring-zinc-500';
const CHAMP_STYLE = { background: 'var(--tblr-surface)', borderColor: 'var(--tblr-border)', color: 'var(--tblr-text)' } as const;
/** Bouton d'action de la page : bleu, seule couleur qui dit « action » (DESIGN.md), et assez haut pour le doigt. */
const BOUTON = 'btn btn-primary justify-center gap-2 px-4 py-2.5 font-bold whitespace-normal disabled:opacity-50 min-h-11';

const appelPublic = (url: string, init?: RequestInit) => ((window as any)._originalFetch || window.fetch)(url, init);

async function lireReponse(res: Response): Promise<any> {
  const corps = await res.json().catch(() => ({}));
  if (!res.ok) { const e: any = new Error(corps?.error || 'Une erreur est survenue.'); e.status = res.status; e.corps = corps; throw e; }
  return corps;
}

/** Nom du fichier annoncé par le serveur (Content-Disposition), à défaut un nom neutre. */
function nomFichierReponse(res: Response): string {
  const entete = res.headers.get('Content-Disposition') || '';
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(entete)?.[1];
  if (utf8) { try { return decodeURIComponent(utf8); } catch { /* repli ci-dessous */ } }
  return /filename="([^"]+)"/i.exec(entete)?.[1] || 'Dossier de consultation.zip';
}

/**
 * Ligne de téléchargement (ou de lien externe). Le nom est un lien bleu souligné et l'action est écrite en toutes
 * lettres : sur téléphone, sans survol, un simple nom de fichier ne se lisait pas comme un lien.
 */
function LigneLien({ href, nom, detail, externe = false }: { href: string; nom: string; detail?: string | null; externe?: boolean }) {
  const Icone = externe ? IconExternalLink : IconDownload;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="press flex items-center gap-3 px-3 py-2.5 text-sm min-h-11">
      <span className="flex-1 min-w-0">
        <span className="block font-semibold underline underline-offset-2 break-words" style={{ color: 'var(--tblr-primary)' }}>{nom}</span>
        {detail && <span className="block text-xs break-all" style={{ color: 'var(--tblr-muted)' }}>{detail}</span>}
      </span>
      <span className="shrink-0 inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-bold"
        style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)', border: '1px solid var(--tblr-primary)' }}>
        <Icone size={15} aria-hidden /> {externe ? 'Ouvrir' : 'Télécharger'}
      </span>
    </a>
  );
}

/**
 * Bouton « tout le dossier en une fois ». Un simple lien afficherait une page d'erreur brute au
 * premier refus (archive trop lourde, serveur occupé) : on télécharge donc par fetch et l'on dit
 * clairement ce qui se passe, la préparation de l'archive pouvant prendre quelques secondes.
 */
function TelechargerDossier({ base, zip }: { base: string; zip: NonNullable<Contexte['dossier_zip']> }) {
  const [etat, setEtat] = useState<'repos' | 'prepare'>('repos');
  const [erreur, setErreur] = useState<string | null>(null);
  const telecharger = async () => {
    setEtat('prepare'); setErreur(null);
    try {
      const res = await appelPublic(`${base}/dossier.zip`);
      if (!res.ok) { const corps = await res.json().catch(() => ({})); throw new Error(corps?.error || 'Le téléchargement a échoué.'); }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = nomFichierReponse(res);
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e: any) {
      setErreur(e?.message || 'Le téléchargement a échoué.');
    } finally {
      setEtat('repos');
    }
  };
  return (
    <section aria-label="Tout le dossier de consultation" className="space-y-2">
      <button type="button" onClick={telecharger} disabled={etat === 'prepare'}
        className={`${BOUTON} w-full sm:w-auto`}>
        {etat === 'prepare' ? <IconLoader2 size={16} className="animate-spin" aria-hidden /> : <IconDownload size={16} aria-hidden />}
        {etat === 'prepare' ? 'Préparation de l’archive…' : 'Télécharger tout le dossier en une fois (zip)'}
      </button>
      <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
        {zip.fichiers} fichier{zip.fichiers > 1 ? 's' : ''}{zip.taille ? ` · environ ${formatOctets(zip.taille)}` : ''}, rangés par pièce. Les liens externes sont listés dans l’archive.
      </p>
      {erreur && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{erreur}</p>}
    </section>
  );
}

function VisiteDeSite({ visite, base, onChange }: { visite: NonNullable<Contexte['visite']>; base: string; onChange: () => void }) {
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const confirmer = async () => {
    setEnvoi(true); setErreur(null);
    try { await lireReponse(await appelPublic(`${base}/visite/confirmer`, { method: 'POST' })); onChange(); }
    catch (e: any) { setErreur(e?.message || 'La confirmation a échoué.'); }
    finally { setEnvoi(false); }
  };
  return (
    <section aria-label="Visite de site" className="space-y-2">
      <h2 className="text-sm font-bold uppercase tracking-wider">Visite de site</h2>
      <div className="rounded-lg px-3 py-2.5 text-sm space-y-1" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
        {visite.creneau
          ? <p>Votre visite est fixée au <strong>{libelleVisite(visite.creneau)}</strong>.</p>
          : (
            <>
              <p>Créneaux de visite proposés. Merci d’indiquer au cabinet celui que vous retenez :</p>
              <ul className="list-disc pl-5">{visite.propositions.map(d => <li key={d}><strong>{libelleVisite(d)}</strong></li>)}</ul>
            </>
          )}
        {visite.lieu && <p>Lieu : {visite.lieu}</p>}
        {visite.consignes && <p className="whitespace-pre-line">Consignes : {visite.consignes}</p>}
        {visite.creneau && (visite.confirmee_le
          ? <p className="flex items-center gap-1.5 text-emerald-800 dark:text-emerald-200"><IconCheck size={15} aria-hidden /> Présence confirmée le {formaterDateHeure(visite.confirmee_le)}.</p>
          : visite.confirmable && (
            <button type="button" onClick={confirmer} disabled={envoi} className={`${BOUTON} mt-1`}>
              {envoi ? <IconLoader2 size={16} className="animate-spin" aria-hidden /> : <IconCheck size={16} aria-hidden />} Confirmer ma présence
            </button>
          ))}
        {erreur && <p role="alert" className="text-red-700 dark:text-red-300">{erreur}</p>}
      </div>
    </section>
  );
}


const nombre = (n: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: 6 });

/**
 * Quantités à confirmer : pour chaque poste dont la quantité de l'entreprise diffère du dossier, elle reprend celle du
 * dossier, maintient la sienne ou en propose une autre. Sa réponse est transmise au cabinet et ne modifie jamais son offre.
 */
function QuantitesAConfirmer({ base, quantites, onEnvoyee }: { base: string; quantites: NonNullable<Contexte['quantites']>; onEnvoyee: () => void }) {
  type Choix = { choix: ChoixQuantite | ''; quantite: string };
  const lignes = quantites.lots.flatMap(l => l.lignes);
  const [saisies, setSaisies] = useState<Record<string, Choix>>(() => Object.fromEntries(lignes.map(l => [
    l.ligne_id, l.reponse ? { choix: l.reponse.choix, quantite: l.reponse.quantite != null ? String(l.reponse.quantite).replace('.', ',') : '' } : { choix: '', quantite: '' },
  ])));
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const maj = (id: string, c: Partial<Choix>) => { setOk(false); setSaisies(prev => ({ ...prev, [id]: { ...prev[id], ...c } })); };
  const reste = lignes.filter(l => !saisies[l.ligne_id]?.choix).length;

  const envoyer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reste > 0) { setErreur(`Indiquez votre choix pour les ${reste} poste${reste > 1 ? 's' : ''} restant${reste > 1 ? 's' : ''}.`); return; }
    const reponses = lignes.map(l => {
      const c = saisies[l.ligne_id];
      return c.choix === 'autre' ? { ligne_id: l.ligne_id, choix: 'autre', quantite: Number(c.quantite.replace(',', '.')) } : { ligne_id: l.ligne_id, choix: c.choix };
    });
    if (reponses.some(r => r.choix === 'autre' && (!Number.isFinite(r.quantite) || (r.quantite as number) < 0))) {
      setErreur('Indiquez une quantité positive pour les postes où vous proposez une autre quantité.'); return;
    }
    setEnvoi(true); setErreur(null);
    try {
      await lireReponse(await appelPublic(`${base}/quantites`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reponses }),
      }));
      setOk(true); onEnvoyee();
    } catch (err: any) {
      setErreur(err?.message || 'Votre réponse n’a pas pu être envoyée.');
    } finally { setEnvoi(false); }
  };

  return (
    <section aria-label="Quantités à confirmer" className="space-y-3">
      <h2 className="text-sm font-bold uppercase tracking-wider">Quantités à confirmer</h2>
      <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>
        Votre offre est chiffrée sur des quantités différentes de celles du dossier. Pour chaque poste, indiquez la quantité à retenir. Votre réponse est transmise au cabinet, qui l’examine : elle ne modifie pas votre offre d’elle-même.
      </p>
      <form onSubmit={envoyer} className="space-y-4">
        {quantites.lots.map(l => (
          <div key={l.lot} className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{l.lot}</h3>
            <ul className="space-y-2">
              {l.lignes.map(x => {
                const c = saisies[x.ligne_id];
                const nom = `quantite-${x.ligne_id}`;
                return (
                  <li key={x.ligne_id} className="rounded-lg px-3 py-2.5 text-sm space-y-1.5" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
                    <p><strong>{x.code}</strong> {x.titre}</p>
                    <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
                      Votre offre : {nombre(x.quantite_entreprise)} {x.unite} · Dossier : {nombre(x.quantite_dossier)} {x.unite}
                    </p>
                    <fieldset className="space-y-1">
                      <legend className="sr-only">Quantité retenue pour {x.code} {x.titre}</legend>
                      <label className="flex items-center gap-2"><input type="radio" name={nom} checked={c.choix === 'moe'} onChange={() => maj(x.ligne_id, { choix: 'moe' })} /> Je reprends la quantité du dossier ({nombre(x.quantite_dossier)} {x.unite})</label>
                      <label className="flex items-center gap-2"><input type="radio" name={nom} checked={c.choix === 'maintenue'} onChange={() => maj(x.ligne_id, { choix: 'maintenue' })} /> Je maintiens ma quantité ({nombre(x.quantite_entreprise)} {x.unite})</label>
                      <label className="flex items-center gap-2 flex-wrap"><input type="radio" name={nom} checked={c.choix === 'autre'} onChange={() => maj(x.ligne_id, { choix: 'autre' })} /> Je propose une autre quantité
                        <input type="text" inputMode="decimal" aria-label={`Autre quantité pour ${x.code}`} disabled={c.choix !== 'autre'} value={c.quantite}
                          onChange={ev => maj(x.ligne_id, { quantite: ev.target.value })}
                          className="w-28 rounded-md px-2 py-1 text-sm" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }} /> {x.unite}
                      </label>
                    </fieldset>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        <button type="submit" disabled={envoi} className={BOUTON}>
          {envoi ? <IconLoader2 size={16} className="animate-spin" aria-hidden /> : <IconCheck size={16} aria-hidden />} Envoyer ma réponse
        </button>
        {ok && <p role="status" className="flex items-center gap-1.5 text-emerald-800 dark:text-emerald-200 text-sm"><IconCheck size={15} aria-hidden /> Votre réponse a été transmise au cabinet.</p>}
        {erreur && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{erreur}</p>}
      </form>
    </section>
  );
}

/** Poser une question au cabinet, suivre les réponses, lire les réponses publiées pour tous. */
function QuestionsEntreprise({ base, ctx, onEnvoyee }: { base: string; ctx: Contexte; onEnvoyee: () => void }) {
  const q = ctx.questions;
  const [objet, setObjet] = useState('');
  const [texte, setTexte] = useState('');
  const [lotId, setLotId] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoyee, setEnvoyee] = useState(false);
  if (!q) return null;
  const lotLibelle = (id: string | null) => { const l = ctx.lots.find(x => x.id === id); return l ? `Lot ${l.lot_number} ${l.lot_title}` : null; };

  const poser = async (e: React.FormEvent) => {
    e.preventDefault();
    const controle = validerQuestion({ objet, question: texte });
    if (!controle.ok) { setErreur(controle.raison); return; }
    setEnvoi(true); setErreur(null); setEnvoyee(false);
    try {
      await lireReponse(await appelPublic(`${base}/questions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objet, question: texte, lot_id: lotId || null }),
      }));
      setObjet(''); setTexte(''); setLotId(''); setEnvoyee(true); onEnvoyee();
    } catch (err: any) {
      setErreur(err?.message || 'La question n’a pas pu être envoyée.');
    } finally { setEnvoi(false); }
  };

  return (
    <section aria-label="Questions" className="space-y-3">
      <h2 className="text-sm font-bold uppercase tracking-wider">Questions au maître d’œuvre</h2>
      {q.ouvertes ? (
        <form onSubmit={poser} className="space-y-2 rounded-lg p-3" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
          <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
            {q.date_limite ? <>Questions possibles jusqu’au <strong>{formaterDateHeure(q.date_limite)}</strong>. </> : null}
            Une réponse d’intérêt général peut être communiquée à toutes les entreprises consultées, sans citer votre nom.
          </p>
          <input className={CHAMP} style={CHAMP_STYLE} value={objet} maxLength={MAX_OBJET_CARACTERES} placeholder="Objet (facultatif)" aria-label="Objet de la question" onChange={e => setObjet(e.target.value)} />
          {ctx.lots.length > 1 && (
            <select className={CHAMP} style={CHAMP_STYLE} value={lotId} aria-label="Lot concerné" onChange={e => setLotId(e.target.value)}>
              <option value="">Question générale</option>
              {ctx.lots.map(l => <option key={l.id} value={l.id}>Lot {l.lot_number} : {l.lot_title}</option>)}
            </select>
          )}
          <textarea className={CHAMP} style={CHAMP_STYLE} rows={4} value={texte} maxLength={MAX_QUESTION_CARACTERES} placeholder="Votre question" aria-label="Votre question" onChange={e => setTexte(e.target.value)} />
          <div className="flex items-center gap-3">
            <button type="submit" disabled={envoi || !texte.trim()} className={BOUTON}>
              {envoi ? <IconLoader2 size={16} className="animate-spin" aria-hidden /> : null} Envoyer la question
            </button>
            <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{texte.length} / {MAX_QUESTION_CARACTERES}</span>
          </div>
          {envoyee && <p role="status" className="text-sm text-emerald-800 dark:text-emerald-200 flex items-center gap-1.5"><IconCheck size={15} aria-hidden /> Question envoyée au cabinet.</p>}
          {erreur && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{erreur}</p>}
        </form>
      ) : (
        <p role="status" className="rounded-lg px-3 py-2 text-sm" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
          La date limite des questions est passée{q.date_limite ? <> ({formaterDateHeure(q.date_limite)})</> : null}. Pour une question urgente, contactez directement le cabinet.
        </p>
      )}

      {q.mes_questions.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>Vos questions</h3>
          <ul className="rounded-lg divide-y divide-[var(--tblr-border)]" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
            {q.mes_questions.map(m => (
              <li key={m.id} className="px-3 py-2.5 text-sm space-y-1">
                <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
                  {formaterDate(m.envoyee_le)}{lotLibelle(m.lot_id) ? ` · ${lotLibelle(m.lot_id)}` : ''}{m.objet ? ` · ${m.objet}` : ''}
                </p>
                <p className="whitespace-pre-line break-words">{m.question}</p>
                {m.reponse
                  ? <p className="whitespace-pre-line break-words rounded-md px-2.5 py-1.5 bg-emerald-50 text-emerald-900 dark:bg-emerald-900/20 dark:text-emerald-100"><strong>Réponse{m.reponse_le ? ` du ${formaterDate(m.reponse_le)}` : ''} :</strong> {m.reponse}</p>
                  : <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>En attente de réponse.</p>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {q.reponses_publiques.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>Réponses communiquées à toutes les entreprises</h3>
          <ul className="rounded-lg divide-y divide-[var(--tblr-border)]" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
            {q.reponses_publiques.map(r => (
              <li key={r.id} className="px-3 py-2.5 text-sm space-y-1">
                {r.objet && <p className="font-semibold">{r.objet}</p>}
                <p className="whitespace-pre-line break-words">{r.question}</p>
                <p className="whitespace-pre-line break-words rounded-md px-2.5 py-1.5 bg-emerald-50 text-emerald-900 dark:bg-emerald-900/20 dark:text-emerald-100"><strong>Réponse{r.reponse_le ? ` du ${formaterDate(r.reponse_le)}` : ''} :</strong> {r.reponse}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

export default function DepotOffres() {
  const { token = '' } = useParams<{ token: string }>();
  const base = `/api/public/depot/${encodeURIComponent(token)}`;
  const [ctx, setCtx] = useState<Contexte | null>(null);
  const [fermeture, setFermeture] = useState<string | null>(null);
  const [recu, setRecu] = useState<Recu | null>(null);
  const [erreurRetrait, setErreurRetrait] = useState<string | null>(null);

  const charger = useCallback(async () => {
    try {
      setCtx(await lireReponse(await appelPublic(base)));
      setFermeture(null);
    } catch (e: any) {
      setFermeture(e?.message || 'Ce lien est indisponible.');
    }
  }, [base]);
  useEffect(() => { void charger(); }, [charger]);

  useEffect(() => { document.title = ctx?.operation ? `Remise d'offre : ${ctx.operation}` : "Remise d'offre"; }, [ctx?.operation]);

  if (fermeture) {
    return (
      <main className="min-h-dvh flex items-center justify-center p-6" style={{ background: 'var(--tblr-bg, var(--tblr-surface))', color: 'var(--tblr-text)' }}>
        <div className="max-w-md text-center space-y-2">
          <IconAlertTriangle size={28} className="mx-auto" aria-hidden />
          <h1 className="text-lg font-bold">Espace de dépôt indisponible</h1>
          <p className="text-sm" role="alert" style={{ color: 'var(--tblr-muted)' }}>{fermeture}</p>
        </div>
      </main>
    );
  }
  if (!ctx) {
    return <main className="min-h-dvh flex items-center justify-center" style={{ color: 'var(--tblr-muted)' }}><IconLoader2 className="animate-spin" aria-label="Chargement" /></main>;
  }

  const lotLibelle = (id: string | null) => {
    const l = ctx.lots.find(x => x.id === id);
    return l ? `Lot ${l.lot_number} : ${l.lot_title}` : 'Tous lots';
  };

  const retirer = async (id: string) => {
    setErreurRetrait(null);
    try {
      await lireReponse(await appelPublic(`${base}/depots/${id}`, { method: 'DELETE' }));
      await charger();
    } catch (e: any) {
      setErreurRetrait(e?.message || 'Le retrait a échoué.');
    }
  };

  return (
    <main className="min-h-dvh pb-16" style={{ background: 'var(--tblr-bg, var(--tblr-surface))', color: 'var(--tblr-text)' }}>
      <div className="mx-auto w-full max-w-3xl px-4 sm:px-6 py-6 space-y-6">
        <header className="flex items-center gap-4 pb-4" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          {ctx.cabinet.logo && <img src={ctx.cabinet.logo} alt="" className="h-12 w-auto max-w-[8rem] object-contain dark:bg-white dark:rounded dark:p-1" />}
          <div className="min-w-0">
            <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{ctx.cabinet.nom || 'Maîtrise d’œuvre'}</p>
            <h1 className="text-xl font-bold break-words">{ctx.operation || 'Consultation des entreprises'}</h1>
            <p className="text-sm">Remise de l’offre de <strong>{ctx.entreprise}</strong></p>
          </div>
        </header>

        <section aria-label="Informations" className="space-y-2 text-sm">
          <p>
            {ctx.deadline_at ? <>Date limite de remise : <strong>{formaterDateHeure(ctx.deadline_at)}</strong>.</> : 'Aucune date limite n’est fixée.'}
          </p>
          {ctx.en_retard && (
            <p role="status" className="rounded-lg px-3 py-2 text-sm bg-red-50 text-red-800 dark:bg-red-900/20 dark:text-red-200">
              La date limite est passée. Votre remise sera enregistrée mais signalée « hors délai » au maître d’œuvre.
            </p>
          )}
          {ctx.instructions && <p className="whitespace-pre-line rounded-lg px-3 py-2" style={{ background: 'var(--tblr-surface-2, var(--tblr-surface))', border: '1px solid var(--tblr-border)' }}>{ctx.instructions}</p>}
          {ctx.lots.length > 0 && (
            <p style={{ color: 'var(--tblr-muted)' }}>Lots qui vous sont confiés : {ctx.lots.map(l => `Lot ${l.lot_number} ${l.lot_title}`).join(' ; ')}.</p>
          )}
        </section>

        {(ctx.additifs?.length ?? 0) > 0 && (
          <section aria-label="Modifications du dossier de consultation" className="space-y-2">
            <h2 className="text-sm font-bold uppercase tracking-wider">Modifications du dossier</h2>
            <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>Les pièces ci-dessous ont été modifiées : les versions proposées plus bas sont les dernières.</p>
            <ul className="rounded-lg divide-y divide-[var(--tblr-border)]" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
              {ctx.additifs!.map(a => (
                <li key={a.id} className="px-3 py-2.5 text-sm space-y-1">
                  <p className="font-semibold">Additif n° {a.numero} du {formaterDate(a.date)}</p>
                  <p className="whitespace-pre-line break-words">{a.motif}</p>
                  <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{a.pieces.map(p => `${p.libelle}${p.indice ? ` (indice ${p.indice})` : ''}`).join(' ; ')}</p>
                  {a.accuse_le && <p className="text-xs flex items-center gap-1.5 text-emerald-800 dark:text-emerald-200"><IconCheck size={13} aria-hidden /> Réception confirmée le {formaterDate(a.accuse_le)}</p>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {ctx.visite && <VisiteDeSite visite={ctx.visite} base={base} onChange={() => void charger()} />}

        {ctx.dossier_zip && <TelechargerDossier base={base} zip={ctx.dossier_zip} />}

        {(ctx.dce?.length ?? 0) > 0 && (
          <section aria-label="Dossier de consultation des entreprises" className="space-y-2">
            <h2 className="text-sm font-bold uppercase tracking-wider">Dossier de consultation (DCE)</h2>
            <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
              Les pièces ci-dessous concernent votre consultation. Téléchargez-les ici plutôt que par e-mail : vous êtes sûr de disposer de la dernière version.
            </p>
            <div className="space-y-3">
              {ctx.dce!.map(piece => (
                <div key={piece.id} className="rounded-lg" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
                  <p className="px-3 pt-2.5 text-sm font-semibold break-words">{piece.nom}</p>
                  <p className="px-3 pb-1 text-xs" style={{ color: 'var(--tblr-muted)' }}>
                    {piece.type_doc}{piece.lots === null ? ' · tous les lots' : piece.lots.length ? ` · ${piece.lots.join(' ; ')}` : ''}
                  </p>
                  <ul className="divide-y divide-[var(--tblr-border)]" style={{ borderTop: '1px solid var(--tblr-border)' }}>
                    {piece.fichiers.map(f => (
                      <li key={f.id}>
                        <LigneLien href={`${base}/pieces/${encodeURIComponent(f.id)}`} nom={f.nom} detail={f.taille ? formatOctets(f.taille) : null} />
                      </li>
                    ))}
                    {(piece.liens ?? []).map(l => (
                      <li key={l.url}>
                        <LigneLien href={l.url} nom={l.libelle} detail={new URL(l.url).hostname} externe />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        {ctx.pieces.length > 0 && (
          <section aria-label="Documents de la consultation" className="space-y-2">
            <h2 className="text-sm font-bold uppercase tracking-wider">Documents de la consultation</h2>
            <ul className="rounded-lg divide-y divide-[var(--tblr-border)]" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
              {ctx.pieces.map(p => (
                <li key={p.id}>
                  <LigneLien href={`${base}/pieces/${encodeURIComponent(p.id)}`} nom={p.nom} detail={p.taille ? formatOctets(p.taille) : null} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {recu && (
          <section role="status" aria-live="polite" className="rounded-lg p-4 space-y-1 text-sm bg-emerald-50 text-emerald-900 dark:bg-emerald-900/20 dark:text-emerald-100">
            <p className="font-bold flex items-center gap-2"><IconCheck size={16} aria-hidden /> Remise enregistrée le {formaterDateHeure(recu.recu_le)}</p>
            {recu.hors_delai && <p>Elle est parvenue après la date limite et a été signalée « hors délai ».</p>}
            <ul className="list-disc pl-5 text-xs">{recu.elements.map(e => <li key={e}>{e}</li>)}</ul>
            <p className="text-xs">{recu.accuse_envoye ? 'Un accusé de réception vous a été envoyé par e-mail.' : 'Conservez cette page comme preuve de votre remise : aucun accusé n’a pu être envoyé par e-mail.'}</p>
          </section>
        )}

        {ctx.quantites && <QuantitesAConfirmer base={base} quantites={ctx.quantites} onEnvoyee={() => void charger()} />}

        <QuestionsEntreprise base={base} ctx={ctx} onEnvoyee={() => void charger()} />

        <SaisieEnLigne base={base} ctx={ctx} onRecu={r => { setRecu(r); void charger(); }} />
        <DepotFichiers base={base} ctx={ctx} onRecu={r => { setRecu(r); void charger(); }} />

        {ctx.depots.length > 0 && (
          <section aria-label="Vos remises" className="space-y-2">
            <h2 className="text-sm font-bold uppercase tracking-wider">Vos remises</h2>
            {erreurRetrait && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{erreurRetrait}</p>}
            <ul className="rounded-lg divide-y divide-[var(--tblr-border)]" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
              {ctx.depots.map(d => (
                <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
                  <span className="font-semibold">{DEPOT_KIND_LABELS[d.kind]}</span>
                  <span className="basis-full sm:basis-0 sm:flex-1 min-w-0 break-words">{d.nom || 'Offre saisie en ligne'}</span>
                  <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{lotLibelle(d.lot_id)} · v{d.version} · {formaterDate(d.recu_le)}</span>
                  {d.hors_delai && <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-700">Hors délai</span>}
                  {!ctx.en_retard && (
                    <button type="button" onClick={() => retirer(d.id)} className="p-2 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label={`Retirer cette remise : ${d.nom || 'offre saisie en ligne'}`}>
                      <IconTrash size={15} aria-hidden />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        <footer className="pt-4 text-xs space-y-1" style={{ borderTop: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>
          {[ctx.cabinet.nom, ctx.cabinet.adresse, ctx.cabinet.telephone, ctx.cabinet.email].filter(Boolean).join(' · ') && (
            <p>{[ctx.cabinet.nom, ctx.cabinet.adresse, ctx.cabinet.telephone, ctx.cabinet.email].filter(Boolean).join(' · ')}</p>
          )}
          <p>Ce lien est personnel : ne le transmettez pas. Les documents sont conservés sur l’espace de stockage du maître d’œuvre.</p>
        </footer>
      </div>
    </main>
  );
}

// ── Saisie de l'offre en ligne ───────────────────────────────────────────────

function SaisieEnLigne({ base, ctx, onRecu }: { base: string; ctx: Contexte; onRecu: (r: Recu) => void }) {
  const [lotId, setLotId] = useState(ctx.lots.length === 1 ? ctx.lots[0].id : '');
  const [montant, setMontant] = useState('');
  const [delai, setDelai] = useState('');
  const [observations, setObservations] = useState('');
  const [lignes, setLignes] = useState<Array<{ kind: 'option' | 'variante'; libelle: string; montant: string }>>([]);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const envoyer = async (e: React.FormEvent) => {
    e.preventDefault();
    setErreur(null);
    if (!lotId) return setErreur('Choisissez le lot concerné par cette offre.');
    const corps = { lot_id: lotId, montant_base: montant, delai_semaines: delai, observations, lignes };
    const controle = validerSaisie(corps);
    if (!controle.ok) return setErreur(controle.raison);
    setEnCours(true);
    try {
      const r = await lireReponse(await appelPublic(`${base}/saisie`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) }));
      onRecu({
        recu_le: r.recu_le, hors_delai: r.hors_delai, accuse_envoye: r.accuse_envoye,
        elements: [`Offre saisie en ligne : ${euros(controle.saisie.montant_base)} HT (${lotLibelleDe(ctx, lotId)})`], empreintes: [],
      });
      setMontant(''); setDelai(''); setObservations(''); setLignes([]);
    } catch (err: any) {
      setErreur(err?.message || 'La saisie n’a pas pu être enregistrée.');
    } finally { setEnCours(false); }
  };

  return (
    <section aria-label="Saisir mon offre" className="rounded-lg p-4 space-y-3" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
      <h2 className="text-sm font-bold uppercase tracking-wider">Saisir mon offre en ligne</h2>
      {ctx.lots.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>Aucun lot ne vous est rattaché : déposez vos documents ci-dessous.</p>
      ) : (
        <form onSubmit={envoyer} className="space-y-3">
          <label className="block text-sm">
            <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--tblr-muted)' }}>Lot</span>
            <select className={CHAMP} style={CHAMP_STYLE} value={lotId} onChange={e => setLotId(e.target.value)} required>
              <option value="">Choisir un lot…</option>
              {ctx.lots.map(l => <option key={l.id} value={l.id}>Lot {l.lot_number} : {l.lot_title}</option>)}
            </select>
          </label>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block text-sm">
              <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--tblr-muted)' }}>Montant de base HT (€)</span>
              <input className={CHAMP} style={CHAMP_STYLE} inputMode="decimal" value={montant} onChange={e => setMontant(e.target.value)} placeholder="ex. 12 345,50" required />
            </label>
            <label className="block text-sm">
              <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--tblr-muted)' }}>Délai d’exécution (semaines, facultatif)</span>
              <input className={CHAMP} style={CHAMP_STYLE} inputMode="numeric" value={delai} onChange={e => setDelai(e.target.value)} />
            </label>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold" style={{ color: 'var(--tblr-muted)' }}>Options et variantes (facultatif)</legend>
            {lignes.map((l, i) => (
              <div key={i} className="grid grid-cols-[auto_1fr_8rem_auto] gap-2 items-center">
                <select aria-label="Nature" className={CHAMP} style={CHAMP_STYLE} value={l.kind}
                  onChange={e => setLignes(prev => prev.map((x, j) => j === i ? { ...x, kind: e.target.value as 'option' | 'variante' } : x))}>
                  <option value="option">Option</option><option value="variante">Variante</option>
                </select>
                <input aria-label="Intitulé" className={CHAMP} style={CHAMP_STYLE} placeholder="Intitulé" value={l.libelle}
                  onChange={e => setLignes(prev => prev.map((x, j) => j === i ? { ...x, libelle: e.target.value } : x))} />
                <input aria-label="Montant HT" className={CHAMP} style={CHAMP_STYLE} inputMode="decimal" placeholder="€ HT" value={l.montant}
                  onChange={e => setLignes(prev => prev.map((x, j) => j === i ? { ...x, montant: e.target.value } : x))} />
                <button type="button" aria-label="Retirer cette ligne" className="p-2 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800"
                  onClick={() => setLignes(prev => prev.filter((_, j) => j !== i))}><IconTrash size={15} aria-hidden /></button>
              </div>
            ))}
            {lignes.length < MAX_LIGNES_SAISIE && (
              <button type="button" className="inline-flex items-center gap-1.5 text-xs font-bold underline min-h-11"
                onClick={() => setLignes(prev => [...prev, { kind: 'option', libelle: '', montant: '' }])}><IconPlus size={13} aria-hidden /> Ajouter une option ou une variante</button>
            )}
          </fieldset>

          <label className="block text-sm">
            <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--tblr-muted)' }}>Observations (facultatif)</span>
            <textarea className={CHAMP} style={CHAMP_STYLE} rows={3} maxLength={2000} value={observations} onChange={e => setObservations(e.target.value)} />
          </label>

          {erreur && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{erreur}</p>}
          <button type="submit" disabled={enCours} className={BOUTON}>
            {enCours ? <IconLoader2 size={15} className="animate-spin" aria-hidden /> : <IconCheck size={15} aria-hidden />} Envoyer mon offre
          </button>
        </form>
      )}
    </section>
  );
}

const lotLibelleDe = (ctx: Contexte, id: string) => {
  const l = ctx.lots.find(x => x.id === id);
  return l ? `Lot ${l.lot_number} ${l.lot_title}` : 'Tous lots';
};

// ── Dépôt de documents ───────────────────────────────────────────────────────

function DepotFichiers({ base, ctx, onRecu }: { base: string; ctx: Contexte; onRecu: (r: Recu) => void }) {
  const [kind, setKind] = useState<Exclude<DepotKind, 'saisie'>>('fichier');
  const [lotId, setLotId] = useState(ctx.lots.length === 1 ? ctx.lots[0].id : '');
  const [fichiers, setFichiers] = useState<File[]>([]);
  const [progression, setProgression] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const champ = useRef<HTMLInputElement>(null);

  const choisir = (liste: FileList | File[] | null) => {
    if (!liste) return;
    const suivant = [...fichiers, ...Array.from(liste)].slice(0, MAX_FICHIERS_PAR_DEPOT);
    setFichiers(suivant);
    const c = controlerLot(suivant.map(f => ({ name: f.name, size: f.size })));
    setErreur(c.ok ? null : c.raison);
  };

  const exigeUnSeul = kind === 'bordereau' || kind === 'acte';
  const accept = kind === 'acte' ? '.pdf' : kind === 'bordereau' ? DEPOT_TABLEURS.map(e => `.${e}`).join(',') : DEPOT_ACCEPT;

  const envoyer = () => {
    setErreur(null);
    const c = controlerLot(fichiers.map(f => ({ name: f.name, size: f.size })));
    if (!c.ok) return setErreur(c.raison);
    if (exigeUnSeul && fichiers.length !== 1) return setErreur(kind === 'acte' ? 'L’acte d’engagement se remet en un seul PDF.' : 'Le bordereau chiffré se remet en un seul fichier Excel ou ODS.');
    if (kind === 'acte' && extensionDe(fichiers[0].name) !== 'pdf') return setErreur('L’acte d’engagement se remet en PDF.');
    if (kind === 'bordereau' && !(DEPOT_TABLEURS as string[]).includes(extensionDe(fichiers[0].name))) return setErreur('Le bordereau chiffré se remet en Excel (.xlsx) ou ODS.');
    if (kind === 'bordereau' && !lotId) return setErreur('Choisissez le lot concerné par ce bordereau.');

    const formulaire = new FormData();
    formulaire.append('kind', kind);
    if (lotId) formulaire.append('lot_id', lotId);
    fichiers.forEach(f => formulaire.append('files', f, f.name));

    // XMLHttpRequest plutôt que fetch : seule façon d'afficher la progression
    // d'un envoi de plusieurs dizaines de Mo depuis un chantier.
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${base}/fichiers`);
    xhr.upload.onprogress = e => { if (e.lengthComputable) setProgression(Math.round((e.loaded / e.total) * 100)); };
    xhr.onerror = () => { setProgression(null); setErreur('Connexion interrompue. Vérifiez votre réseau et réessayez.'); };
    xhr.onload = () => {
      setProgression(null);
      let corps: any = {};
      try { corps = JSON.parse(xhr.responseText); } catch { /* réponse non JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        onRecu({
          recu_le: corps.recu_le, hors_delai: corps.hors_delai, accuse_envoye: corps.accuse_envoye,
          elements: (corps.depots || []).map((d: any) => `${d.nom} (${formatOctets(d.taille)})`),
          empreintes: (corps.depots || []).map((d: any) => d.sha256),
        });
        setFichiers([]);
      } else {
        setErreur(corps?.error || 'Le dépôt n’a pas pu être enregistré.');
      }
    };
    setProgression(0);
    xhr.send(formulaire);
  };

  const enCours = progression !== null;
  const total = fichiers.reduce((s, f) => s + f.size, 0);

  return (
    <section aria-label="Déposer des documents" className="rounded-lg p-4 space-y-3" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
      <h2 className="text-sm font-bold uppercase tracking-wider">Déposer des documents</h2>
      <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
        Formats acceptés : PDF, Word (.docx), Excel (.xlsx), ODS et ODT. {MAX_FICHIERS_PAR_DEPOT} fichiers au plus par dépôt, {formatOctets(MAX_FICHIER_OCTETS)} par fichier, {formatOctets(MAX_DEPOT_OCTETS)} au total. Les plans DWG et DXF ne sont pas acceptés : joignez-les en PDF.
      </p>

      <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <legend className="sr-only">Nature du dépôt</legend>
        {([['fichier', 'Pièces jointes (devis, mémoire…)'], ['bordereau', 'Bordereau chiffré'], ['acte', 'Acte d’engagement signé']] as const).map(([k, l]) => (
          <label key={k} className="inline-flex items-center gap-2 min-h-11">
            <input type="radio" name="nature" checked={kind === k} onChange={() => { setKind(k); setFichiers([]); setErreur(null); }} /> {l}
          </label>
        ))}
      </fieldset>

      <label className="block text-sm">
        <span className="block text-xs font-semibold mb-1" style={{ color: 'var(--tblr-muted)' }}>Lot concerné {kind === 'bordereau' ? '' : '(facultatif : laissez vide pour tous vos lots)'}</span>
        <select className={CHAMP} style={CHAMP_STYLE} value={lotId} onChange={e => setLotId(e.target.value)}>
          <option value="">Tous lots</option>
          {ctx.lots.map(l => <option key={l.id} value={l.id}>Lot {l.lot_number} : {l.lot_title}</option>)}
        </select>
      </label>

      <div
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); choisir(e.dataTransfer.files); }}
        className="rounded-lg border-2 border-dashed p-6 text-center cursor-pointer"
        style={{ borderColor: 'var(--tblr-border)' }}
        onClick={() => champ.current?.click()}
      >
        <IconFilePlus size={24} className="mx-auto mb-1" aria-hidden />
        <p className="text-sm">Glissez vos fichiers ici ou <span className="underline font-bold">parcourez</span></p>
        <input ref={champ} type="file" className="sr-only" aria-label="Choisir des fichiers" multiple={!exigeUnSeul} accept={accept}
          onChange={e => { choisir(e.target.files); e.target.value = ''; }} />
      </div>

      {fichiers.length > 0 && (
        <ul className="text-sm divide-y divide-[var(--tblr-border)] rounded-lg" style={{ border: '1px solid var(--tblr-border)' }}>
          {fichiers.map((f, i) => (
            <li key={`${f.name}-${i}`} className="flex items-center gap-2 px-3 py-2">
              <span className="flex-1 min-w-0 break-words">{f.name}</span>
              <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{formatOctets(f.size)}</span>
              <button type="button" aria-label={`Retirer ${f.name}`} className="p-2 rounded-md hover:bg-zinc-100 dark:hover:bg-zinc-800"
                onClick={() => setFichiers(prev => prev.filter((_, j) => j !== i))} disabled={enCours}><IconTrash size={14} aria-hidden /></button>
            </li>
          ))}
          <li className="px-3 py-1.5 text-xs" style={{ color: 'var(--tblr-muted)' }}>Total : {formatOctets(total)}</li>
        </ul>
      )}

      {enCours && (
        <div role="progressbar" aria-valuenow={progression ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label="Envoi en cours" className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--tblr-border)' }}>
          <div className="h-full bg-zinc-800 dark:bg-zinc-200 transition-[width]" style={{ width: `${progression}%` }} />
        </div>
      )}
      {erreur && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{erreur}</p>}

      <button type="button" disabled={enCours || fichiers.length === 0} onClick={envoyer} className={BOUTON}>
        {enCours ? <IconLoader2 size={15} className="animate-spin" aria-hidden /> : <IconUpload size={15} aria-hidden />} Envoyer {fichiers.length > 1 ? `les ${fichiers.length} fichiers` : 'le fichier'}
      </button>
    </section>
  );
}
