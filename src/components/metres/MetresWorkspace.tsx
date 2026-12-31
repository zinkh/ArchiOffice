// Atelier de métré d'une affaire : pages de plan, plan annoté, postes et totaux (onglet PRO > Métrés).
import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { ecartControle, COULEURS_POSTES } from '../../lib/metreGeometrie';
import { metresApi, type LotAffaire, type PageMetre, type PosteMesure } from '../../lib/metresApi';
import type { ProNotify } from '../pro/DPGFWorkspace';
import { useAtelierMetre } from './useAtelierMetre';
import { MetrePlan } from './MetrePlan';
import { MetreBarre, PastillesCouleur } from './MetreBarre';
import { PagesPanneau, PostesPanneau } from './MetrePanneaux';
import { NombreDialogue, PageDialogue, PosteDialogue, ReperageDialogue, TexteDialogue, type ChoixReperage } from './MetreDialogues';
import { imagePage } from './pdfMetre';
import { dessinerAnnotations, dessinerPastille, dessinerTraces, preparerReperage } from '../../lib/metreReperage';
import { exporterReperages } from '../../lib/metreReperagePdf';
import { fetchAgencySettings } from '../../lib/pdfLetterhead';
import { formatNombre } from './formatMetre';

/** Au-delà de cet écart entre la cote de contrôle et l'échelle, le calage est à revoir (en %). */
const ECART_TOLERE = 1;

/** Pastille de légende : image de 8 x 4 mm dessinée comme le plan. */
function pastille(type: Parameters<typeof dessinerPastille>[1], style: Parameters<typeof dessinerPastille>[2]): string {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');
  if (ctx) dessinerPastille(ctx, type, style, 8, 4, 12);
  return canvas.toDataURL('image/png');
}

export function MetresWorkspace({ projectId, projectName, notify, usages }: {
  projectId: string; projectName?: string; notify: ProNotify;
  /** Par poste, les articles du DPGF qui en reprennent une mesure. */
  usages?: Record<string, string[]>;
}) {
  const { t, i18n } = useTranslation();
  const a = useAtelierMetre(projectId, notify);
  const { confirm, dialog } = useConfirmDialog();
  const [ajoutPage, setAjoutPage] = useState(false);
  const [edition, setEdition] = useState<{ poste: PosteMesure | null } | null>(null);
  const [ecart, setEcart] = useState<number | null>(null);
  const [lots, setLots] = useState<LotAffaire[]>([]);

  // Les lots servent à classer les postes ; leur échec ne bloque pas la mesure.
  useEffect(() => {
    let annule = false;
    metresApi.lots(projectId).then(l => { if (!annule) setLots(l); }).catch(() => { if (!annule) setLots([]); });
    return () => { annule = true; };
  }, [projectId]);
  const zone = useRef<HTMLDivElement>(null);
  const [reperages, setReperages] = useState(false);
  const [generation, setGeneration] = useState(false);

  const genererReperages = async (choix: ChoixReperage) => {
    if (!a.donnees) return;
    setGeneration(true);
    try {
      await exporterReperages(preparerReperage(a.donnees, lots, choix.pages, choix.nb, choix.annotations), await fetchAgencySettings(), {
        format: choix.format,
        projectName,
        pastille,
        imagePlan: async (planche, largeurMm) => ({
          format: 'JPEG',
          dataUrl: await imagePage(planche.page.file_url!, planche.page.page_number, largeurMm, (ctx, echelle, mm) => {
            dessinerTraces(ctx, planche.traces, echelle, mm);
            dessinerAnnotations(ctx, planche.annotations, planche.page.metres_par_unite, choix.nb, echelle, mm);
          }),
        }),
      });
      setReperages(false);
    } catch {
      notify(t('metres_reperages_erreur'), { type: 'error' });
    } finally {
      setGeneration(false);
    }
  };

  // À l'ouverture d'une page, le plan est ajusté à la largeur disponible.
  useEffect(() => {
    setEcart(null);
    const largeur = zone.current?.clientWidth ?? 0;
    if (a.page && largeur > 0) a.setZoom(Math.min(4, Math.max(0.1, (largeur - 32) / a.page.largeur)));
  }, [a.page?.id]);

  const supprimerForme = async () => {
    const id = a.selection;
    if (!id) return;
    const annotation = a.annotationsPage.some(x => x.id === id);
    if (!await confirm({
      title: t(annotation ? 'metres_annot_supprimer' : 'metres_supprimer_forme'),
      message: t(annotation ? 'metres_annot_supprimer_message' : 'metres_supprimer_forme_message'),
      confirmLabel: t('metres_supprimer'), cancelLabel: t('metres_annuler'), tone: 'danger',
    })) return;
    await a.executer(() => (annotation ? metresApi.supprimerAnnotation : metresApi.supprimerForme)(projectId, id));
  };

  const supprimerPage = async (p: PageMetre) => {
    const formes = (a.donnees?.formes.filter(f => f.page_id === p.id).length ?? 0)
      + (a.donnees?.annotations?.filter(x => x.page_id === p.id).length ?? 0);
    if (!await confirm({ title: t('metres_retirer_page', { nom: p.nom }), message: t('metres_retirer_page_message', { count: formes }), confirmLabel: t('metres_supprimer'), cancelLabel: t('metres_annuler'), tone: 'danger' })) return;
    await a.executer(() => metresApi.supprimerPage(projectId, p.id));
  };

  const supprimerPoste = async (p: PosteMesure) => {
    const formes = a.donnees?.formes.filter(f => f.poste_id === p.id).length ?? 0;
    if (!await confirm({ title: t('metres_supprimer_poste', { nom: p.nom }), message: [t('metres_supprimer_poste_message', { count: formes }), usages?.[p.id] && t('metres_poste_utilise', { articles: usages[p.id].join(', ') })].filter(Boolean).join(' '), confirmLabel: t('metres_supprimer'), cancelLabel: t('metres_annuler'), tone: 'danger' })) return;
    await a.executer(() => metresApi.supprimerPoste(projectId, p.id));
  };

  // Entrée termine le tracé, Échap l'abandonne, Retour arrière retire le dernier point ou la forme choisie.
  const clavier = useRef<(e: KeyboardEvent) => void>(() => {});
  clavier.current = e => {
    const cible = e.target as HTMLElement;
    if (cible.closest?.('input, textarea, select, [role="dialog"], [role="alertdialog"]')) return;
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    if (e.key === 'Enter' && a.brouillon.length) { e.preventDefault(); a.terminer(); }
    else if (e.key === 'Escape') { a.abandonner(); a.setSelection(null); }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && a.brouillon.length) { e.preventDefault(); a.annulerDernier(); }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && a.selection) { e.preventDefault(); void supprimerForme(); }
  };
  useEffect(() => {
    const ecouter = (e: KeyboardEvent) => clavier.current(e);
    window.addEventListener('keydown', ecouter);
    return () => window.removeEventListener('keydown', ecouter);
  }, []);

  const appliquerCote = async (distanceM: number) => {
    const cote = a.cote;
    const page = a.page;
    if (!cote || !page) return;
    if (cote.pour === 'controle') {
      setEcart(ecartControle(page.metres_par_unite!, { a: cote.a, b: cote.b, distanceM }));
      a.setCote(null);
      a.choisirOutil('selection');
      return;
    }
    a.setCote(null);
    if (page.metres_par_unite && a.formesPage.length
      && !await confirm({ title: t('metres_recaler'), message: t('metres_recaler_message'), confirmLabel: t('metres_recaler'), cancelLabel: t('metres_annuler') })) {
      a.choisirOutil('selection');
      return;
    }
    setEcart(null);
    await a.executer(() => metresApi.calerPage(projectId, page.id, { a: cote.a, b: cote.b, distanceM }, page.updated_at));
    a.choisirOutil('selection');
  };

  const annotationChoisie = a.annotationsPage.find(x => x.id === a.selection) ?? null;
  /** Une page se retrouve dans les repérages si elle porte un tracé ou une annotation. */
  const annotee = (pageId: string) => !!a.donnees?.formes.some(f => f.page_id === pageId) || !!a.donnees?.annotations?.some(x => x.page_id === pageId);

  if (a.lecture.etat === 'erreur') {
    return (
      <div className="flex-1 p-6">
        <div role="alert" className="card max-w-xl space-y-3">
          <p className="text-sm font-semibold">{t('metres_lecture_impossible')}</p>
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{a.lecture.erreur?.message}</p>
          <button type="button" className="btn btn-primary" onClick={a.lecture.reessayer}>{t('metres_reessayer')}</button>
        </div>
      </div>
    );
  }
  if (!a.lecture.pret || !a.donnees) return <p className="flex-1 p-8 text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('metres_chargement')}</p>;
  if (!a.donnees.disponible) return <p className="flex-1 p-8 text-sm">{t('metres_indisponible')}</p>;

  const aide = a.outil === 'texte' ? t('metres_annot_aide_point')
    : a.outil === 'fleche' || a.outil === 'cote' || a.outil === 'cadre' ? t('metres_annot_aide_deux')
    : a.outil === 'calage' || a.outil === 'controle' ? t('metres_aide_cote')
    : a.outil === 'selection' ? (a.selection ? t(annotationChoisie ? 'metres_annot_aide_selection' : 'metres_aide_selection') : null)
      : a.poste?.type === 'comptage' ? t('metres_aide_comptage') : t('metres_aide_trace');

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      <aside className="shrink-0 border-b lg:w-60 lg:overflow-y-auto lg:border-b-0 lg:border-r" style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}>
        <PagesPanneau pages={a.pages} active={a.page?.id ?? null} onChoisir={a.choisirPage} onAjouter={() => setAjoutPage(true)} onSupprimer={p => { void supprimerPage(p); }}
          onReperages={a.pages.some(p => annotee(p.id)) ? () => setReperages(true) : undefined} />
      </aside>

      <div className="flex min-h-[60dvh] min-w-0 flex-1 flex-col lg:min-h-0">
        <MetreBarre
          outil={a.outil} onOutil={a.choisirOutil} type={a.poste?.type ?? null} mesurable={a.mesurable} page={!!a.page} calee={!!a.page?.metres_par_unite}
          trace={a.brouillon.length} onTerminer={a.terminer} onRetour={a.annulerDernier}
          selection={!!a.selection} onSupprimer={() => { void supprimerForme(); }}
          onTexte={annotationChoisie ? () => a.setSaisie({ id: annotationChoisie.id, type: annotationChoisie.type }) : undefined}
          ortho={a.ortho} onOrtho={() => a.setOrtho(v => !v)} accroche={a.accroche} onAccroche={() => a.setAccroche(v => !v)}
          zoom={a.zoom} onZoom={a.setZoom}
        />
        <div className="flex min-h-6 flex-wrap items-center gap-x-4 gap-y-1 px-3 py-1 text-xs" style={{ color: 'var(--tblr-muted)' }} aria-live="polite">
          {(annotationChoisie || ['texte', 'fleche', 'cote', 'cadre'].includes(a.outil)) && (
            <PastillesCouleur couleur={a.couleurAnnotation} onCouleur={c => { void a.choisirCouleur(c); }} />
          )}
          {a.page && !a.page.metres_par_unite && <span style={{ color: 'var(--tblr-warning)' }}>{t('metres_a_caler')}</span>}
          {a.page && !a.poste && a.outil === 'selection' && !a.selection && <span>{t('metres_choisir_poste')}</span>}
          {aide && <span>{aide}</span>}
          {ecart !== null && (
            <span style={{ color: ecart > ECART_TOLERE ? 'var(--tblr-warning)' : 'var(--tblr-success)' }}>
              {t(ecart > ECART_TOLERE ? 'metres_ecart_fort' : 'metres_ecart_ok', { ecart: formatNombre(ecart, i18n.language) })}
            </span>
          )}
        </div>
        <div ref={zone} className="min-h-0 flex-1 overflow-auto p-4" style={{ background: 'var(--tblr-surface-2)' }}>
          {!a.page && <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('metres_ajouter_pour_commencer')}</p>}
          {a.page && !a.page.file_url && <p role="alert" className="text-sm">{t('metres_source_disparue')}</p>}
          {a.page?.file_url && (
            <MetrePlan
              key={a.page.id}
              fileUrl={a.page.file_url} numero={a.page.page_number} largeur={a.page.largeur} hauteur={a.page.hauteur} zoom={a.zoom}
              traces={a.traces} brouillon={a.trace} cotes={a.cotes} selection={a.selection} etiquette={a.etiquette}
              curseur={a.outil === 'selection' ? 'default' : 'crosshair'}
              onClic={a.clic} onDoubleClic={a.terminer} onSurvol={a.survol}
              onPoints={points => {
                if (annotationChoisie) {
                  void a.executer(() => metresApi.majAnnotation(projectId, annotationChoisie.id, { points }, annotationChoisie.updated_at));
                  return;
                }
                const forme = a.formesPage.find(f => f.id === a.selection);
                if (forme) void a.executer(() => metresApi.majForme(projectId, forme.id, points, forme.updated_at));
              }}
            />
          )}
        </div>
      </div>

      <aside className="shrink-0 border-t lg:w-72 lg:overflow-y-auto lg:border-l lg:border-t-0" style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}>
        <PostesPanneau lots={lots} usages={usages} postes={a.postes} pages={a.pages} pageActive={a.page?.id ?? null} actif={a.poste?.id ?? null}
          onChoisir={a.choisirPoste} onAjouter={() => setEdition({ poste: null })}
          onModifier={poste => setEdition({ poste })} onSupprimer={p => { void supprimerPoste(p); }} />
      </aside>

      <AnimatePresence>
        {reperages && (
          <ReperageDialogue key="reperages" busy={generation} onClose={() => setReperages(false)}
            pages={a.pages.filter(p => annotee(p.id))} avecAnnotations={!!a.donnees.annotations?.length}
            onValider={c => { void genererReperages(c); }} />
        )}
        {ajoutPage && (
          <PageDialogue key="page" projectId={projectId} busy={a.busy} onClose={() => setAjoutPage(false)}
            onValider={async page => {
              let id: string | null = null;
              if (await a.executer(async () => { id = (await metresApi.creerPage(projectId, page)).id; })) {
                setAjoutPage(false);
                if (id) a.choisirPage(id);
              }
            }} />
        )}
        {edition && (
          <PosteDialogue key="poste" lots={lots} poste={edition.poste} busy={a.busy}
            mesure={!!edition.poste && !!a.donnees.formes.some(f => f.poste_id === edition.poste!.id)}
            couleurProposee={COULEURS_POSTES[a.postes.length % COULEURS_POSTES.length]}
            onClose={() => setEdition(null)}
            onValider={async valeurs => {
              const courant = edition.poste;
              let id: string | null = null;
              const ok = await a.executer(async () => {
                if (courant) await metresApi.majPoste(projectId, courant.id, valeurs, courant.updated_at);
                else id = (await metresApi.creerPoste(projectId, valeurs)).id;
              });
              if (!ok) return;
              setEdition(null);
              if (id) a.choisirPoste(id);
            }} />
        )}
        {a.cote && (
          <NombreDialogue key="cote" titre={t(a.cote.pour === 'calage' ? 'metres_outil_calage' : 'metres_outil_controle')}
            aide={t('metres_cote_aide')} libelle={t('metres_distance_reelle')}
            onClose={() => { a.setCote(null); a.abandonner(); }} onValider={n => { void appliquerCote(n); }} />
        )}
        {a.saisie && (
          <TexteDialogue key="texte" busy={a.busy} obligatoire={a.saisie.type === 'texte'}
            initial={'id' in a.saisie ? a.annotationsPage.find(x => x.id === (a.saisie as { id: string }).id)?.texte ?? '' : ''}
            onClose={a.fermerSaisie} onValider={texte => { void a.validerSaisie(texte); }} />
        )}
        {a.ouverture && (
          <NombreDialogue key="ouverture" titre={t('metres_ouverture')} libelle={t('metres_hauteur_ouverture')}
            onClose={() => a.setOuverture(null)} onValider={h => { void a.creerForme('deduction', a.ouverture!, h); }} />
        )}
      </AnimatePresence>
      {dialog}
    </div>
  );
}
