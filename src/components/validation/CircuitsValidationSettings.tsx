// Paramètres > Circuits de validation : les circuits du cabinet pour les visas (factures et
// situations plus tard). Liste à gauche, éditeur React Flow à droite. Rien ne s'écrit tant que la
// liste n'a pas été lue (useLectureGarantie) ; l'enregistrement renvoie la révision lue
// (409 DOC_STALE si quelqu'un a modifié le circuit entre-temps).
import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconPlus, IconTrash, IconDeviceFloppy, IconStarFilled, IconRoute } from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import { useLectureGarantie } from '../../hooks/useLectureGarantie';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { circuitsApi, type CircuitModele } from '../../lib/validationCircuitApi';
import { circuitParDefaut, validerGraphe, type GrapheCircuit } from '../../lib/validationCircuit';
import { CircuitEditor, type MembreEquipe } from './CircuitEditor';

interface Brouillon {
  id: string | null;
  nom: string;
  graphe: GrapheCircuit;
  par_defaut: boolean;
  actif: boolean;
  revision: number | null;
}

const depuis = (c: CircuitModele): Brouillon => ({ id: c.id, nom: c.nom, graphe: c.graphe, par_defaut: c.par_defaut, actif: c.actif, revision: c.revision });

export function CircuitsValidationSettings() {
  const { t } = useTranslation();
  const [circuits, setCircuits] = useState<CircuitModele[]>([]);
  const [membres, setMembres] = useState<MembreEquipe[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [brouillon, setBrouillon] = useState<Brouillon | null>(null);
  const [modifie, setModifie] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const [message, setMessage] = useState<{ texte: string; erreur?: boolean } | null>(null);
  const { confirm, dialog } = useConfirmDialog();

  const lire = useCallback(async () => {
    const [c, equipe, r] = await Promise.all([
      circuitsApi.lister('visa'),
      apiFetch<MembreEquipe[]>('/api/team'),
      circuitsApi.roles(),
    ]);
    return { c, equipe, r };
  }, []);
  const appliquer = useCallback((d: { c: CircuitModele[]; equipe: MembreEquipe[]; r: { role: string }[] } | null) => {
    setCircuits(d?.c ?? []);
    setMembres((d?.equipe ?? []).filter(m => m && m.id));
    setRoles((d?.r ?? []).map(x => x.role));
    setBrouillon(b => b ?? (d?.c?.[0] ? depuis(d.c[0]) : null));
  }, []);
  const lecture = useLectureGarantie(lire, appliquer);

  const erreurs = useMemo(() => (brouillon ? validerGraphe(brouillon.graphe) : []), [brouillon]);

  const changer = (patch: Partial<Brouillon>) => { setBrouillon(b => (b ? { ...b, ...patch } : b)); setModifie(true); };

  const quitterSiModifie = async () => !modifie || confirm({
    title: t('circuit_abandon_titre'), message: t('circuit_abandon_message'),
    confirmLabel: t('circuit_abandon_ok'), cancelLabel: t('circuit_annuler'), tone: 'danger',
  });

  const ouvrir = async (c: CircuitModele) => { if (await quitterSiModifie()) { setBrouillon(depuis(c)); setModifie(false); setMessage(null); } };
  const nouveau = async () => {
    if (!(await quitterSiModifie())) return;
    setBrouillon({ id: null, nom: t('circuit_nom_defaut'), graphe: circuitParDefaut(), par_defaut: circuits.length === 0, actif: true, revision: null });
    setModifie(true);
    setMessage(null);
  };

  const enregistrer = async () => {
    if (!brouillon || !lecture.pret) return;
    setOccupe(true);
    setMessage(null);
    try {
      const corps = { domaine: 'visa' as const, nom: brouillon.nom, graphe: brouillon.graphe, par_defaut: brouillon.par_defaut, actif: brouillon.actif };
      const r = brouillon.id
        ? await circuitsApi.modifier(brouillon.id, { ...corps, revision: brouillon.revision ?? undefined })
        : await circuitsApi.creer(corps);
      setCircuits(liste => {
        const autres = liste.filter(c => c.id !== r.id).map(c => (r.par_defaut ? { ...c, par_defaut: false } : c));
        return [r, ...autres].sort((a, b) => Number(b.par_defaut) - Number(a.par_defaut) || a.nom.localeCompare(b.nom, 'fr'));
      });
      setBrouillon(depuis(r));
      setModifie(false);
      setMessage(r.erreurs.length ? { texte: t('circuit_enregistre_brouillon'), erreur: true } : { texte: t('circuit_enregistre') });
    } catch (e: any) {
      setMessage({ texte: e?.message || t('circuit_erreur'), erreur: true });
    } finally { setOccupe(false); }
  };

  const supprimer = async () => {
    if (!brouillon?.id) { setBrouillon(null); setModifie(false); return; }
    const ok = await confirm({
      title: t('circuit_supprimer_titre'), message: t('circuit_supprimer_message'),
      confirmLabel: t('circuit_supprimer'), cancelLabel: t('circuit_annuler'), tone: 'danger',
    });
    if (!ok) return;
    try {
      await circuitsApi.supprimer(brouillon.id);
      const restants = circuits.filter(c => c.id !== brouillon.id);
      setCircuits(restants);
      setBrouillon(restants[0] ? depuis(restants[0]) : null);
      setModifie(false);
    } catch (e: any) { setMessage({ texte: e?.message || t('circuit_erreur'), erreur: true }); }
  };

  if (lecture.etat === 'chargement') return <div className="card p-4 text-sm text-[var(--tblr-muted)]">{t('circuit_chargement')}</div>;
  if (lecture.etat === 'erreur') {
    return (
      <div className="card p-4 space-y-2">
        <p className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{lecture.erreur?.message || t('circuit_erreur')}</p>
        <button type="button" className="btn btn-secondary text-xs" onClick={lecture.reessayer}>{t('circuit_reessayer')}</button>
      </div>
    );
  }

  return (
    <div className="card p-4 space-y-4">
      {dialog}
      <div>
        <h2 className="text-base font-bold text-[var(--tblr-text)] flex items-center gap-2"><IconRoute size={18} /> {t('circuit_titre')}</h2>
        <p className="text-xs text-[var(--tblr-muted)] mt-1">{t('circuit_intro')}</p>
      </div>

      <div className="flex flex-col md:flex-row gap-4">
        <nav className="w-full md:w-52 shrink-0 space-y-1" aria-label={t('circuit_titre')}>
          {circuits.map(c => (
            <button key={c.id} type="button" onClick={() => ouvrir(c)}
              className="w-full text-left px-3 py-2 text-sm flex items-center gap-2"
              style={{
                borderRadius: 4,
                background: brouillon?.id === c.id ? 'var(--tblr-primary-lt)' : 'transparent',
                color: brouillon?.id === c.id ? 'var(--tblr-primary)' : 'var(--tblr-text)',
              }}>
              <span className="truncate flex-1">{c.nom}</span>
              {c.par_defaut && <IconStarFilled size={12} aria-label={t('circuit_par_defaut')} />}
              {(!c.actif || c.erreurs.length > 0) && <span className="text-[0.6875rem] text-[var(--tblr-muted)]">{t('circuit_inactif_court')}</span>}
            </button>
          ))}
          <button type="button" className="btn btn-secondary text-xs w-full justify-center" onClick={nouveau}><IconPlus size={14} /> {t('circuit_nouveau')}</button>
        </nav>

        <div className="flex-1 min-w-0 space-y-3">
          {!brouillon && <p className="text-sm text-[var(--tblr-muted)]">{t('circuit_aucun')}</p>}
          {brouillon && (
            <>
              <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                <label className="flex-1 text-xs font-semibold text-[var(--tblr-muted)]">{t('circuit_nom')}
                  <input className="tblr-input w-full text-sm mt-1" value={brouillon.nom} maxLength={120} onChange={e => changer({ nom: e.target.value })} />
                </label>
                <label className="flex items-center gap-2 text-sm text-[var(--tblr-text)]">
                  <input type="checkbox" checked={brouillon.actif} onChange={e => changer({ actif: e.target.checked })} /> {t('circuit_actif')}
                </label>
                <label className="flex items-center gap-2 text-sm text-[var(--tblr-text)]">
                  <input type="checkbox" checked={brouillon.par_defaut} onChange={e => changer({ par_defaut: e.target.checked })} /> {t('circuit_par_defaut')}
                </label>
              </div>
              <CircuitEditor graphe={brouillon.graphe} onChange={g => changer({ graphe: g })} membres={membres} roles={roles} />
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="btn btn-primary text-xs" disabled={occupe || !modifie || !brouillon.nom.trim()} onClick={enregistrer}>
                  <IconDeviceFloppy size={14} /> {erreurs.length ? t('circuit_enregistrer_brouillon') : t('circuit_enregistrer')}
                </button>
                <button type="button" className="btn btn-ghost text-xs" disabled={occupe} onClick={supprimer}><IconTrash size={14} /> {t('circuit_supprimer')}</button>
                {message && <span className="text-xs" role="status" style={{ color: message.erreur ? 'var(--tblr-warning)' : 'var(--tblr-success)' }}>{message.texte}</span>}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
