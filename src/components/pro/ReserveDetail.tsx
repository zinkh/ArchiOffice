import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Select from 'react-select';
import { motion, animate, useDragControls, useMotionValue, useReducedMotion } from 'motion/react';
import {
  IconX, IconCamera, IconPhotoPlus, IconTrash, IconDeviceFloppy, IconMapPin, IconLoader2, IconArrowsExchange,
  IconChevronLeft, IconChevronRight,
} from '@tabler/icons-react';
import { cn } from '../../lib/utils';
import { launchOriginRef } from '../../lib/launchOrigin';
import { PANEL_SPRING, FLICK_SPRING, FLICK_VELOCITY, projectMomentum } from '../../lib/motion';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { apiFetch } from '../../lib/api';
import { queuedJsonRequest, enqueueMultipartRequest, discardPendingWrite, OFFLINE_WRITE_SYNCED_EVENT } from '../../lib/offlineQueue';
import { prepareSitePhoto } from '../../lib/sitePhoto';
import { keepLocalCopy } from '../../lib/localPhotoCopy';
import { PlanAnnotator } from '../PlanAnnotator';
import { responsableDe, couleurDe, RESERVE_COULEUR_NEUTRE } from '../../lib/reserveCouleurs';
import { useReserveOptions } from './useReserveOptions';
import { ReservePhotoViewer } from './ReservePhotoViewer';
import { photoEntityFor, previewUrlFor, releasePreviewUrl } from '../../lib/reservePhotoQueue';
import type { Plan, ReservePhoto } from '../../types';
import {
  type ReserveLike, type ReserveStatus, RESERVE_STATUSES, StatusSelect, PlanExcerpt, ReservePhotoImage,
  parseJsonList, reserveOverdueDays,
} from './reserveShared';

export interface LotOption { id: string; lot_number?: string; lot_title: string; contact_id?: string; contact_name?: string }

interface ReserveDetailProps {
  apiBase: '/api/reserves' | '/api/gpa-reserves';
  projectId: string;
  /** null : création d'une nouvelle réserve. */
  reserve: ReserveLike | null;
  plans: Plan[];
  lotsList?: LotOption[];
  /** Couleur de chaque entreprise ou lot (clé `responsableDe`), calculée sur toutes les réserves de l'affaire. */
  couleurs?: Map<string, string>;
  /** Position choisie sur le plan avant la création (mode création seulement). */
  pendingPlan?: { planId: string | null; x?: number; y?: number } | null;
  /** Repères des réserves déjà posées (tous plans) : montrés sur le plan du sélecteur d'emplacement. */
  existingMarkers?: { id: string; planId: string; x: number; y: number; number?: number; title?: string; couleur?: string }[];
  onClose: () => void;
  onSaved: (reserve: ReserveLike) => void;
  onDeleted: (id: string) => void;
  /** Réserve d'OPR transformée en réserve GPA : reçoit la nouvelle réserve GPA (l'appelant la range dans sa liste). */
  onConvertedToGpa?: (gpa: ReserveLike) => void;
  /**
   * Navigation entre les réserves de la liste affichée (flèches de l'en-tête, touches ← →). Absente en création,
   * et quand la réserve n'est plus dans la liste filtrée : sa position serait inconnue.
   */
  nav?: { index: number; total: number; onPrev?: () => void; onNext?: () => void } | null;
}

interface FormState {
  title: string;
  description: string;
  reponse: string;
  status: ReserveStatus;
  batiment: string;
  local: string;
  lots: string[];
  entreprises: string[];
  created_at: string;
  due_date: string;
}

const today = () => new Date().toISOString().split('T')[0];
const plusDays = (iso: string, days: number) => {
  const d = new Date(iso || today());
  return new Date(d.getTime() + days * 86400000).toISOString().split('T')[0];
};

function formFromReserve(r: ReserveLike | null): FormState {
  return {
    title: r?.title || '',
    description: r?.description || '',
    reponse: r?.reponse || '',
    status: r?.status || 'A faire',
    batiment: r?.batiment || '',
    local: r?.local || '',
    lots: parseJsonList(r?.lots),
    entreprises: parseJsonList(r?.entreprises),
    created_at: (r?.created_at || today()).split('T')[0],
    due_date: (r?.due_date || plusDays(today(), 15)).split('T')[0],
  };
}

const inputClass = 'w-full min-w-0 min-h-11 bg-white dark:bg-zinc-900 border border-[var(--tblr-border)] rounded-lg p-2.5 text-sm outline-none focus:ring-2 focus:ring-blue-500';
const labelClass = 'text-[0.6875rem] font-bold text-[var(--tblr-muted)] uppercase tracking-wider';

/**
 * La fiche d'une réserve — création ou modification — en panneau plein
 * écran sur mobile (là où l'on s'en sert sur le chantier) et en modale au
 * bureau. C'est ici qu'on prend une photo : `<input capture="environment">`
 * ouvre directement l'appareil photo sur un téléphone, et la galerie ailleurs.
 *
 * En création, les photos prises avant l'enregistrement sont gardées en file
 * puis envoyées une à une une fois la réserve créée (il faut son id pour les
 * rattacher) ; en modification, chaque photo part immédiatement.
 */
export function ReserveDetail({ apiBase, projectId, reserve, plans, lotsList, couleurs, pendingPlan, existingMarkers, onClose, onSaved, onDeleted, onConvertedToGpa, nav }: ReserveDetailProps) {
  const { t } = useTranslation();
  const fieldId = useId();
  const id = (name: string) => `${fieldId}-${name}`;
  const isNew = !reserve;
  const [form, setForm] = useState<FormState>(() => formFromReserve(reserve));
  const [photos, setPhotos] = useState<ReservePhoto[]>(reserve?.photos || []);
  const [queued, setQueued] = useState<{ file: File; preview: string }[]>([]);
  const [saving, setSaving] = useState(false);
  // Photos en cours de réduction sur l'appareil (une demi-seconde chacune) : c'est tout ce que la
  // saisie attend. L'envoi lui-même part en arrière-plan, voir `enqueuePhoto`.
  const [preparing, setPreparing] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const queuedRef = useRef<{ file: File; preview: string }[]>([]);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // Sur téléphone, la fiche est un panneau qui monte du bas et se referme en
  // le faisant glisser vers le bas par son en-tête (poignée). Au bureau, elle
  // reste une modale, qui naît de la réserve cliquée (launchOriginRef).
  const isPhone = useMediaQuery('(max-width: 639px)');
  const reduceMotion = useReducedMotion();
  const sheetGesture = isPhone && !reduceMotion;
  const dragControls = useDragControls();
  const sheetY = useMotionValue<number | string>(0);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const draggedRef = useRef(false);
  const panelHeight = () => panelRef.current?.offsetHeight || window.innerHeight;
  // Référence stable : l'origine de l'animation se calcule une seule fois, au
  // montage, et non à chaque saisie dans la fiche.
  const setPanelRef = useCallback((el: HTMLDivElement | null) => { panelRef.current = el; launchOriginRef(el); }, []);

  // Photo ouverte en grand (position dans `photos`) ; null = visionneuse fermée.
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const closeViewer = useCallback(() => setViewerIndex(null), []);

  // La fiche reste montée quand on passe d'une réserve à la suivante (pas de réanimation de la fenêtre) : tout
  // ce qui est propre à une réserve repart de la sienne.
  useEffect(() => {
    setForm(formFromReserve(reserve)); setPhotos(reserve?.photos || []);
    setError(null); setViewerIndex(null);
  }, [reserve?.id]);
  queuedRef.current = queued;
  useEffect(() => () => { queuedRef.current.forEach(q => URL.revokeObjectURL(q.preview)); }, []);

  // Repère posé depuis la fiche (réserve saisie sans repère, ou repère à déplacer) : il l'emporte sur celui de la réserve.
  const [placed, setPlaced] = useState<{ planId: string; x: number; y: number } | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickPlanId, setPickPlanId] = useState<string | null>(null);
  const [pickCoords, setPickCoords] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => { setPlaced(null); setPicking(false); }, [reserve?.id]);

  const planId = placed?.planId ?? (isNew ? pendingPlan?.planId || null : reserve?.plan_id || null);
  const planX = placed ? placed.x : isNew ? pendingPlan?.x : reserve?.x ?? undefined;
  const planY = placed ? placed.y : isNew ? pendingPlan?.y : reserve?.y ?? undefined;
  const plan = useMemo(() => plans.find(p => p.id === planId) || null, [plans, planId]);

  const openPicker = () => {
    setPickPlanId(planId || plans[0]?.id || null);
    setPickCoords(planX != null && planY != null ? { x: planX, y: planY } : null);
    setPicking(true);
  };
  const pickPlan = useMemo(() => plans.find(p => p.id === pickPlanId) || null, [plans, pickPlanId]);

  // Mêmes lots (triés par numéro) et entreprises (lots + marchés) que les actions en masse du suivi.
  const { lotOptions, entrepriseOptions, entrepriseDuLot } = useReserveOptions(projectId, lotsList);
  // La couleur suit la saisie : changer l'entreprise ou le lot dans la fiche change la pastille tout de suite.
  const responsableEnCours = { entreprises: form.entreprises, lots: form.lots };
  const responsable = responsableDe(responsableEnCours);
  const couleurResponsable = couleurDe(responsableEnCours, couleurs ?? new Map());
  // Une valeur déjà enregistrée qui ne figure plus dans les lots du projet
  // reste sélectionnable : la retirer silencieusement perdrait une donnée.
  const withCurrent = (options: { value: string; label: string }[], current: string[]) => [
    ...options,
    ...current.filter(v => !options.some(o => o.value === v)).map(v => ({ value: v, label: v })),
  ];

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm(prev => ({ ...prev, [key]: value }));

  // Choisir un lot désigne son entreprise responsable. Retirer le lot retire cette entreprise SEULEMENT si elle
  // a été ajoutée d'office pendant cette saisie (et qu'aucun autre lot retenu ne la porte) : une entreprise saisie
  // à la main, ou déjà enregistrée sur la réserve, n'est jamais retirée en douce.
  const nomNorm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  const entreprisesAuto = useRef(new Set<string>());
  useEffect(() => { entreprisesAuto.current = new Set(); }, [reserve?.id]);
  const changerLots = (lots: string[]) => {
    let entreprises = form.entreprises;
    for (const lot of lots.filter(l => !form.lots.includes(l))) {
      const nom = entrepriseDuLot(lot);
      if (nom && !entreprises.some(e => nomNorm(e) === nomNorm(nom))) {
        entreprises = [...entreprises, nom];
        entreprisesAuto.current.add(nomNorm(nom));
      }
    }
    for (const lot of form.lots.filter(l => !lots.includes(l))) {
      const nom = entrepriseDuLot(lot);
      if (!nom || !entreprisesAuto.current.has(nomNorm(nom))) continue;
      if (lots.some(l => { const autre = entrepriseDuLot(l); return !!autre && nomNorm(autre) === nomNorm(nom); })) continue;
      entreprises = entreprises.filter(e => nomNorm(e) !== nomNorm(nom));
      entreprisesAuto.current.delete(nomNorm(nom));
    }
    setForm(prev => ({ ...prev, lots, entreprises }));
  };

  const reserveKind = apiBase === '/api/gpa-reserves' ? 'gpa' : 'opr';
  const entity = apiBase === '/api/gpa-reserves' ? 'gpaReserve' : 'reserve';
  const photoEntity = photoEntityFor(apiBase);

  // Une photo ne bloque jamais la saisie : elle est rangée dans la file d'écritures (IndexedDB) et
  // part en arrière-plan, une à la fois, avec reprise automatique (src/lib/offlineQueue.ts). Avant,
  // l'écran attendait le réseau pour chaque photo, et sur un iPad au bout d'une dizaine de réserves
  // les envois de plusieurs Mo s'empilaient pendant qu'on essayait de saisir la suivante.
  //
  // Id généré côté client, comme la réserve elle-même : un envoi rejoué après coupure réseau retrouve
  // la même photo au lieu de la déposer une seconde fois, et n'a pas besoin d'attendre que la réserve
  // ait elle-même atteint le serveur (la file envoie les saisies avant les photos).
  const enqueuePhoto = async (reserveId: string, file: File): Promise<ReservePhoto> => {
    const photoId = window.crypto.randomUUID();
    await enqueueMultipartRequest({
      entity: photoEntity, id: photoId, method: 'POST', url: `${apiBase}/${reserveId}/photos`,
      blob: file, blobFieldName: 'file', blobFilename: file.name || 'photo.jpg', extraFields: { id: photoId },
    });
    return {
      id: photoId, reserve_id: reserveId, reserve_kind: reserveKind, file_url: '',
      uploaded_at: new Date().toISOString(), pendingSync: true, localPreviewUrl: previewUrlFor(photoId, file),
    };
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list = Array.from(files);
    setError(null);
    setPreparing(n => n + list.length);
    // Une photo à la fois : décoder plusieurs images de 12 Mpx en parallèle ferait plier la mémoire d'un iPad.
    for (const original of list) {
      try {
        const file = await prepareSitePhoto(original);
        if (isNew) {
          setQueued(prev => [...prev, { file, preview: URL.createObjectURL(file) }]);
        } else {
          const photo = await enqueuePhoto(reserve!.id, file);
          setPhotos(prev => [...prev, photo]);
        }
      } catch (err: any) {
        setError(err.message || "Photo non ajoutée : l'appareil n'a pas pu la conserver.");
      } finally {
        setPreparing(n => n - 1);
      }
    }
  };

  // L'envoi d'une photo en attente a abouti (éventuellement alors que la fiche est restée ouverte) :
  // l'aperçu local est remplacé par la photo enregistrée.
  useEffect(() => {
    const onSynced = (e: Event) => {
      const { id, entity: syncedEntity, data } = (e as CustomEvent).detail || {};
      if (syncedEntity !== photoEntity || !data?.file_url) return;
      setPhotos(prev => prev.map(p => p.id === id ? { ...(data as ReservePhoto), pendingSync: false } : p));
      releasePreviewUrl(id);
    };
    window.addEventListener(OFFLINE_WRITE_SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(OFFLINE_WRITE_SYNCED_EVENT, onSynced);
  }, [photoEntity]);

  const removePhoto = async (photo: ReservePhoto) => {
    if (!reserve) return;
    if (!confirm(t('reserve_detail_confirm_delete_photo'))) return;
    // Une photo pas encore envoyée n'existe que sur l'appareil : on la retire de la file, le serveur ne la connaît pas.
    if (photo.pendingSync) {
      try {
        await discardPendingWrite(photo.id, photoEntity);
        releasePreviewUrl(photo.id);
        setPhotos(prev => prev.filter(p => p.id !== photo.id));
      } catch { /* la file n'a pas pu être modifiée : la photo reste affichée */ }
      return;
    }
    try {
      await queuedJsonRequest({ entity: photoEntity, id: window.crypto.randomUUID(), method: 'DELETE', url: `${apiBase}/${reserve.id}/photos/${photo.id}` });
      setPhotos(prev => prev.filter(p => p.id !== photo.id));
    } catch { /* refusée par le serveur : la photo reste affichée */ }
  };

  const removeQueued = (index: number) => setQueued(prev => {
    URL.revokeObjectURL(prev[index].preview);
    return prev.filter((_, i) => i !== index);
  });

  // Saisie non enregistrée : les champs modifiés ou un repère posé. Les photos d'une réserve existante partent
  // tout de suite, elles ne comptent pas ; en création, il n'y a pas de navigation.
  const dirty = !isNew && (JSON.stringify(form) !== JSON.stringify(formFromReserve(reserve)) || placed !== null);

  const naviguer = (sens: 'prev' | 'next') => {
    const cible = sens === 'prev' ? nav?.onPrev : nav?.onNext;
    if (!cible) return;
    if (dirty && !confirm(t('reserve_detail_discard_confirm'))) return;
    cible();
  };
  const naviguerRef = useRef(naviguer);
  naviguerRef.current = naviguer;

  // ← et → changent de réserve, sauf pendant une saisie (champ, liste déroulante), le choix d'emplacement ou la visionneuse.
  useEffect(() => {
    if (!nav) return;
    const onKey = (e: KeyboardEvent) => {
      if (picking || viewerIndex !== null || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      e.preventDefault();
      naviguerRef.current(e.key === 'ArrowLeft' ? 'prev' : 'next');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav, picking, viewerIndex]);

  const handleSave = async (thenNext = false) => {
    if (!form.title.trim()) { setError("L'intitulé est obligatoire."); return; }
    setSaving(true); setError(null);
    try {
      const payload = {
        ...(reserve || {}),
        project_id: projectId,
        title: form.title.trim(),
        description: form.description.trim() || null,
        // Envoyée seulement si elle existe ou change : une instance non migrée refuse la colonne.
        ...(form.reponse.trim() || reserve?.reponse ? { reponse: form.reponse.trim() || null } : {}),
        status: form.status,
        batiment: form.batiment,
        local: form.local,
        lots: JSON.stringify(form.lots),
        entreprises: JSON.stringify(form.entreprises),
        created_at: form.created_at,
        due_date: form.due_date,
        plan_id: planId,
        x: planX ?? null,
        y: planY ?? null,
      };
      let saved: ReserveLike;
      if (isNew) {
        // Id généré côté client (déjà le cas avant la file de synchro
        // hors-ligne) : le serveur l'accepte tel quel, et une création
        // rejouée après coupure réseau ne crée jamais deux réserves — voir
        // src/lib/offlineQueue.ts et CLAUDE.md « fiabiliser la synchro ».
        const id = window.crypto.randomUUID();
        const { queued: wasQueued, data } = await queuedJsonRequest<ReserveLike>({
          entity, id, method: 'POST', url: apiBase, body: { ...payload, id },
        });
        saved = wasQueued ? ({ ...payload, id, photos: [], pendingSync: true } as ReserveLike) : data!;
        // Mise en file seulement (quelques millisecondes) : la fiche se referme tout de suite et la
        // liste montre les photos avec leur aperçu local pendant que l'envoi se fait derrière.
        let notKept = 0;
        for (const q of queued) {
          try {
            await enqueuePhoto(saved.id, q.file);
          } catch (err) {
            notKept++;
            console.error('[ReserveDetail] photo non conservée', err);
          }
        }
        if (notKept > 0) window.alert(`${notKept} photo${notKept > 1 ? 's n\'ont pas pu être conservées' : ' n\'a pas pu être conservée'} sur cet appareil : reprenez-les depuis la fiche de la réserve.`);
        saved = { ...saved, photos: [] };
      } else {
        await queuedJsonRequest({ entity, id: window.crypto.randomUUID(), method: 'PUT', url: `${apiBase}/${reserve!.id}`, body: payload });
        // Les photos en attente ne sont pas enregistrées dans la liste : elles sont superposées depuis la file (ReserveTracker).
        saved = { ...(reserve as ReserveLike), ...payload, photos: photos.filter(p => !p.pendingSync) } as ReserveLike;
      }
      onSaved(saved);
      // « Enregistrer et suivante » : la voisine est celle de la liste telle qu'elle était à l'ouverture de la fiche.
      if (thenNext && nav?.onNext) nav.onNext(); else onClose();
    } catch (err: any) {
      setError(err.message || 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!reserve) return;
    if (!confirm(t('reserve_detail_confirm_delete_reserve', { number: reserve.number ?? '' }))) return;
    await queuedJsonRequest({ entity, id: window.crypto.randomUUID(), method: 'DELETE', url: `${apiBase}/${reserve.id}` });
    onDeleted(reserve.id);
    onClose();
  };

  const [converting, setConverting] = useState(false);
  // Une photo encore en file d'envoi viserait, après la transformation, une réserve d'OPR qui n'existe plus.
  const hasPendingUpload = !!reserve?.pendingSync || photos.some(p => (p as any).pendingSync) || queued.length > 0;

  const handleConvertToGpa = async () => {
    if (!reserve || converting) return;
    if (hasPendingUpload) { setError(t('reserve_detail_to_gpa_pending')); return; }
    if (!confirm(t('reserve_detail_to_gpa_confirm', { number: reserve.number ?? '' }))) return;
    setConverting(true);
    setError(null);
    try {
      const gpa = await apiFetch<ReserveLike>(`${apiBase}/${reserve.id}/to-gpa`, { method: 'POST' });
      onDeleted(reserve.id);
      onConvertedToGpa?.(gpa);
      onClose();
    } catch (err: any) {
      setError(err?.message || t('reserve_detail_to_gpa_failed'));
    } finally {
      setConverting(false);
    }
  };

  const retard = reserve ? reserveOverdueDays({ status: form.status, due_date: form.due_date }) : 0;

  return (
    <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center sm:p-4">
      <motion.div
        className="absolute inset-0"
        style={{ background: 'rgba(0,0,0,0.5)' }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        // Pas de fermeture au clic sur le fond : un appui involontaire faisait perdre la saisie.
        // On ferme par la croix ou « Annuler ».
      />
      <motion.div
        ref={setPanelRef}
        className="relative w-full sm:max-w-2xl h-[94dvh] sm:h-auto sm:max-h-[92dvh] rounded-t-2xl sm:rounded-xl shadow-2xl flex flex-col overflow-hidden"
        style={{ background: 'var(--tblr-surface)', y: sheetY }}
        initial={reduceMotion ? { opacity: 0 } : isPhone ? { y: '100%' } : { opacity: 0, scale: 0.9 }}
        animate={reduceMotion ? { opacity: 1 } : isPhone ? { y: 0 } : { opacity: 1, scale: 1 }}
        exit={reduceMotion ? { opacity: 0 } : isPhone ? { y: panelHeight() } : { opacity: 0, scale: 0.9 }}
        transition={PANEL_SPRING}
        drag={sheetGesture ? 'y' : false}
        dragListener={false}
        dragControls={dragControls}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0.1, bottom: 1 }}
        dragMomentum={false}
        onDragStart={() => { draggedRef.current = true; }}
        onDragEnd={(_, info) => {
          // On décide sur le point d'arrivée projeté du geste, pas sur la
          // position du doigt : un geste court mais rapide ferme la fiche.
          const current = Number(sheetY.get()) || 0;
          if (current + projectMomentum(info.velocity.y) > panelHeight() / 2) {
            onClose();
          } else {
            const spring = Math.abs(info.velocity.y) > FLICK_VELOCITY ? FLICK_SPRING : PANEL_SPRING;
            animate(sheetY, 0, { ...spring, velocity: info.velocity.y });
          }
          setTimeout(() => { draggedRef.current = false; }, 0);
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id('dialog-title')}
      >
        {/* En-tête, qui sert aussi de poignée sur téléphone */}
        <div
          className="shrink-0"
          style={sheetGesture ? { touchAction: 'none' } : undefined}
          onPointerDown={e => { if (sheetGesture) dragControls.start(e); }}
          onClickCapture={e => { if (draggedRef.current) { e.preventDefault(); e.stopPropagation(); } }}
        >
          {sheetGesture && (
            <div className="flex justify-center pt-2 -mb-1" aria-hidden="true">
              <div className="w-9 h-1.5 rounded-full bg-[var(--tblr-border)]" />
            </div>
          )}
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 sm:gap-3 px-4 py-3 border-b border-[var(--tblr-border)]">
            <div className="min-w-0 basis-full sm:basis-auto flex-1">
              <div id={id('dialog-title')} className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">
                {isNew ? 'Nouvelle réserve' : `Réserve N° ${reserve?.number ?? '-'}`}
              </div>
              <div className="font-bold text-[var(--tblr-text)] truncate">{form.title || (isNew ? '' : reserve?.title)}</div>
            </div>
            {nav && (
              <div className="flex items-center gap-0.5" role="group" aria-label={t('reserve_detail_nav_label')}>
                <button
                  type="button" onClick={() => naviguer('prev')} disabled={!nav.onPrev}
                  className="p-2 min-h-11 min-w-11 rounded-lg hover:bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)] disabled:opacity-30"
                  aria-label={t('reserve_detail_prev')} title={t('reserve_detail_prev')}
                ><IconChevronLeft size={18} /></button>
                <span className="px-1 text-[0.6875rem] font-bold tabular-nums text-[var(--tblr-muted)]" aria-live="polite">{nav.index + 1} / {nav.total}</span>
                <button
                  type="button" onClick={() => naviguer('next')} disabled={!nav.onNext}
                  className="p-2 min-h-11 min-w-11 rounded-lg hover:bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)] disabled:opacity-30"
                  aria-label={t('reserve_detail_next')} title={t('reserve_detail_next')}
                ><IconChevronRight size={18} /></button>
              </div>
            )}
            <StatusSelect value={form.status} onChange={s => set('status', s)} label="Statut rapide" className="min-w-0 max-w-[9rem] sm:max-w-[12rem] min-h-11" />
            <button type="button" onClick={onClose} className="ml-auto shrink-0 min-h-11 min-w-11 p-2 rounded-lg hover:bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)]" aria-label="Fermer">
              <IconX size={18} />
            </button>
          </div>
        </div>

        {/* Corps */}
        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
          {error && <div className="text-xs font-medium text-red-600 bg-red-50 dark:bg-red-900/20 rounded-lg p-2">{error}</div>}

          <div className="space-y-1">
            <label className={labelClass} htmlFor={id('title')}>Intitulé</label>
            <input id={id('title')} type="text" className={inputClass} value={form.title} onChange={e => set('title', e.target.value)} placeholder="ex : Peinture à reprendre" autoFocus={isNew} />
          </div>

          {/* Photos : le geste principal sur le chantier, donc en haut de la fiche */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className={labelClass}>Photos ({photos.length + queued.length})</label>
              {preparing > 0 && <span className="flex items-center gap-1 text-[0.6875rem] text-[var(--tblr-muted)]"><IconLoader2 size={12} className="animate-spin" /> Préparation…</span>}
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="aspect-square rounded-lg border-2 border-dashed border-[var(--tblr-border)] flex flex-col items-center justify-center gap-1 text-[var(--tblr-muted)] hover:border-blue-500 hover:text-blue-600 transition-colors"
              >
                <IconCamera size={24} />
                <span className="text-[0.6875rem] font-bold">Prendre une photo</span>
              </button>
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="aspect-square rounded-lg border-2 border-dashed border-[var(--tblr-border)] flex flex-col items-center justify-center gap-1 text-[var(--tblr-muted)] hover:border-blue-500 hover:text-blue-600 transition-colors"
              >
                <IconPhotoPlus size={24} />
                <span className="text-[0.6875rem] font-bold">Depuis la galerie</span>
              </button>
              {photos.map((photo, photoIndex) => (
                <div key={photo.id} className="relative aspect-square group">
                  {photo.pendingSync ? (
                    <img
                      src={photo.localPreviewUrl} alt={photo.caption || 'Photo de la réserve'}
                      className="w-full h-full object-cover rounded-lg opacity-90 cursor-zoom-in"
                      onClick={() => setViewerIndex(photoIndex)}
                    />
                  ) : (
                    // Miniature dans la grille ; un appui ouvre la photo complète dans la visionneuse (au-dessus de la fiche).
                    <ReservePhotoImage
                      photo={photo}
                      alt={photo.caption || 'Photo de la réserve'}
                      className="w-full h-full object-cover rounded-lg cursor-zoom-in"
                      onClick={() => setViewerIndex(photoIndex)}
                    />
                  )}
                  {photo.pendingSync && (
                    <span className={cn('absolute bottom-1 left-1 px-1.5 py-0.5 rounded text-white text-[0.6875rem] font-bold', photo.syncError ? 'bg-red-600/90' : 'bg-black/60')} title={photo.syncError}>
                      {photo.syncError ? "Envoi refusé" : "En attente d'envoi"}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => removePhoto(photo)}
                    className="absolute top-1 right-1 p-1 rounded-full bg-black/60 text-white opacity-80 hover:opacity-100"
                    aria-label="Supprimer la photo"
                  >
                    <IconX size={12} />
                  </button>
                </div>
              ))}
              {queued.map((q, i) => (
                <div key={q.preview} className="relative aspect-square">
                  <img src={q.preview} alt="Photo à envoyer" className="w-full h-full object-cover rounded-lg opacity-90" />
                  <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/60 text-white text-[0.6875rem] font-bold">À envoyer</span>
                  <button type="button" onClick={() => removeQueued(i)} className="absolute top-1 right-1 p-1 rounded-full bg-black/60 text-white" aria-label="Retirer la photo">
                    <IconX size={12} />
                  </button>
                </div>
              ))}
            </div>
            <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={e => { keepLocalCopy(Array.from(e.target.files ?? [])); handleFiles(e.target.files); e.target.value = ''; }} />
            <input ref={galleryInputRef} type="file" accept="image/*" multiple className="hidden" onChange={e => { handleFiles(e.target.files); e.target.value = ''; }} />
          </div>

          {/* Extrait de plan */}
          {plan && planX != null && planY != null ? (
            <div className="space-y-1">
              <label className={labelClass}>Repérage sur le plan</label>
              <div className="flex gap-3 items-start">
                <PlanExcerpt fileUrl={plan.file_url} x={planX} y={planY} label={String(reserve?.number ?? '+')} couleur={responsable ? couleurResponsable : undefined} className="w-40 h-40 object-cover shrink-0" />
                <div className="text-xs text-[var(--tblr-muted)] space-y-2 pt-1">
                  <div className="flex items-center gap-1"><IconMapPin size={14} /> {plan.name}</div>
                  <button type="button" onClick={openPicker} className="px-3 py-1.5 pointer-coarse:min-h-11 rounded-lg bg-[var(--tblr-surface-2)] text-[var(--tblr-text)] font-bold">Déplacer le repère</button>
                </div>
              </div>
            </div>
          ) : plans.length > 0 ? (
            <div className="space-y-1">
              <label className={labelClass}>Repérage sur le plan</label>
              <button
                type="button"
                onClick={openPicker}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 pointer-coarse:min-h-11 rounded-lg border-2 border-dashed border-[var(--tblr-border)] text-sm font-bold text-[var(--tblr-muted)] hover:border-blue-500 hover:text-blue-600 transition-colors"
              >
                <IconMapPin size={16} /> Localiser sur le plan
              </button>
            </div>
          ) : null}

          {/* Suivi : réponse de l'entreprise ou remarque de la maîtrise d'œuvre, comme la réponse d'une observation du DET */}
          {!isNew && (
            <div className="space-y-1">
              <label className={labelClass} htmlFor="reserve-reponse">Suivi / réponse</label>
              <textarea
                id="reserve-reponse"
                className={cn(inputClass, 'min-h-[72px]', form.status === 'Levée refusée par le MOE' && 'border-pink-400')}
                value={form.reponse}
                onChange={e => set('reponse', e.target.value)}
                maxLength={5000}
                placeholder={form.status === 'Levée refusée par le MOE'
                  ? "Ce qui n'est pas satisfaisant, reprise attendue…"
                  : "Réponse de l'entreprise ou remarque de la maîtrise d'œuvre…"}
              />
              {form.status === 'Levée refusée par le MOE' && !form.reponse.trim() && (
                <div className="text-xs text-pink-700 dark:text-pink-400">Levée refusée : précisez ce qui reste à reprendre.</div>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className={labelClass} htmlFor={id('batiment')}>Bâtiment</label>
              <input id={id('batiment')} type="text" className={inputClass} value={form.batiment} onChange={e => set('batiment', e.target.value)} placeholder="ex : Bâtiment A" />
            </div>
            <div className="space-y-1">
              <label className={labelClass} htmlFor={id('local')}>Local</label>
              <input id={id('local')} type="text" className={inputClass} value={form.local} onChange={e => set('local', e.target.value)} placeholder="ex : Salle 12" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className={labelClass} htmlFor={id('lots')}>Lots</label>
              <Select inputId={id('lots')}
                isMulti
                options={withCurrent(lotOptions, form.lots)}
                value={form.lots.map(v => ({ value: v, label: v }))}
                onChange={(vals: any) => changerLots((vals || []).map((v: any) => v.value))}
                placeholder="Choisir…"
                className="text-sm"
                menuPortalTarget={document.body}
                styles={{ menuPortal: base => ({ ...base, zIndex: 200 }) }}
              />
            </div>
            <div className="space-y-1">
              <label className={labelClass} htmlFor={id('entreprises')}>En charge (entreprises)</label>
              <Select inputId={id('entreprises')}
                isMulti
                options={withCurrent(entrepriseOptions, form.entreprises)}
                value={form.entreprises.map(v => ({ value: v, label: v }))}
                onChange={(vals: any) => set('entreprises', (vals || []).map((v: any) => v.value))}
                placeholder="Choisir…"
                className="text-sm"
                menuPortalTarget={document.body}
                styles={{ menuPortal: base => ({ ...base, zIndex: 200 }) }}
              />
            </div>
          </div>

          {responsable && (
            <p className="flex items-center gap-2 text-xs text-[var(--tblr-muted)]" data-testid="reserve-couleur">
              <span aria-hidden className="inline-block h-3.5 w-3.5 shrink-0 rounded-full" style={{ backgroundColor: couleurResponsable }} />
              <span>
                Couleur de suivi : <strong className="text-[var(--tblr-text)]">{responsable.nom}</strong>
                {couleurResponsable === RESERVE_COULEUR_NEUTRE && ' (couleur attribuée à l\'enregistrement)'}
              </span>
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1 min-w-0">
              <label className={labelClass} htmlFor={id('created')}>Créée le</label>
              <input id={id('created')}
                type="date" className={inputClass} value={form.created_at}
                onChange={e => setForm(prev => ({ ...prev, created_at: e.target.value, due_date: isNew ? plusDays(e.target.value, 15) : prev.due_date }))}
              />
            </div>
            <div className="space-y-1">
              <label className={labelClass} htmlFor={id('deadline')}>Échéance {retard > 0 && <span className="text-red-600">(+{retard} j)</span>}</label>
              <input id={id('deadline')} type="date" className={inputClass} value={form.due_date} onChange={e => set('due_date', e.target.value)} />
            </div>
          </div>

          <div className="space-y-1 sm:hidden">
            <label className={labelClass} htmlFor={id('status')}>Statut</label>
            <select id={id('status')} className={inputClass} value={form.status} onChange={e => set('status', e.target.value as ReserveStatus)}>
              {RESERVE_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>

          {/* En bas de la fiche : on le saisit une fois les champs structurés renseignés. */}
          <div className="space-y-1">
            <label className={labelClass} htmlFor={id('comment')}>Commentaire</label>
            <textarea id={id('comment')} className={cn(inputClass, 'min-h-[72px]')} value={form.description} onChange={e => set('description', e.target.value)} placeholder="État constaté, ce qui reste à faire…" />
          </div>
        </div>

        {/* Pied */}
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-t border-[var(--tblr-border)] shrink-0" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
          {!isNew && (
            <button type="button" onClick={handleDelete} className="p-2.5 rounded-lg text-[var(--tblr-muted)] hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20" title="Supprimer la réserve" aria-label="Supprimer la réserve">
              <IconTrash size={18} />
            </button>
          )}
          {!isNew && onConvertedToGpa && apiBase === '/api/reserves' && (
            <button type="button" onClick={handleConvertToGpa} disabled={converting}
              className="p-2.5 rounded-lg text-[var(--tblr-muted)] hover:text-[var(--tblr-text)] hover:bg-[var(--tblr-surface-2)] disabled:opacity-50"
              title={t('reserve_detail_to_gpa')} aria-label={t('reserve_detail_to_gpa')}>
              {converting ? <IconLoader2 size={18} className="animate-spin" /> : <IconArrowsExchange size={18} />}
            </button>
          )}
          <div className="flex-1" />
          <button type="button" onClick={onClose} className="min-h-11 px-4 py-2.5 text-sm font-bold text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]">Annuler</button>
          {!isNew && nav?.onNext && (
            <button
              type="button"
              onClick={() => handleSave(true)}
              disabled={saving || preparing > 0}
              className="hidden sm:flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-bold bg-[var(--tblr-surface-2)] text-[var(--tblr-text)] hover:bg-zinc-200 dark:hover:bg-zinc-700 disabled:opacity-50"
            >
              {t('reserve_detail_save_next')} <IconChevronRight size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={() => handleSave()}
            disabled={saving || preparing > 0}
            className="flex min-h-11 items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-bold disabled:opacity-50"
          >
            {saving ? <IconLoader2 size={16} className="animate-spin" /> : <IconDeviceFloppy size={16} />}
            {isNew ? 'Créer la réserve' : 'Enregistrer'}
          </button>
        </div>
      </motion.div>

      {viewerIndex !== null && (
        <ReservePhotoViewer photos={photos} index={viewerIndex} onIndexChange={setViewerIndex} onClose={closeViewer} />
      )}

      {/* Choix de l'emplacement sur le plan, plein écran au-dessus de la fiche */}
      {picking && (
        <div className="absolute inset-0 z-10 flex flex-col" style={{ background: 'var(--tblr-surface)' }} role="dialog" aria-modal="true" aria-label="Localiser la réserve sur le plan">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-[var(--tblr-border)] shrink-0" style={{ paddingTop: 'max(0.5rem, env(safe-area-inset-top))' }}>
            <select
              aria-label="Plan"
              className="flex-1 min-w-0 bg-zinc-100 dark:bg-zinc-800 border-none rounded-lg px-3 py-2 pointer-coarse:min-h-11 text-sm font-bold outline-none"
              value={pickPlanId || ''}
              onChange={e => { setPickPlanId(e.target.value || null); setPickCoords(null); }}
            >
              {plans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button type="button" onClick={() => setPicking(false)} className="p-2 rounded-lg hover:bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)]" aria-label="Fermer sans placer">
              <IconX size={18} />
            </button>
          </div>
          <div className="px-3 py-2 text-xs font-medium text-[var(--tblr-muted)] flex items-center gap-1 shrink-0">
            <IconMapPin size={14} className={pickCoords ? 'text-green-600' : 'text-blue-600'} />
            {pickCoords ? 'Repère posé. Touchez ailleurs pour le déplacer.' : 'Touchez le plan à l\'emplacement de la réserve.'}
          </div>
          <div className="flex-1 min-h-0 px-3">
            {pickPlan && (
              <PlanAnnotator
                key={pickPlan.id}
                fileUrl={pickPlan.file_url}
                markers={(existingMarkers ?? []).filter(m => m.planId === pickPlan.id && m.id !== reserve?.id)}
                pendingMarker={pickCoords}
                onAddMarker={(x, y) => setPickCoords({ x, y })}
                isAddingMode
              />
            )}
          </div>
          <div className="flex items-center gap-2 px-4 py-3 border-t border-[var(--tblr-border)] shrink-0" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
            <div className="flex-1" />
            <button type="button" onClick={() => setPicking(false)} className="px-4 py-2.5 text-sm font-bold text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]">Annuler</button>
            <button
              type="button"
              disabled={!pickCoords || !pickPlanId}
              onClick={() => {
                if (pickCoords && pickPlanId) setPlaced({ planId: pickPlanId, x: pickCoords.x, y: pickCoords.y });
                setPicking(false);
              }}
              className="flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-bold disabled:opacity-50"
            >
              <IconMapPin size={16} /> Valider l'emplacement
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default ReserveDetail;
