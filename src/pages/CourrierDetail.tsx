import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle, IconArrowLeft, IconChecklist, IconExternalLink, IconLoader2, IconTrash } from '@tabler/icons-react';
import { useUser } from '../UserContext';
import { useToastWithUndo } from '../hooks/useToastWithUndo';
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard';
import { apiFetch } from '../lib/api';
import { jourIso, lienSuiviLaPoste, referenceCourrier } from '../lib/courriers';
import { COURRIER_MODES, COURRIER_STATUTS } from '../schemas/courrier.schema';
import { ContactAutocomplete } from '../components/ContactAutocomplete';
import { ContactModal } from '../components/ContactModal';
import { ResourceAttachments } from '../components/ResourceAttachments';
import { ErrorState, ListSkeleton } from '../components/DataState';
import { Toast } from '../components/ui/Toast';
import { useConfirmDialog } from '../components/ui/ConfirmDialog';
import { EtatCourrierBadge } from '../components/courrier/EtatCourrierBadge';
import { CarteCourrier, ChampChoix, ChampTexte } from '../components/courrier/ChampsCourrier';
import { SuiviRecommande } from '../components/courrier/SuiviRecommande';
import { champsModifies, versCorps, versFormulaire, type ChampCourrier } from '../components/courrier/courrierForm';
import type { Contact, Courrier, Project } from '../types';

const FORM_ID = 'courrier-form';
const NATURES = ['lettre', 'depot', 'ar', 'decharge', 'autre'] as const;

/** Une fiche par adresse : la clé remonte l'écran à zéro en passant d'un courrier (ou d'une création) à un autre. */
export default function CourrierDetail() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const sens: Courrier['sens'] = params.get('sens') === 'entrant' ? 'entrant' : 'sortant';
  return <FicheCourrier key={`${id}-${id === 'nouveau' ? sens : ''}`} id={id} sensNouveau={sens} projetNouveau={params.get('project')} />;
}

function FicheCourrier({ id, sensNouveau, projetNouveau }: { id: string; sensNouveau: Courrier['sens']; projetNouveau: string | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { currentUser, allUsers, setHeaderTitle } = useUser();
  const { toast, showToast } = useToastWithUndo();
  const { confirm, dialog } = useConfirmDialog();
  const nouveau = id === 'nouveau';
  const today = jourIso();

  const [courrier, setCourrier] = useState<Courrier | null>(null);
  const [base, setBase] = useState(() => versFormulaire({ date_courrier: today, statut: 'a_traiter', mode_envoi: 'simple', project_id: projetNouveau, responsable_id: currentUser?.id }));
  const [form, setForm] = useState(base);
  const [chargement, setChargement] = useState<'en_cours' | 'pret' | 'echec' | 'introuvable'>(nouveau ? 'pret' : 'en_cours');
  const [busy, setBusy] = useState<'save' | 'task' | 'delete' | null>(null);
  const [erreur, setErreur] = useState<{ message: string; perime?: boolean } | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [creerContact, setCreerContact] = useState<string | null>(null);
  const [nature, setNature] = useState<(typeof NATURES)[number]>('lettre');

  const appliquer = useCallback((c: Courrier) => {
    const f = versFormulaire(c);
    setCourrier(c);
    setBase(f);
    setForm(f);
    setErreur(null);
  }, []);

  const charger = useCallback(async () => {
    if (nouveau) return;
    setChargement('en_cours');
    try {
      appliquer(await apiFetch<Courrier>(`/api/courriers/${encodeURIComponent(id)}`));
      setChargement('pret');
    } catch (err: any) {
      setChargement(err?.status === 404 ? 'introuvable' : 'echec');
    }
  }, [id, nouveau, appliquer]);

  useEffect(() => { charger(); }, [charger]);
  useEffect(() => { setHeaderTitle(t('courrier') as string); }, [setHeaderTitle, t]);
  useEffect(() => {
    let actif = true;
    const lire = <T,>(url: string, poser: (rows: T[]) => void) => apiFetch<T[]>(url)
      .then(rows => { if (actif) poser(Array.isArray(rows) ? rows : []); })
      .catch(err => console.error(`${url} indisponible :`, err));
    lire<Project>('/api/projects', setProjects);
    lire<Contact>('/api/contacts', setContacts);
    return () => { actif = false; };
  }, []);

  const modifies = useMemo(() => champsModifies(form, base), [form, base]);
  const dirty = Object.keys(modifies).length > 0;
  useUnsavedChangesGuard(dirty && busy === null, t('courrier_unsaved_message') as string);

  const sens = courrier?.sens ?? sensNouveau;
  const poser = (champ: ChampCourrier) => (v: string) => setForm(f => ({ ...f, [champ]: v }));
  const champ = (c: ChampCourrier) => ({ value: form[c], onChange: poser(c) });
  const recommandeSortant = sens === 'sortant' && form.mode_envoi === 'recommande_ar';
  const lienSuivi = lienSuiviLaPoste(form.numero_suivi);

  function choisirContact(contactId: string, connu?: Contact) {
    const contact = connu ?? contacts.find(c => c.id === contactId);
    setForm(f => ({
      ...f,
      contact_id: contactId,
      ...(contact ? { correspondant_nom: [contact.first_name, contact.last_name].filter(Boolean).join(' '), correspondant_societe: contact.company_name || '' } : {}),
    }));
  }

  /** L'avis revient : date du jour, pli distribué, et la prochaine pièce ajoutée est classée en avis de réception. */
  function saisirAr() {
    setForm(f => ({ ...f, date_ar: today, issue: f.issue || 'distribue' }));
    setNature('ar');
  }

  async function enregistrer(e: FormEvent) {
    e.preventDefault();
    if (busy || !form.objet.trim() || !form.date_courrier) return;
    if (!navigator.onLine) { setErreur({ message: t('courrier_offline') as string }); return; }
    setErreur(null);
    setBusy('save');
    try {
      if (!courrier) {
        const cree = await apiFetch<Courrier>('/api/courriers', { method: 'POST', body: JSON.stringify({ ...versCorps(form), sens }) });
        navigate(`/courrier/${cree.id}`, { replace: true });
        return;
      }
      appliquer(await apiFetch<Courrier>(`/api/courriers/${courrier.id}`, { method: 'PUT', body: JSON.stringify({ ...modifies, base_updated_at: courrier.updated_at }) }));
      showToast(t('courrier_saved') as string);
    } catch (err: any) {
      setErreur({ message: err?.message || (t('courrier_save_error') as string), perime: err?.code === 'DOC_STALE' });
    } finally {
      setBusy(null);
    }
  }

  async function creerTache() {
    if (!courrier) return;
    if (dirty) { showToast(t('courrier_save_before_task') as string, 'error'); return; }
    setBusy('task');
    try {
      const r = await apiFetch<{ courrier: Courrier }>(`/api/courriers/${courrier.id}/task`, { method: 'POST', body: '{}' });
      appliquer(r.courrier);
      showToast(t('courrier_task_created') as string);
    } catch (err: any) {
      showToast(err?.message || (t('courrier_task_error') as string), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function supprimer() {
    if (!courrier) return;
    const ok = await confirm({ title: t('courrier_delete_title') as string, message: t('courrier_delete_message', { ref: referenceCourrier(courrier) }) as string, confirmLabel: t('delete') as string, cancelLabel: t('btn_cancel') as string, tone: 'danger' });
    if (!ok) return;
    setBusy('delete');
    try {
      await apiFetch(`/api/courriers/${courrier.id}`, { method: 'DELETE' });
      navigate('/courrier', { replace: true });
    } catch (err: any) {
      setErreur({ message: err?.message || (t('courrier_delete_error') as string) });
      setBusy(null);
    }
  }

  if (chargement === 'en_cours') return <div className="p-4"><ListSkeleton rows={5} /></div>;
  if (chargement !== 'pret') {
    return (
      <div className="p-4 space-y-3">
        <Link to="/courrier" className="btn btn-secondary"><IconArrowLeft size={16} /> {t('courrier_back')}</Link>
        <ErrorState message={t(chargement === 'introuvable' ? 'courrier_not_found' : 'courrier_load_error') as string} onRetry={chargement === 'echec' ? charger : undefined} />
      </div>
    );
  }

  const grille = 'grid grid-cols-1 sm:grid-cols-2 gap-4';
  const options = (prefixe: string, valeurs: readonly string[]) => valeurs.map(v => ({ value: v, label: t(`${prefixe}_${v}`) as string }));
  // Une affaire ou une personne qui n'est plus dans la liste reste visible au lieu de paraître vide.
  const avecActuel = (liste: { value: string; label: string }[], valeur: string) => (!valeur || liste.some(o => o.value === valeur) ? liste : [...liste, { value: valeur, label: '…' }]);

  return (
    <>
    <div className="flex flex-col min-h-full" style={{ background: 'var(--tblr-bg)' }}>
      <header className="p-4 flex flex-wrap items-center gap-3" style={{ background: 'var(--tblr-surface)', borderBottom: '1px solid var(--tblr-border)' }}>
        <div className="min-w-0">
          <Link to="/courrier" className="inline-flex items-center gap-1 text-xs hover:underline" style={{ color: 'var(--tblr-primary)' }}><IconArrowLeft size={14} /> {t('courrier_back')}</Link>
          <h1 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>
            {t(`courrier_new_${sens}`)}{courrier && <span className="font-mono"> {referenceCourrier(courrier)}</span>}
          </h1>
        </div>
        {courrier && <EtatCourrierBadge courrier={courrier} today={today} avecDate={false} />}
        <div className="flex flex-wrap gap-2 ml-auto">
          {courrier && (
            <button type="button" className="btn btn-ghost" onClick={supprimer} disabled={busy !== null}><IconTrash size={16} /> {t('delete')}</button>
          )}
          {courrier && (courrier.task_id
            ? <Link to={courrier.project_id ? `/projects/${courrier.project_id}?tab=TACHES` : '/kanban'} className="btn btn-secondary"><IconExternalLink size={16} /> {t('courrier_open_task')}</Link>
            : <button type="button" className="btn btn-secondary" onClick={creerTache} disabled={busy !== null}>{busy === 'task' ? <IconLoader2 size={16} className="animate-spin" /> : <IconChecklist size={16} />} {t('courrier_create_task')}</button>)}
          <button type="submit" form={FORM_ID} className="btn btn-primary disabled:opacity-60" disabled={busy !== null || !form.objet.trim() || !form.date_courrier || (!!courrier && !dirty)}>
            {busy === 'save' && <IconLoader2 size={16} className="animate-spin" />} {t('save')}
          </button>
        </div>
      </header>

      <div className="p-4 space-y-4">
        {erreur && (
          <div role="alert" className="rounded border px-3 py-2 text-sm flex flex-wrap items-center gap-2" style={{ background: 'var(--tblr-surface)', borderColor: 'var(--tblr-danger)', color: 'var(--tblr-danger-ink)' }}>
            <IconAlertTriangle size={16} className="shrink-0" /> {erreur.message}
            {erreur.perime && <button type="button" className="btn btn-secondary" onClick={charger}>{t('courrier_stale_reload')}</button>}
          </div>
        )}
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-4 items-start">
          <div className="space-y-4 min-w-0">
            <form id={FORM_ID} onSubmit={enregistrer} className="space-y-4">
            <CarteCourrier titre={t('courrier_section_courrier') as string}>
              <ChampTexte label={t('courrier_field_objet') as string} {...champ('objet')} required autoFocus={nouveau} />
              <div>
                <span className="block text-xs font-medium mb-1" style={{ color: 'var(--tblr-muted)' }}>{t(sens === 'sortant' ? 'courrier_field_destinataire' : 'courrier_field_expediteur')}</span>
                <ContactAutocomplete contacts={contacts} value={form.contact_id} onChange={v => choisirContact(v)} onAddNew={q => setCreerContact(q)} addNewLabel={t('courrier_contact_new') as string} placeholder={t('courrier_contact_placeholder') as string} />
              </div>
              <div className={grille}>
                <ChampTexte label={t('courrier_field_societe') as string} {...champ('correspondant_societe')} />
                <ChampTexte label={t('courrier_field_nom') as string} {...champ('correspondant_nom')} />
                <ChampTexte type="date" required label={t(`courrier_field_date_${sens}`) as string} {...champ('date_courrier')} />
                <ChampChoix label={t('courrier_field_affaire') as string} {...champ('project_id')} options={avecActuel([{ value: '', label: t('courrier_no_project') as string }, ...projects.map(p => ({ value: p.id, label: p.name }))], form.project_id)} />
                <ChampChoix label={t('courrier_field_responsable') as string} {...champ('responsable_id')} options={avecActuel([{ value: '', label: t('courrier_nobody') as string }, ...allUsers.map(m => ({ value: m.id, label: m.name || m.email }))], form.responsable_id)} />
                <ChampChoix label={t('courrier_field_statut') as string} {...champ('statut')} options={options('courrier_statut', COURRIER_STATUTS)} />
                <ChampTexte type="date" label={t('courrier_field_reponse') as string} {...champ('reponse_avant')} />
              </div>
              <ChampTexte label={t('courrier_field_notes') as string} {...champ('notes')} lignes={3} />
            </CarteCourrier>

            <CarteCourrier titre={t(sens === 'sortant' ? 'courrier_section_envoi' : 'courrier_section_reception') as string}>
              <div className={grille}>
                <ChampChoix label={t('courrier_field_mode') as string} {...champ('mode_envoi')} options={options('courrier_mode', COURRIER_MODES)} />
                {(form.mode_envoi !== 'simple' && form.mode_envoi !== 'main_propre' || form.numero_suivi) && <ChampTexte label={t('courrier_field_numero_suivi') as string} {...champ('numero_suivi')} />}
                {sens === 'sortant' && form.mode_envoi !== 'main_propre' && <>
                  <ChampTexte type="date" label={t('courrier_field_depot') as string} {...champ('date_depot')} />
                  <ChampTexte inputMode="decimal" label={t('courrier_field_affranchissement') as string} value={form.affranchissement} onChange={v => { if (/^\d*[.,]?\d{0,2}$/.test(v)) poser('affranchissement')(v); }} />
                </>}
              </div>
              {lienSuivi && (
                <a href={lienSuivi} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium hover:underline" style={{ color: 'var(--tblr-primary)' }}>
                  {t('courrier_track')} <IconExternalLink size={14} />
                </a>
              )}
            </CarteCourrier>
            </form>
            {/* Hors du formulaire : les pièces jointes ont le leur (ajout d'un lien). */}
            <CarteCourrier titre={t('courrier_section_pieces') as string}>
              {courrier ? <>
                <ChampChoix label={t('courrier_piece_nature') as string} value={nature} onChange={v => setNature(v as typeof nature)} options={options('courrier_piece', NATURES)} />
                <ResourceAttachments resourceType="courriers" resourceId={courrier.id} category={t(`courrier_piece_${nature}`, { lng: 'fr' }) as string} />
              </> : <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('courrier_pieces_after_save')}</p>}
            </CarteCourrier>
          </div>

          <div className="space-y-4 min-w-0">
            {recommandeSortant && <SuiviRecommande form={form} poser={poser} today={today} onSaisirAr={saisirAr} />}
            {sens === 'sortant' && form.mode_envoi === 'main_propre' && (
              <CarteCourrier titre={t('courrier_section_decharge') as string}>
                <ChampTexte type="date" label={t('courrier_field_decharge') as string} {...champ('date_ar')} />
              </CarteCourrier>
            )}
          </div>
        </div>
      </div>
    </div>
    {/* Hors du formulaire : la fenêtre de contact contient le sien. */}
    <ContactModal isOpen={creerContact !== null} onClose={() => setCreerContact(null)} initialData={creerContact ? { last_name: creerContact } : undefined}
      onSuccess={c => { setContacts(prev => [c, ...prev]); setCreerContact(null); choisirContact(c.id, c); }} />
    {dialog}
    <Toast toast={toast} />
    </>
  );
}
