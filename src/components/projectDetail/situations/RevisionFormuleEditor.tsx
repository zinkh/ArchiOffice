// Formule de révision ou d'actualisation d'un marché, par les index BTP de
// l'INSEE (src/lib/revisionPrix.ts). Saisie en chaînes (virgule décimale
// tolérée), convertie en formule à l'enregistrement du marché.
import { useEffect, useId, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconPlus, IconRefresh, IconTrash } from '@tabler/icons-react';
import { Champ, inputClass, boutonSecondaire } from './DialogShell';
import { indexBtpApi, type CatalogueIndexBtp, type ValeurIndexBtp } from '../../../lib/indexBtpApi';
import {
  DECIMALES_DEFAUT, estPeriode, libellePeriode, lireFormule, validerFormule,
  type FormuleRevision, type ModeArrondi, type TypeFormule,
} from '../../../lib/revisionPrix';

export interface SaisieIndex { code: string; poids: string; valeur_base: string }

export interface SaisieFormule {
  type: TypeFormule;
  mois_zero: string;
  fixe: string;
  decalage_mois: string;
  date_debut: string;
  decimales: string;
  arrondi: ModeArrondi;
  indices: SaisieIndex[];
}

const texte = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const nombre = (v: string): number => {
  const n = parseFloat(v.replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

export function saisieDepuisFormule(raw: unknown): SaisieFormule {
  const f = lireFormule(raw);
  return {
    type: f?.type ?? 'revision',
    mois_zero: f?.mois_zero ?? '',
    fixe: f && (f.indices.length || f.fixe) ? texte(f.fixe) : '0,15',
    decalage_mois: f?.decalage_mois ? String(f.decalage_mois) : '0',
    date_debut: f?.date_debut ?? '',
    decimales: String(f?.decimales ?? DECIMALES_DEFAUT),
    arrondi: f?.arrondi ?? 'proche',
    indices: (f?.indices ?? []).map((i) => ({ code: i.code, poids: texte(i.poids), valeur_base: texte(i.valeur_base) })),
  };
}

/** Formule envoyée au serveur ; sans index, null (coefficient saisi sur chaque situation). */
export function formuleDepuisSaisie(s: SaisieFormule): FormuleRevision | null {
  const indices = s.indices
    .filter((i) => i.code.trim())
    .map((i) => ({
      code: i.code.trim().toUpperCase(),
      poids: nombre(i.poids),
      valeur_base: i.valeur_base.trim() === '' ? null : nombre(i.valeur_base),
    }));
  if (!indices.length) return null;
  return {
    type: s.type,
    mois_zero: s.mois_zero,
    fixe: nombre(s.fixe),
    indices,
    decalage_mois: Math.max(0, Math.trunc(nombre(s.decalage_mois))),
    date_debut: s.date_debut || null,
    decimales: s.decimales.trim() === '' ? DECIMALES_DEFAUT : Math.trunc(nombre(s.decimales)),
    arrondi: s.arrondi,
  };
}

export function RevisionFormuleEditor({ value, onChange }: { value: SaisieFormule; onChange: (v: SaisieFormule) => void }) {
  const { t } = useTranslation();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const [catalogue, setCatalogue] = useState<CatalogueIndexBtp | null>(null);
  const [bases, setBases] = useState<Record<string, ValeurIndexBtp>>({});
  const [sync, setSync] = useState<{ busy: boolean; message: string; erreur: boolean }>({ busy: false, message: '', erreur: false });

  const charger = () => indexBtpApi.catalogue().then(setCatalogue).catch(() => setCatalogue(null));
  useEffect(() => { void charger(); }, []);

  const codes = value.indices.map((i) => i.code.trim().toUpperCase()).filter((c) => /^[A-Z0-9]{2,8}$/.test(c));
  const cleBases = `${codes.join(',')}|${value.mois_zero}`;
  // Valeurs du mois zéro publiées par l'INSEE : proposées en indication à côté de la saisie.
  useEffect(() => {
    if (!codes.length || !estPeriode(value.mois_zero)) { setBases({}); return; }
    let actif = true;
    indexBtpApi.valeurs(codes, value.mois_zero)
      .then((vals) => {
        if (!actif) return;
        const parCode: Record<string, ValeurIndexBtp> = {};
        for (const v of vals) if (v.periode === value.mois_zero) parCode[v.code] = v;
        setBases(parCode);
      })
      .catch(() => { if (actif) setBases({}); });
    return () => { actif = false; };
  }, [cleBases]); // eslint-disable-line react-hooks/exhaustive-deps

  const libelles = useMemo(() => new Map((catalogue?.series ?? []).map((s) => [s.code, s.libelle])), [catalogue]);
  const formule = formuleDepuisSaisie(value);
  const erreurs = formule ? validerFormule({ ...formule, indices: formule.indices.map((i) => ({ ...i, valeur_base: i.valeur_base ?? 1 })) }) : [];
  const set = <K extends keyof SaisieFormule>(k: K, v: SaisieFormule[K]) => onChange({ ...value, [k]: v });
  const setIndex = (n: number, patch: Partial<SaisieIndex>) =>
    set('indices', value.indices.map((i, k) => (k === n ? { ...i, ...patch } : i)));

  const synchroniser = async () => {
    setSync({ busy: true, message: '', erreur: false });
    try {
      const bilan = await indexBtpApi.synchroniser();
      setSync({
        busy: false, erreur: false,
        message: t('revision_prix_sync_done', {
          nouvelles: bilan.nb_nouvelles, revisees: bilan.nb_revisees,
          periode: bilan.derniere_periode ? libellePeriode(bilan.derniere_periode) : '',
        }),
      });
      await charger();
    } catch (e: any) {
      setSync({ busy: false, erreur: true, message: e?.message || t('revision_prix_sync_failed') });
    }
  };

  const derniere = catalogue?.derniere_sync_reussie;
  const dernierePeriode = (catalogue?.series ?? []).find((s) => s.code === 'BT01')?.derniere_periode ?? derniere?.derniere_periode ?? null;

  return (
    <div className="space-y-3 rounded-lg border border-[var(--tblr-border)] p-3">
      <div role="radiogroup" aria-label={t('revision_prix_type')} className="grid grid-cols-2 w-full sm:inline-grid sm:w-auto rounded-lg border border-[var(--tblr-border)] p-0.5 bg-[var(--tblr-surface-2)]">
        {(['revision', 'actualisation'] as const).map((type) => (
          <button
            key={type} type="button" role="radio" aria-checked={value.type === type}
            onClick={() => set('type', type)}
            className={'px-3 py-1.5 rounded-md text-xs font-bold transition ' + (value.type === type
              ? 'bg-[var(--tblr-surface)] text-[var(--tblr-text)] shadow-sm'
              : 'text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]')}
          >
            {t(type === 'revision' ? 'revision_prix_type_revision' : 'revision_prix_type_actualisation')}
          </button>
        ))}
      </div>
      <p className="text-xs text-[var(--tblr-muted)]">
        {t(value.type === 'revision' ? 'revision_prix_type_revision_hint' : 'revision_prix_type_actualisation_hint')}
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 items-end">
        <Champ label={t('revision_prix_mois_zero')} htmlFor={id('m0')}>
          <input id={id('m0')} type="month" className={inputClass} value={value.mois_zero} onChange={(e) => set('mois_zero', e.target.value)} />
        </Champ>
        <Champ label={t('revision_prix_fixe')} htmlFor={id('fixe')}>
          <input id={id('fixe')} inputMode="decimal" className={inputClass + ' tabular-nums'} value={value.fixe} onChange={(e) => set('fixe', e.target.value)} />
        </Champ>
        {value.type === 'revision' ? (
          <Champ label={t('revision_prix_decalage')} htmlFor={id('dec')}>
            <input id={id('dec')} type="number" min={0} max={12} step={1} className={inputClass + ' tabular-nums'} value={value.decalage_mois} onChange={(e) => set('decalage_mois', e.target.value)} />
          </Champ>
        ) : (
          <Champ label={t('revision_prix_date_debut')} htmlFor={id('deb')}>
            <input id={id('deb')} type="date" className={inputClass} value={value.date_debut} onChange={(e) => set('date_debut', e.target.value)} />
          </Champ>
        )}
        <Champ label={t('revision_prix_arrondi')} htmlFor={id('arr')}>
          <div className="flex gap-1">
            <input
              id={id('arr')} type="number" min={0} max={6} step={1} aria-label={t('revision_prix_decimales')}
              className={inputClass + ' tabular-nums !w-14'} value={value.decimales} onChange={(e) => set('decimales', e.target.value)}
            />
            <select aria-label={t('revision_prix_arrondi_mode')} className={inputClass} value={value.arrondi} onChange={(e) => set('arrondi', e.target.value as ModeArrondi)}>
              <option value="proche">{t('revision_prix_arrondi_proche')}</option>
              <option value="superieur">{t('revision_prix_arrondi_superieur')}</option>
            </select>
          </div>
        </Champ>
      </div>

      <div className="space-y-2">
        <p className="text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">{t('revision_prix_indices')}</p>
        {value.indices.length === 0 && <p className="text-xs text-[var(--tblr-muted)]">{t('revision_prix_indices_empty')}</p>}
        <datalist id={id('codes')}>
          {(catalogue?.series ?? []).filter((s) => !s.arretee).map((s) => <option key={s.code} value={s.code}>{`${s.code} · ${s.libelle}`}</option>)}
        </datalist>
        {value.indices.map((i, n) => {
          const code = i.code.trim().toUpperCase();
          const base = bases[code];
          return (
            <div key={n} className="grid grid-cols-[1fr_5rem_7rem_auto] gap-2 items-start">
              <div>
                <input
                  list={id('codes')} aria-label={t('revision_prix_code')} placeholder="BT01"
                  className={inputClass + ' uppercase'} value={i.code} onChange={(e) => setIndex(n, { code: e.target.value })}
                />
                {code && <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5 truncate">{libelles.get(code) ?? t('revision_prix_code_inconnu')}</p>}
              </div>
              <input
                aria-label={t('revision_prix_poids')} inputMode="decimal" placeholder={t('revision_prix_poids')}
                className={inputClass + ' tabular-nums'} value={i.poids} onChange={(e) => setIndex(n, { poids: e.target.value })}
              />
              <div>
                <input
                  aria-label={t('revision_prix_valeur_base')} inputMode="decimal"
                  placeholder={base ? String(base.valeur).replace('.', ',') : t('revision_prix_valeur_base')}
                  className={inputClass + ' tabular-nums'} value={i.valeur_base} onChange={(e) => setIndex(n, { valeur_base: e.target.value })}
                />
                <p className="text-[0.6875rem] text-[var(--tblr-muted)] mt-0.5">
                  {base
                    ? t(base.statut === 'definitif' ? 'revision_prix_base_insee_def' : 'revision_prix_base_insee_prov')
                    : estPeriode(value.mois_zero) && code ? t('revision_prix_base_absente') : ''}
                </p>
              </div>
              <button
                type="button" className={boutonSecondaire + ' px-2'} aria-label={t('revision_prix_supprimer_index')}
                onClick={() => set('indices', value.indices.filter((_, k) => k !== n))}
              >
                <IconTrash size={14} aria-hidden />
              </button>
            </div>
          );
        })}
        <button
          type="button" className={boutonSecondaire}
          onClick={() => set('indices', [...value.indices, { code: value.indices.length ? '' : 'BT01', poids: value.indices.length ? '' : '0,85', valeur_base: '' }])}
        >
          <IconPlus size={14} aria-hidden /> {t('revision_prix_ajouter_index')}
        </button>
      </div>

      {formule && erreurs.length > 0 && (
        <ul className="space-y-0.5">
          {erreurs.map((e) => <li key={e} className="text-xs text-[var(--tblr-warning)]">{e}</li>)}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--tblr-border)] pt-2">
        <p className="text-xs text-[var(--tblr-muted)] mr-auto">
          {dernierePeriode
            ? t('revision_prix_insee_a_jour', {
              periode: libellePeriode(dernierePeriode),
              date: derniere?.finished_at ? new Date(derniere.finished_at).toLocaleDateString('fr-FR') : '',
            })
            : t('revision_prix_insee_vide')}
        </p>
        <button type="button" className={boutonSecondaire} onClick={() => { void synchroniser(); }} disabled={sync.busy}>
          <IconRefresh size={14} aria-hidden /> {sync.busy ? t('revision_prix_sync_busy') : t('revision_prix_sync')}
        </button>
        {sync.message && (
          <p role="status" className={'w-full text-xs ' + (sync.erreur ? 'text-[var(--tblr-danger)]' : 'text-[var(--tblr-muted)]')}>{sync.message}</p>
        )}
      </div>
    </div>
  );
}
