import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CONDITIONS_PAR_DEFAUT, avecDelais, conditionsDuContrat, dateDepuis, joursEntre } from '../../lib/contratDetails';
import { DEVOLUTIONS } from '../../lib/contratPhases';
import type { ContratConditions, ContratDetails, ContratMaitreOuvrage, ContratMOE, ContratMOEMission } from '../../types';

interface Props {
  contrat: Partial<ContratMOE>;
  /** Reçoit une fonction de mise à jour : deux saisies rapprochées ne s'écrasent jamais. */
  onChange: (maj: (c: Partial<ContratMOE>) => Partial<ContratMOE>) => void;
}

const COULEUR_TEXTE = { color: 'var(--tblr-text)' };
const COULEUR_DISCRETE = { color: 'var(--tblr-muted)' };

function Bloc({ titre, aide, children }: { titre: string; aide?: string; children: ReactNode }) {
  return (
    <fieldset className="pt-4 border-t space-y-3" style={{ borderColor: 'var(--tblr-border)' }}>
      <legend className="sr-only">{titre}</legend>
      <div>
        <p className="text-sm font-semibold" style={COULEUR_TEXTE}>{titre}</p>
        {aide && <p className="text-xs mt-0.5" style={COULEUR_DISCRETE}>{aide}</p>}
      </div>
      {children}
    </fieldset>
  );
}

function Champ({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="block text-xs font-semibold mb-1" style={COULEUR_DISCRETE}>{label}</span>
      {children}
    </label>
  );
}

function Texte({ label, value, onChange, type = 'text' }: { label: string; value?: string; onChange: (v: string) => void; type?: string }) {
  return <Champ label={label}><input type={type} className="tblr-input w-full" value={value ?? ''} onChange={e => onChange(e.target.value)} /></Champ>;
}

function Nombre({ label, value, onChange, placeholder }: { label: string; value?: number; onChange: (v: number | undefined) => void; placeholder?: string }) {
  return (
    <Champ label={label}>
      <input type="number" min={0} step="any" className="tblr-input w-full" value={value ?? ''} placeholder={placeholder}
        onChange={e => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />
    </Champ>
  );
}

function Zone({ label, value, onChange, lignes = 4 }: { label: string; value?: string; onChange: (v: string) => void; lignes?: number }) {
  return <Champ label={label}><textarea rows={lignes} className="tblr-input w-full" value={value ?? ''} onChange={e => onChange(e.target.value)} /></Champ>;
}

const majDetails = (onChange: Props['onChange']) => (patch: Partial<ContratDetails>) =>
  onChange(c => ({ ...c, details: { ...c.details, ...patch } }));

/** Onglet Général : coordonnées du maître d'ouvrage et description de l'opération. */
export function ContratOperation({ contrat, onChange }: Props) {
  const { t } = useTranslation();
  const d = contrat.details ?? {};
  const mo = d.maitre_ouvrage ?? {};
  const details = majDetails(onChange);
  const client = (patch: Partial<ContratMaitreOuvrage>) =>
    onChange(c => ({ ...c, details: { ...c.details, maitre_ouvrage: { ...c.details?.maitre_ouvrage, ...patch } } }));
  const prive = (contrat.type_moa ?? 'prive') === 'prive';
  const societe = !prive || mo.type === 'societe';
  return (
    <>
      <Bloc titre={t('contrat_det_client')} aide={t('contrat_det_client_help')}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {prive && (
            <Champ label={t('contrat_det_client_type')}>
              <select className="tblr-input w-full" value={mo.type ?? ''}
                onChange={e => client({ type: (e.target.value || undefined) as ContratMaitreOuvrage['type'] })}>
                <option value="">{t('contrat_det_client_auto')}</option>
                <option value="particulier">{t('contrat_det_client_particulier')}</option>
                <option value="societe">{t('contrat_det_client_societe')}</option>
              </select>
            </Champ>
          )}
          {societe && <Texte label={t('contrat_det_societe')} value={mo.societe} onChange={societe => client({ societe })} />}
          {societe && <Texte label={t('contrat_det_rcs')} value={mo.rcs} onChange={rcs => client({ rcs })} />}
          <Texte label={t('contrat_det_representant')} value={mo.representant} onChange={representant => client({ representant })} />
          {societe && <Texte label={t('contrat_det_qualite')} value={mo.qualite} onChange={qualite => client({ qualite })} />}
          <Texte label={t('contrat_det_adresse')} value={mo.adresse} onChange={adresse => client({ adresse })} />
          <Texte label={t('contrat_det_telephone')} type="tel" value={mo.telephone} onChange={telephone => client({ telephone })} />
          <Texte label={t('contrat_det_email')} type="email" value={mo.email} onChange={email => client({ email })} />
        </div>
      </Bloc>
      <Bloc titre={t('contrat_det_operation')}>
        <Texte label={t('contrat_det_objet')} value={d.objet} onChange={objet => details({ objet })} />
        <Zone label={t('contrat_det_programme')} value={d.programme} onChange={programme => details({ programme })} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Texte label={t('contrat_det_cadastre')} value={d.ref_cadastrale} onChange={ref_cadastrale => details({ ref_cadastrale })} />
          <Texte label={t('contrat_det_plu')} value={d.zone_plu} onChange={zone_plu => details({ zone_plu })} />
          <Nombre label={t('contrat_det_terrain')} value={d.surface_terrain} onChange={surface_terrain => details({ surface_terrain })} />
          {contrat.type_contrat === 'rehabilitation' && (
            <>
              <Nombre label={t('contrat_det_existante')} value={d.surface_existante} onChange={surface_existante => details({ surface_existante })} />
              <Nombre label={t('contrat_det_rehabilitee')} value={d.surface_rehabilitee} onChange={surface_rehabilitee => details({ surface_rehabilitee })} />
              <Nombre label={t('contrat_det_extension')} value={d.surface_extension} onChange={surface_extension => details({ surface_extension })} />
            </>
          )}
        </div>
      </Bloc>
    </>
  );
}

/** Onglet Missions : début et durée de chaque mission ; la fin et le délai global du contrat suivent. */
export function ContratDelais({ contrat, onChange }: Props) {
  const { t } = useTranslation();
  const incluses = (contrat.missions_list ?? []).filter(m => m.incluse);
  if (incluses.length === 0) return null;
  const debut = contrat.date_debut?.slice(0, 10);
  const mission = (id: string, patch: Partial<ContratMOEMission>) =>
    onChange(c => avecDelais(c, { missions_list: (c.missions_list ?? []).map(m => (m.id === id ? { ...m, ...patch } : m)) }));
  return (
    <Bloc titre={t('contrat_det_delais')} aide={t(debut ? 'contrat_det_delais_help' : 'contrat_det_delais_sans_date')}>
      <ul className="space-y-3">
        {incluses.map(m => (
          <li key={m.id} className="grid grid-cols-2 sm:grid-cols-[minmax(0,1fr)_10rem_7rem] gap-x-3 gap-y-1 items-end">
            <p className="col-span-2 sm:col-span-1 text-sm sm:pb-2" style={COULEUR_TEXTE}>{m.name}</p>
            <Champ label={t('contrat_det_debut')}>
              <input type="date" className="tblr-input w-full" disabled={!debut} min={debut} aria-label={`${t('contrat_det_debut')} : ${m.name}`}
                value={(m.duree_jours !== undefined && dateDepuis(debut, m.debut_jours ?? 0)) || ''}
                onChange={e => debut && e.target.value && mission(m.id, { debut_jours: joursEntre(debut, e.target.value), duree_jours: m.duree_jours ?? 1 })} />
            </Champ>
            <Champ label={t('contrat_det_duree')}>
              <input type="number" min={1} step={1} className="tblr-input w-full" aria-label={`${t('contrat_det_duree')} : ${m.name}`}
                value={m.duree_jours ?? ''}
                onChange={e => mission(m.id, { duree_jours: e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : undefined })} />
            </Champ>
          </li>
        ))}
      </ul>
    </Bloc>
  );
}

/** `null` s'enregistre, `undefined` non : une condition vidée à la main n'est pas reprise du contrat précédent à la réouverture. */
const videExplicite = <T,>(v: T | undefined): T | undefined => v ?? (null as unknown as undefined);

/** Onglet Honoraires : conditions chiffrées. Un champ vide applique la valeur affichée en gris, ou retire la clause. */
export function ContratConditionsForm({ contrat, onChange }: Props) {
  const { t } = useTranslation();
  const saisies = contrat.details?.conditions ?? {};
  const effectives = conditionsDuContrat({ type_moa: contrat.type_moa ?? 'prive', details: undefined });
  const maj = (patch: Partial<ContratConditions>) =>
    onChange(c => ({ ...c, details: { ...c.details, conditions: { ...c.details?.conditions, ...patch } } }));
  const nombre = (cle: 'tva_rate' | 'taux_horaire_ht' | 'delai_paiement_jours' | 'delai_approbation_jours' | 'reunion_supplementaire_ht' | 'indemnite_resiliation_pct' | 'penalite_plafond_pct') => (
    <Nombre label={t(`contrat_cond_${cle}`)} value={saisies[cle]} onChange={v => maj({ [cle]: videExplicite(v) })}
      placeholder={effectives[cle] !== undefined ? String(effectives[cle]) : t('contrat_cond_omise')} />
  );
  return (
    <Bloc titre={t('contrat_cond_title')} aide={t('contrat_cond_help')}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {nombre('tva_rate')}
        {nombre('taux_horaire_ht')}
        {nombre('delai_paiement_jours')}
        {nombre('delai_approbation_jours')}
        {nombre('reunion_supplementaire_ht')}
        {nombre('indemnite_resiliation_pct')}
        {nombre('penalite_plafond_pct')}
        <Champ label={t('contrat_cond_devolution')}>
          <select className="tblr-input w-full" value={saisies.devolution ?? CONDITIONS_PAR_DEFAUT.devolution}
            onChange={e => maj({ devolution: e.target.value as ContratConditions['devolution'] })}>
            {Object.keys(DEVOLUTIONS).map(id => <option key={id} value={id}>{t(`contrat_cond_devolution_${id}`)}</option>)}
          </select>
        </Champ>
        <Champ label={t('contrat_cond_mediateur')}>
          <input className="tblr-input w-full" value={saisies.mediateur ?? ''} placeholder={CONDITIONS_PAR_DEFAUT.mediateur}
            onChange={e => maj({ mediateur: videExplicite(e.target.value || undefined) })} />
        </Champ>
      </div>
    </Bloc>
  );
}

/** Onglet Clauses : prestations et frais annexes décrits dans le document de la proposition. */
export function ContratTextes({ contrat, onChange }: Props) {
  const { t } = useTranslation();
  const details = majDetails(onChange);
  return (
    <Bloc titre={t('contrat_txt_title')} aide={t('contrat_txt_help')}>
      <Zone lignes={6} label={t('contrat_txt_prestations')} value={contrat.details?.prestations} onChange={prestations => details({ prestations })} />
      <Zone lignes={5} label={t('contrat_txt_frais')} value={contrat.details?.couts_annexes} onChange={couts_annexes => details({ couts_annexes })} />
    </Bloc>
  );
}
