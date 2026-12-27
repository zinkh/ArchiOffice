// Écran « Pièces des entreprises » : registre des entreprises, sous-traitants et
// cotraitants suivis, pièces reçues à vérifier, échéances et relances.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronDown, IconFileCertificate, IconLink, IconMail, IconPlus, IconSettings } from '@tabler/icons-react';
import { apiFetch } from '../lib/api';
import { openSignedUrl } from '../lib/signedStorageUrl';
import { postForm } from '../components/ResourceAttachments';
import { ContactAutocomplete } from '../components/ContactAutocomplete';
import { ContactModal } from '../components/ContactModal';
import { ModalShell } from '../components/ui/ModalShell';
import { useConfirmDialog } from '../components/ui/ConfirmDialog';
import { Toast } from '../components/ui/Toast';
import { useToastWithUndo } from '../hooks/useToastWithUndo';
import { ErrorState, ListSkeleton } from '../components/DataState';
import {
  ROLES_TIERS, formaterJour, type EtatPiece, type ReglagesTiers, type RoleTiers, type StatutPiece, type StatutTiers,
} from '../lib/piecesTiers';
import type { Contact, Project } from '../types';

interface Piece {
  id: string; doc_type: string; name: string; statut: 'a_verifier' | 'valide' | 'refuse'; commentaire: string | null;
  date_emission: string | null; date_expiration: string | null; file_url: string;
}
interface Societe {
  id: string; nom: string; email: string | null; role: RoleTiers; responsible_id: string | null;
  exigees: string[]; statut: StatutTiers; pieces: EtatPiece[]; documents: Piece[];
  sent_at: string | null; reminder_count: number; prochaine_relance: string | null;
}
interface Etat {
  disponible: boolean; reglages: ReglagesTiers; membres: { id: string; name: string }[];
  types: { key: string; label: string }[]; societes: Societe[];
}

const STATUTS: StatutTiers[] = ['non_conforme', 'a_verifier', 'a_renouveler', 'conforme'];
const COULEUR: Record<StatutTiers | StatutPiece, string> = {
  non_conforme: 'var(--tblr-danger)', a_renouveler: 'var(--tblr-warning)', a_verifier: 'var(--tblr-primary)', conforme: 'var(--tblr-success)',
  manquante: 'var(--tblr-danger)', expiree: 'var(--tblr-danger)', refusee: 'var(--tblr-danger)', expire_bientot: 'var(--tblr-warning)',
  valide: 'var(--tblr-success)',
};
const muted = { color: 'var(--tblr-muted)' };

export default function PiecesTiers() {
  const { t } = useTranslation();
  const { toast, showToast } = useToastWithUndo();
  const { confirm, dialog } = useConfirmDialog();
  const [etat, setEtat] = useState<Etat | null>(null);
  const [echec, setEchec] = useState(false);
  const [filtre, setFiltre] = useState<StatutTiers | null>(null);
  const [recherche, setRecherche] = useState('');
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [fenetre, setFenetre] = useState<'ajout' | 'affaire' | 'reglages' | null>(null);

  const charger = useCallback(async () => {
    try {
      setEtat(await apiFetch<Etat>('/api/pieces-tiers'));
      setEchec(false);
    } catch (e) {
      console.error('Pièces des entreprises illisibles :', e);
      setEchec(true);
    }
  }, []);
  useEffect(() => { void charger(); }, [charger]);

  /** Exécute une action puis relit ; le message du serveur est repris en cas de refus. */
  const agir = useCallback(async (action: () => Promise<unknown>, succes?: string): Promise<boolean> => {
    try {
      await action();
      if (succes) showToast(succes, 'success');
      await charger();
      return true;
    } catch (e: any) {
      showToast(e?.message || (t('pieces_error') as string), 'error');
      return false;
    }
  }, [charger, showToast, t]);

  const visibles = useMemo(() => (etat?.societes ?? []).filter(s =>
    (!filtre || s.statut === filtre) && s.nom.toLowerCase().includes(recherche.trim().toLowerCase())), [etat, filtre, recherche]);

  return (
    <div className="flex flex-col h-full">
      <div className="p-4 space-y-3" style={{ background: 'var(--tblr-surface)', borderBottom: '1px solid var(--tblr-border)' }}>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <IconFileCertificate size={22} style={{ color: 'var(--tblr-primary)' }} aria-hidden />
            <h1 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>{t('pieces_title')}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn btn-secondary" onClick={() => setFenetre('reglages')} disabled={!etat?.disponible}><IconSettings size={16} /> {t('pieces_settings')}</button>
            <button type="button" className="btn btn-secondary" onClick={() => setFenetre('affaire')} disabled={!etat?.disponible}>{t('pieces_from_project')}</button>
            <button type="button" className="btn btn-primary" onClick={() => setFenetre('ajout')} disabled={!etat?.disponible}><IconPlus size={16} /> {t('pieces_add')}</button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className="tblr-input w-full sm:!w-72" value={recherche} onChange={e => setRecherche(e.target.value)}
            placeholder={t('pieces_search') as string} aria-label={t('pieces_search') as string} />
          {STATUTS.map(s => (
            <button key={s} type="button" aria-pressed={filtre === s} className={`btn ${filtre === s ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setFiltre(filtre === s ? null : s)}>
              {t(`pieces_status_${s}`)} ({etat?.societes.filter(x => x.statut === s).length ?? 0})
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4 space-y-3" style={{ background: 'var(--tblr-bg)' }}>
        {echec ? <ErrorState message={t('pieces_load_error') as string} onRetry={charger} />
          : !etat ? <ListSkeleton rows={6} />
          : !etat.disponible ? <p className="card p-4 text-sm">{t('pieces_unavailable')}</p>
          : visibles.length === 0 ? <p className="card p-4 text-sm" style={muted}>{etat.societes.length ? t('pieces_no_match') : t('pieces_empty')}</p>
          : visibles.map(s => (
            <article key={s.id} className="card">
              <button type="button" className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left" aria-expanded={ouverte === s.id} onClick={() => setOuverte(ouverte === s.id ? null : s.id)}>
                <span className="flex-1 basis-56 min-w-0">
                  <span className="block font-bold truncate" style={{ color: 'var(--tblr-text)' }}>{s.nom}</span>
                  <span className="block text-xs" style={muted}>{t(`pieces_role_${s.role}`)} · {s.email || t('pieces_no_email')}</span>
                </span>
                <span className="text-xs" style={muted}>
                  {s.sent_at ? t('pieces_reminders_sent', { count: s.reminder_count }) : t('pieces_never_requested')}
                  {s.prochaine_relance ? ` · ${t('pieces_next_reminder', { date: formaterJour(s.prochaine_relance.slice(0, 10)) })}` : ''}
                </span>
                <span className="text-xs font-bold" style={{ color: COULEUR[s.statut] }}>{t(`pieces_status_${s.statut}`)}</span>
                <IconChevronDown size={16} className={ouverte === s.id ? 'rotate-180' : ''} aria-hidden />
              </button>
              {ouverte === s.id && <Detail societe={s} etat={etat} agir={agir} confirmer={confirm} />}
            </article>
          ))}
      </div>

      {fenetre === 'ajout' && <Ajout onClose={() => setFenetre(null)} agir={agir} />}
      {fenetre === 'affaire' && <DepuisAffaire onClose={() => setFenetre(null)} onFait={charger} />}
      {fenetre === 'reglages' && etat && <Reglages initial={etat.reglages} onClose={() => setFenetre(null)} agir={agir} />}
      {dialog}
      <Toast toast={toast} />
    </div>
  );
}

type Agir = (action: () => Promise<unknown>, succes?: string) => Promise<boolean>;
type Confirmer = ReturnType<typeof useConfirmDialog>['confirm'];
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

function Detail({ societe: s, etat, agir, confirmer }: { societe: Societe; etat: Etat; agir: Agir; confirmer: Confirmer }) {
  const { t } = useTranslation();
  const base = `/api/pieces-tiers/societes/${s.id}`;
  const [email, setEmail] = useState(s.email ?? '');

  async function demander(mode: 'sollicitation' | 'relance' | 'lien') {
    // Un envoi remplace le lien précédent : on le dit avant.
    if (s.sent_at && !(await confirmer({ title: t('pieces_new_link_title'), message: t('pieces_new_link_message'), confirmLabel: t('pieces_continue'), cancelLabel: t('pieces_cancel') }))) return;
    await agir(async () => {
      const r = await apiFetch<{ url: string }>(`${base}/demande`, json('POST', { mode }));
      if (mode === 'lien') await navigator.clipboard.writeText(r.url);
    }, t(mode === 'lien' ? 'pieces_link_copied' : 'pieces_mail_sent') as string);
  }

  async function arreter() {
    if (!(await confirmer({ title: t('pieces_stop_title', { name: s.nom }), message: t('pieces_stop_message'), confirmLabel: t('pieces_stop'), cancelLabel: t('pieces_cancel'), tone: 'danger' }))) return;
    await agir(() => apiFetch(base, { method: 'DELETE' }));
  }

  const changer = (patch: Record<string, unknown>) => agir(() => apiFetch(base, json('PUT', patch)));
  const basculer = (type: string, coche: boolean) => changer({ required_types: coche ? [...s.exigees, type] : s.exigees.filter(x => x !== type) });

  return (
    <div className="p-3 space-y-3" style={{ borderTop: '1px solid var(--tblr-border)' }}>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={() => demander(s.sent_at ? 'relance' : 'sollicitation')}>
          <IconMail size={16} /> {t(s.sent_at ? 'pieces_remind' : 'pieces_request')}
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => demander('lien')}><IconLink size={16} /> {t('pieces_copy_link')}</button>
        <button type="button" className="btn btn-ghost" style={{ color: 'var(--tblr-danger)' }} onClick={arreter}>{t('pieces_stop')}</button>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs space-y-1">
          <span className="block">{t('pieces_email')}</span>
          <input type="email" className="tblr-input w-full" value={email} onChange={e => setEmail(e.target.value)}
            onBlur={() => { if (email !== (s.email ?? '')) void changer({ email }); }} />
        </label>
        <label className="text-xs space-y-1">
          <span className="block">{t('pieces_role')}</span>
          <select className="tblr-input w-full" value={s.role} onChange={e => changer({ role: e.target.value, required_types: null })}>
            {ROLES_TIERS.map(r => <option key={r} value={r}>{t(`pieces_role_${r}`)}</option>)}
          </select>
        </label>
        <label className="text-xs space-y-1">
          <span className="block">{t('pieces_responsible')}</span>
          <select className="tblr-input w-full" value={s.responsible_id ?? ''} onChange={e => changer({ responsible_id: e.target.value })}>
            <option value="">{t('pieces_admins')}</option>
            {etat.membres.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      </div>

      <ul className="space-y-2">
        {s.pieces.map(p => (
          <li key={p.type} className="pt-2 space-y-2" style={{ borderTop: '1px solid var(--tblr-border)' }}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex-1 basis-56 min-w-0 text-sm font-semibold">{p.label}</span>
              {p.expire_le && <span className="text-xs" style={muted}>{t('pieces_due', { date: formaterJour(p.expire_le) })}</span>}
              <span className="text-xs font-bold" style={{ color: COULEUR[p.statut] }}>{t(`pieces_doc_status_${p.statut}`)}</span>
              <label className="btn btn-ghost cursor-pointer">
                {t('pieces_upload')}
                <input type="file" className="sr-only" onChange={e => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  const form = new FormData();
                  form.append('doc_type', p.type);
                  form.append('file', file);
                  void agir(() => postForm(`${base}/documents`, form), t('pieces_uploaded') as string);
                }} />
              </label>
            </div>
            {s.documents.filter(d => d.doc_type === p.type).map(d => <LignePiece key={d.id} piece={d} agir={agir} confirmer={confirmer} />)}
          </li>
        ))}
      </ul>

      <details>
        <summary className="text-xs cursor-pointer">{t('pieces_required_list')}</summary>
        <div className="grid gap-1 sm:grid-cols-2 pt-2">
          {etat.types.map(type => (
            <label key={type.key} className="flex items-start gap-2 text-xs">
              <input type="checkbox" checked={s.exigees.includes(type.key)} onChange={e => basculer(type.key, e.target.checked)} /> {type.label}
            </label>
          ))}
        </div>
      </details>
    </div>
  );
}

function LignePiece({ piece: d, agir, confirmer }: { piece: Piece; agir: Agir; confirmer: Confirmer }) {
  const { t } = useTranslation();
  const [emission, setEmission] = useState(d.date_emission ?? '');
  const [expiration, setExpiration] = useState(d.date_expiration ?? '');
  const [motif, setMotif] = useState(d.commentaire ?? '');
  const url = `/api/pieces-tiers/documents/${d.id}`;
  const juger = (statut: Piece['statut']) =>
    agir(() => apiFetch(url, json('PUT', { statut, date_emission: emission, date_expiration: expiration, commentaire: motif })), t('pieces_saved') as string);

  async function supprimer() {
    if (!(await confirmer({ title: t('pieces_delete_title'), message: d.name, confirmLabel: t('delete'), cancelLabel: t('pieces_cancel'), tone: 'danger' }))) return;
    await agir(() => apiFetch(url, { method: 'DELETE' }));
  }

  return (
    <div className="flex flex-wrap items-end gap-2 pl-3 text-xs">
      <button type="button" className="btn btn-ghost break-all" onClick={() => { openSignedUrl(d.file_url).catch(e => console.error(e)); }}>{d.name}</button>
      <span style={muted}>{t(`pieces_file_status_${d.statut}`)}</span>
      <label className="space-y-1">
        <span className="block">{t('pieces_issued')}</span>
        <input type="date" className="tblr-input" value={emission} onChange={e => setEmission(e.target.value)} />
      </label>
      <label className="space-y-1">
        <span className="block">{t('pieces_expires')}</span>
        <input type="date" className="tblr-input" value={expiration} onChange={e => setExpiration(e.target.value)} />
      </label>
      <label className="space-y-1 flex-1 basis-40">
        <span className="block">{t('pieces_reason')}</span>
        <input type="text" className="tblr-input w-full" value={motif} onChange={e => setMotif(e.target.value)} />
      </label>
      <button type="button" className="btn btn-primary" onClick={() => juger('valide')}>{t('pieces_validate')}</button>
      <button type="button" className="btn btn-secondary" onClick={() => juger('refuse')}>{t('pieces_refuse')}</button>
      <button type="button" className="btn btn-ghost" style={{ color: 'var(--tblr-danger)' }} onClick={supprimer}>{t('delete')}</button>
    </div>
  );
}

function Ajout({ onClose, agir }: { onClose: () => void; agir: Agir }) {
  const { t } = useTranslation();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactId, setContactId] = useState('');
  const [role, setRole] = useState<RoleTiers>('entreprise');
  const [nouveau, setNouveau] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Contact[]>('/api/contacts').then(c => setContacts(Array.isArray(c) ? c : [])).catch(e => console.error('Contacts indisponibles :', e));
  }, []);

  return (
    <ModalShell title={t('pieces_add')} onClose={onClose} size="md"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('pieces_cancel')}</button>
          <button type="button" className="btn btn-primary" disabled={!contactId}
            onClick={async () => { if (await agir(() => apiFetch('/api/pieces-tiers', json('POST', { contact_id: contactId, role })))) onClose(); }}>
            {t('pieces_add')}
          </button>
        </div>
      )}>
      <div className="space-y-3">
        <div className="text-xs space-y-1">
          <span className="block">{t('pieces_contact')}</span>
          <ContactAutocomplete contacts={contacts} value={contactId} onChange={setContactId} onAddNew={q => setNouveau(q)} addNewLabel={t('pieces_new_contact') as string} />
        </div>
        <label className="text-xs space-y-1 block">
          <span className="block">{t('pieces_role')}</span>
          <select className="tblr-input w-full" value={role} onChange={e => setRole(e.target.value as RoleTiers)}>
            {ROLES_TIERS.map(r => <option key={r} value={r}>{t(`pieces_role_${r}`)}</option>)}
          </select>
        </label>
      </div>
      <ContactModal isOpen={nouveau !== null} onClose={() => setNouveau(null)} initialCategory="entreprise"
        initialData={nouveau ? { company_name: nouveau } : undefined}
        onSuccess={c => { setContacts(prev => [...prev, c]); setContactId(c.id); setNouveau(null); }} />
    </ModalShell>
  );
}

interface BilanImport { ajoutees: number; deja_suivies: number; non_rapproches: string[]; sans_email: string[] }

function DepuisAffaire({ onClose, onFait }: { onClose: () => void; onFait: () => Promise<void> }) {
  const { t } = useTranslation();
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState('');
  const [bilan, setBilan] = useState<BilanImport | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<Project[]>('/api/projects').then(p => setProjects(Array.isArray(p) ? p : [])).catch(e => console.error('Affaires indisponibles :', e));
  }, []);

  async function importer() {
    setErreur(null);
    try {
      setBilan(await apiFetch<BilanImport>('/api/pieces-tiers/import-affaire', json('POST', { project_id: projectId })));
      await onFait();
    } catch (e: any) {
      setErreur(e?.message || (t('pieces_error') as string));
    }
  }

  return (
    <ModalShell title={t('pieces_from_project')} onClose={onClose} size="md"
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('close')}</button>
          <button type="button" className="btn btn-primary" disabled={!projectId} onClick={importer}>{t('pieces_import')}</button>
        </div>
      )}>
      <div className="space-y-3 text-sm">
        <p style={muted}>{t('pieces_from_project_help')}</p>
        <select className="tblr-input w-full" value={projectId} onChange={e => setProjectId(e.target.value)} aria-label={t('pieces_project') as string}>
          <option value="">{t('pieces_project')}</option>
          {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {erreur && <p role="alert" style={{ color: 'var(--tblr-danger)' }}>{erreur}</p>}
        {bilan && (
          <div role="status" className="space-y-1">
            <p>{t('pieces_import_result', { added: bilan.ajoutees, known: bilan.deja_suivies })}</p>
            {bilan.non_rapproches.length > 0 && <p>{t('pieces_import_unmatched', { names: bilan.non_rapproches.join(', ') })}</p>}
            {bilan.sans_email.length > 0 && <p>{t('pieces_import_no_email', { names: bilan.sans_email.join(', ') })}</p>}
          </div>
        )}
      </div>
    </ModalShell>
  );
}

function Reglages({ initial, onClose, agir }: { initial: ReglagesTiers; onClose: () => void; agir: Agir }) {
  const { t } = useTranslation();
  const [r, setR] = useState(initial);
  const nombre = (cle: 'reminder_interval_days' | 'reminder_max' | 'preavis_jours', min: number, max: number) => (
    <label className="text-xs space-y-1 block">
      <span className="block">{t(`pieces_setting_${cle}`)}</span>
      <input type="number" min={min} max={max} className="tblr-input w-full" value={r[cle]} onChange={e => setR({ ...r, [cle]: Number(e.target.value) })} />
    </label>
  );
  return (
    <ModalShell title={t('pieces_settings')} onClose={onClose} size="md" dirty={JSON.stringify(r) !== JSON.stringify(initial)}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('pieces_cancel')}</button>
          <button type="button" className="btn btn-primary"
            onClick={async () => { if (await agir(() => apiFetch('/api/pieces-tiers/settings', json('PUT', r)), t('pieces_saved') as string)) onClose(); }}>
            {t('save')}
          </button>
        </div>
      )}>
      <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={r.reminder_enabled} onChange={e => setR({ ...r, reminder_enabled: e.target.checked })} /> {t('pieces_setting_enabled')}
        </label>
        {nombre('reminder_interval_days', 2, 60)}
        {nombre('reminder_max', 0, 10)}
        {nombre('preavis_jours', 7, 90)}
        <label className="text-xs space-y-1 block">
          <span className="block">{t('pieces_setting_instructions')}</span>
          <textarea className="tblr-input w-full" rows={4} value={r.instructions ?? ''} onChange={e => setR({ ...r, instructions: e.target.value })} />
        </label>
        <p className="text-xs" style={muted}>{t('pieces_vigilance_note')}</p>
      </div>
    </ModalShell>
  );
}
