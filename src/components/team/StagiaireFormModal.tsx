import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle, IconFileText, IconInfoCircle, IconLoader2, IconX } from '@tabler/icons-react';
import { launchOriginRef } from '../../lib/launchOrigin';
import { ContactAutocomplete } from '../ContactAutocomplete';
import { ContactModal } from '../ContactModal';
import { ResourceAttachments } from '../ResourceAttachments';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { calculerStage, estDateValide, type AlerteStage } from '../../lib/stagiaireGratification';
import { nomComplet, stagiairesApi, type Stagiaire, type StagiaireEntree } from '../../lib/stagiairesApi';
import type { Contact } from '../../types';
import type { UserProfile } from '../../services/userService';
import { useSettings } from '../../hooks/useSettings';
import { MONO_LABEL } from './teamShared';

interface StagiaireFormModalProps {
  /** `null` : création. */
  initial: Stagiaire | null;
  contacts: Contact[];
  team: UserProfile[];
  onClose: () => void;
  onSaved: (stagiaire: Stagiaire) => void;
  onDeleted: (id: string) => void;
  /** Un contact créé depuis le formulaire est proposé tout de suite par l'écran. */
  onContactCreated: (contact: Contact) => void;
}

const euros = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
const blankToNull = (v: string): string | null => (v.trim() ? v.trim() : null);

const ALERT_TONE: Record<AlerteStage['niveau'], string> = {
  erreur: 'var(--tblr-danger)',
  attention: 'var(--tblr-warning)',
  info: 'var(--tblr-muted)',
};

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className={`${MONO_LABEL} mb-1 block`}>{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[0.6875rem] text-[var(--tblr-muted)]">{hint}</span>}
    </label>
  );
}

export default function StagiaireFormModal({ initial, contacts, team, onClose, onSaved, onDeleted, onContactCreated }: StagiaireFormModalProps) {
  const { t } = useTranslation();
  const uid = useId();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const isEdit = !!initial;
  const confirmOpenRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const { settings } = useSettings();

  const [contactId, setContactId] = useState(initial?.contact_id || '');
  const [tuteurId, setTuteurId] = useState(initial?.tuteur_id || '');
  const [ecole, setEcole] = useState(initial?.ecole || '');
  const [formation, setFormation] = useState(initial?.formation || '');
  const [niveau, setNiveau] = useState(initial?.niveau || '');
  const [mission, setMission] = useState(initial?.mission || '');
  const [naissance, setNaissance] = useState(initial?.date_naissance || '');
  const [debut, setDebut] = useState(initial?.date_debut || '');
  const [fin, setFin] = useState(initial?.date_fin || '');
  const [heures, setHeures] = useState(String(initial?.heures_par_semaine ?? 35));
  const [absence, setAbsence] = useState(String(initial?.jours_absence ?? 0));
  const [gratification, setGratification] = useState(initial?.gratification_mensuelle != null ? String(initial.gratification_mensuelle) : '');
  const [interrompu, setInterrompu] = useState(initial?.interrompu ?? false);
  const [dateInterruption, setDateInterruption] = useState(initial?.date_interruption || '');
  const [notes, setNotes] = useState(initial?.notes || '');
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [created, setCreated] = useState<Contact[]>([]);
  const [createWith, setCreateWith] = useState<string | null>(null);
  const allContacts = useMemo(() => [...created, ...contacts], [created, contacts]);

  const id = (name: string) => `${uid}-${name}`;

  // Montant saisi à la française (« 1 200,50 ») : espaces, espaces insécables et virgule acceptés.
  const parseMontant = (raw: string): number | null => {
    const v = raw.replace(/[\s\u00A0\u202F]/g, '').replace(',', '.');
    if (v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };

  useEffect(() => {
    const first = dialogRef.current?.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea');
    first?.focus();
  }, []);

  // Échap ferme la fenêtre.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !confirmOpenRef.current) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Aperçu en direct : le même calcul que le serveur (src/lib/stagiaireGratification.ts).
  const apercu = useMemo(() => {
    if (!estDateValide(debut) || !estDateValide(fin) || fin < debut) return null;
    const montant = parseMontant(gratification);
    return calculerStage({
      debut,
      fin: interrompu && estDateValide(dateInterruption) && dateInterruption >= debut && dateInterruption <= fin ? dateInterruption : fin,
      heuresParSemaine: Number(heures) > 0 ? Number(heures) : 35,
      joursAbsence: Math.max(0, Math.floor(Number(absence) || 0)),
      dateNaissance: estDateValide(naissance) ? naissance : null,
      gratificationMensuelle: montant !== null && Number.isFinite(montant) ? montant : null,
    });
  }, [debut, fin, heures, absence, naissance, gratification, interrompu, dateInterruption]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!contactId) { setError(t('stagiaires_err_contact') as string); return; }
    const montant = parseMontant(gratification);
    if (montant !== null && (Number.isNaN(montant) || montant < 0)) { setError(t('stagiaires_err_gratification') as string); return; }
    const corps: StagiaireEntree = {
      contact_id: contactId,
      tuteur_id: tuteurId || null,
      ecole: blankToNull(ecole), formation: blankToNull(formation), niveau: blankToNull(niveau), mission: blankToNull(mission),
      date_naissance: naissance || null,
      date_debut: debut, date_fin: fin,
      heures_par_semaine: Number(heures),
      jours_absence: Number(absence) || 0,
      gratification_mensuelle: montant,
      interrompu,
      date_interruption: interrompu && dateInterruption ? dateInterruption : null,
      notes: blankToNull(notes),
    };
    setBusy('save');
    try {
      const saved = isEdit ? await stagiairesApi.modifier(initial!.id, corps) : await stagiairesApi.creer(corps);
      onSaved(saved);
    } catch (err: any) {
      setError(err?.message || (t('stagiaires_err_save') as string));
      setBusy(null);
    }
  }

  async function handleAttestation() {
    if (!initial) return;
    setError(null);
    try {
      const { exportAttestationStagePdf } = await import('../../lib/hrExport');
      await exportAttestationStagePdf(initial, settings ?? {});
    } catch {
      setError(t('stagiaires_export_failed') as string);
    }
  }

  async function handleDelete() {
    if (!initial) return;
    confirmOpenRef.current = true;
    const ok = await confirm({
      title: t('stagiaires_confirm_delete_title', { name: nomComplet(initial) }) as string,
      message: t('stagiaires_confirm_delete_text') as string,
      confirmLabel: t('btn_delete') as string,
      cancelLabel: t('btn_cancel') as string,
      tone: 'danger',
    });
    confirmOpenRef.current = false;
    if (!ok) return;
    setBusy('delete');
    try {
      await stagiairesApi.supprimer(initial.id);
      onDeleted(initial.id);
    } catch (err: any) {
      setError(err?.message || (t('stagiaires_err_delete') as string));
      setBusy(null);
    }
  }

  const createInitial = (() => {
    const [first, ...rest] = (createWith || '').trim().split(/\s+/);
    return rest.length ? { first_name: first, last_name: rest.join(' ') } : { last_name: first || '' };
  })();

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.5)' }}>
      <motion.div
        ref={(node: HTMLDivElement | null) => { dialogRef.current = node; launchOriginRef(node); }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id('title')}
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-[var(--tblr-radius-lg,8px)] shadow-2xl"
        style={{ background: 'var(--tblr-surface)' }}
      >
        <div className="flex items-center justify-between border-b border-[var(--tblr-border)] px-5 py-4">
          <h2 id={id('title')} className="truncate text-base font-bold text-[var(--tblr-text)]">
            {isEdit ? t('stagiaires_edit_title') : t('stagiaires_new_title')}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('btn_cancel') as string} className="btn-ghost rounded-[var(--tblr-radius)] p-2">
            <IconX size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
            <div>
              <span id={id('contact')} className={`${MONO_LABEL} mb-1 block`}>{t('stagiaires_f_contact')}</span>
              <ContactAutocomplete
                contacts={allContacts}
                value={contactId}
                onChange={setContactId}
                onAddNew={setCreateWith}
                addNewLabel={t('stagiaires_f_add_contact') as string}
                placeholder={t('stagiaires_f_contact_placeholder') as string}
                inputClassName="tblr-input w-full"
              />
              {initial?.contact_supprime && <p className="mt-1 text-[0.75rem] text-[var(--tblr-warning)]">{t('stagiaires_contact_deleted')}</p>}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('stagiaires_f_school') as string}><input className="tblr-input w-full" value={ecole} onChange={e => setEcole(e.target.value)} maxLength={500} /></Field>
              <Field label={t('stagiaires_f_formation') as string}><input className="tblr-input w-full" value={formation} onChange={e => setFormation(e.target.value)} maxLength={500} /></Field>
              <Field label={t('stagiaires_f_level') as string}><input className="tblr-input w-full" value={niveau} onChange={e => setNiveau(e.target.value)} maxLength={500} /></Field>
              <Field label={t('stagiaires_f_tutor') as string}>
                <select className="tblr-input w-full" value={tuteurId} onChange={e => setTuteurId(e.target.value)}>
                  <option value="">{t('stagiaires_f_tutor_none')}</option>
                  {team.filter(m => (m.system_role as string) !== 'guest').map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </Field>
            </div>

            <Field label={t('stagiaires_f_mission') as string}>
              <textarea className="tblr-input w-full" rows={2} value={mission} onChange={e => setMission(e.target.value)} maxLength={500} />
            </Field>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field label={t('stagiaires_f_start') as string}><input type="date" required className="tblr-input w-full" value={debut} onChange={e => setDebut(e.target.value)} /></Field>
              <Field label={t('stagiaires_f_end') as string}><input type="date" required className="tblr-input w-full" value={fin} onChange={e => setFin(e.target.value)} /></Field>
              <Field label={t('stagiaires_f_birth') as string} hint={t('stagiaires_f_birth_hint') as string}>
                <input type="date" className="tblr-input w-full" value={naissance} onChange={e => setNaissance(e.target.value)} />
              </Field>
              <Field label={t('stagiaires_f_hours') as string}>
                <input type="number" required min={1} max={48} step={0.5} className="tblr-input w-full" value={heures} onChange={e => setHeures(e.target.value)} />
              </Field>
              <Field label={t('stagiaires_f_absence') as string} hint={t('stagiaires_f_absence_hint') as string}>
                <input type="number" min={0} step={1} className="tblr-input w-full" value={absence} onChange={e => setAbsence(e.target.value)} />
              </Field>
              <Field label={t('stagiaires_f_gratification') as string}>
                <input type="text" inputMode="decimal" className="tblr-input w-full" value={gratification} onChange={e => setGratification(e.target.value)} />
              </Field>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-sm text-[var(--tblr-text)]">
                <input type="checkbox" checked={interrompu} onChange={e => setInterrompu(e.target.checked)} />
                {t('stagiaires_f_interrupted')}
              </label>
              {interrompu && (
                <label className="inline-flex items-center gap-2 text-sm text-[var(--tblr-text)]">
                  {t('stagiaires_f_interruption_date')}
                  <input type="date" className="tblr-input" value={dateInterruption} min={debut || undefined} max={fin || undefined} onChange={e => setDateInterruption(e.target.value)} />
                </label>
              )}
            </div>

            {apercu && (
              <section aria-label={t('stagiaires_calc_title') as string} className="rounded-[var(--tblr-radius)] border border-[var(--tblr-border)] bg-[var(--tblr-surface-2)] p-4">
                <h3 className={`${MONO_LABEL} mb-3`}>{t('stagiaires_calc_title')}</h3>
                <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  <div className="flex justify-between gap-3"><dt className="text-[var(--tblr-muted)]">{t('stagiaires_calc_days')}</dt><dd className="font-medium tabular-nums">{apercu.joursPresence}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-[var(--tblr-muted)]">{t('stagiaires_calc_hours')}</dt><dd className="font-medium tabular-nums">{apercu.heures}</dd></div>
                  {apercu.gratificationDue ? (
                    <>
                      <div className="flex justify-between gap-3"><dt className="text-[var(--tblr-muted)]">{t('stagiaires_calc_minimum_total')}</dt><dd className="font-bold tabular-nums">{euros.format(apercu.minimumTotal)}</dd></div>
                      <div className="flex justify-between gap-3"><dt className="text-[var(--tblr-muted)]">{t('stagiaires_calc_minimum_month')}</dt><dd className="font-medium tabular-nums">{euros.format(apercu.minimumMensuelPlein)}</dd></div>
                      {apercu.prevuTotal !== null && (
                        <div className="flex justify-between gap-3"><dt className="text-[var(--tblr-muted)]">{t('stagiaires_calc_planned')}</dt><dd className="font-medium tabular-nums">{euros.format(apercu.prevuTotal)}</dd></div>
                      )}
                    </>
                  ) : (
                    <p className="text-[var(--tblr-muted)] sm:col-span-2">{t('stagiaires_calc_not_due')}</p>
                  )}
                </dl>
                {apercu.gratificationDue && apercu.lignes.length > 0 && (
                  <details className="mt-3">
                    <summary className="cursor-pointer text-[0.8125rem] text-[var(--tblr-muted)]">{t('stagiaires_calc_by_month')}</summary>
                    <ul className="mt-2 space-y-1 text-[0.8125rem]">
                      {apercu.lignes.map(l => (
                        <li key={l.mois} className="flex justify-between gap-3">
                          <span className="text-[var(--tblr-muted)]">{l.mois} : {t('stagiaires_calc_month_row', { days: l.joursPresence, hours: l.heures, rate: l.tauxHoraire.toFixed(2).replace('.', ',') })}</span>
                          <span className="font-medium tabular-nums">{euros.format(l.minimum)}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {apercu.alertes.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {apercu.alertes.map(a => (
                      <li key={a.code} className="flex items-start gap-2 text-[0.8125rem]" style={{ color: ALERT_TONE[a.niveau] }}>
                        {a.niveau === 'info' ? <IconInfoCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> : <IconAlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />}
                        <span>{t(`stagiaires_alert_${a.code}`)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            <Field label={t('stagiaires_f_notes') as string}>
              <textarea className="tblr-input w-full" rows={3} value={notes} onChange={e => setNotes(e.target.value)} maxLength={5000} />
            </Field>

            <section>
              <h3 className={`${MONO_LABEL} mb-2`}>{t('stagiaires_docs_title')}</h3>
              {initial
                ? <ResourceAttachments resourceType="stagiaires" resourceId={initial.id} category="Stage" />
                : <p className="text-sm text-[var(--tblr-muted)]">{t('stagiaires_docs_after_save')}</p>}
            </section>

            {error && <p role="alert" className="text-sm font-medium text-[var(--tblr-danger)]">{error}</p>}
          </div>

          <div className="flex items-center justify-between gap-3 border-t border-[var(--tblr-border)] px-5 py-3">
            <div className="flex gap-2">
              {isEdit && (
                <button type="button" onClick={handleAttestation} disabled={busy !== null} className="btn-secondary inline-flex items-center gap-2 rounded-[var(--tblr-radius)] px-3 py-1.5 text-sm">
                  <IconFileText size={16} aria-hidden="true" />
                  {t('stagiaires_attestation')}
                </button>
              )}
              {isEdit && (
                <button type="button" onClick={handleDelete} disabled={busy !== null} className="btn-secondary rounded-[var(--tblr-radius)] px-3 py-1.5 text-sm text-[var(--tblr-danger)]">
                  {busy === 'delete' ? <IconLoader2 size={16} className="animate-spin" /> : t('btn_delete')}
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={onClose} disabled={busy !== null} className="btn-secondary rounded-[var(--tblr-radius)] px-3 py-1.5 text-sm">{t('btn_cancel')}</button>
              <button type="submit" disabled={busy !== null} className="btn-primary inline-flex items-center gap-2 rounded-[var(--tblr-radius)] px-3 py-1.5 text-sm">
                {busy === 'save' && <IconLoader2 size={16} className="animate-spin" />}
                {t('btn_save')}
              </button>
            </div>
          </div>
        </form>
      </motion.div>

      {createWith !== null && (
        <ContactModal
          isOpen
          onClose={() => setCreateWith(null)}
          onSuccess={(contact) => {
            setCreated(prev => [contact, ...prev]);
            setContactId(contact.id);
            onContactCreated(contact);
            setCreateWith(null);
          }}
          initialData={createInitial}
        />
      )}
      {confirmDialog}
    </motion.div>
  );
}
