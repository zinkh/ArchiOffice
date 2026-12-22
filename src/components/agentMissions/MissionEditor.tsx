// Correction d'une proposition d'agent avant validation : tâche, attribution, dossier et mail.
// Le destinataire se choisit dans les contacts (règle de l'application), le champ reste modifiable.
import { useEffect, useRef, useState } from 'react';
import { IconLoader2, IconPaperclip } from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import { uploadMissionAttachment } from '../../lib/missionAttachmentUpload';
import { ContactRecipientPicker } from '../ContactRecipientPicker';
import {
  DOSSIER_KIND, type MissionAction, type MissionDossier, type MissionPlan, type MissionTask,
} from './missionLabels';

interface Member { id: string; name: string }
interface DossierOption extends MissionDossier { kind: string }
interface DossierDocument { id: string; name: string; version?: number | null }
interface FoundDocument extends DossierDocument { origin?: string | null }

type Props = {
  missionId: string;
  task: MissionTask | null;
  plan: MissionPlan | null;
  onSaved: () => void;
  onClose: () => void;
};

const label = 'block text-[0.75rem]';
const muted = { color: 'var(--tblr-muted)' };

export function MissionEditor({ missionId, task, plan, onSaved, onClose }: Props) {
  const [title, setTitle] = useState(task?.title || '');
  const [description, setDescription] = useState(task?.description || '');
  const [priority, setPriority] = useState(task?.priority || 'normal');
  const [due, setDue] = useState(task?.due_date || '');
  const [assignee, setAssignee] = useState(task?.assignee_id || '');
  const [dossier, setDossier] = useState<MissionDossier | null>(plan?.dossier || null);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<DossierOption[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const initialAction: MissionAction = plan?.action || { kind: 'task', to: null, subject: null, body: null, documents: [] };
  const [kind, setKind] = useState<MissionAction['kind']>(initialAction.kind);
  const [to, setTo] = useState(initialAction.to || '');
  const [subject, setSubject] = useState(initialAction.subject || '');
  const [body, setBody] = useState(initialAction.body || '');
  const [attached, setAttached] = useState<Array<{ id: string; name: string }>>(initialAction.documents || []);
  const [documents, setDocuments] = useState<DossierDocument[]>([]);
  const [docQuery, setDocQuery] = useState('');
  const [docFound, setDocFound] = useState<FoundDocument[]>([]);
  const [uploading, setUploading] = useState(false);
  const [signature, setSignature] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    apiFetch<{ members: Member[]; signature?: string }>('/api/agent-missions/options')
      .then(r => { setMembers(r.members); setSignature(r.signature || ''); })
      .catch(() => setMembers([]));
  }, []);

  // Recherche d'un autre dossier : à partir de deux caractères, sans requête à chaque frappe.
  useEffect(() => {
    if (query.trim().length < 2) { setFound([]); return; }
    const timer = setTimeout(() => {
      apiFetch<{ dossiers: DossierOption[] }>('/api/agent-missions/options?q=' + encodeURIComponent(query.trim()))
        .then(r => setFound(r.dossiers)).catch(() => setFound([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  // Pièces que l'on peut joindre : les documents du dossier retenu.
  useEffect(() => {
    if (!dossier) { setDocuments([]); return; }
    apiFetch<{ documents: DossierDocument[] }>(
      '/api/agent-missions/dossier-documents?type=' + dossier.type + '&id=' + encodeURIComponent(dossier.id),
    ).then(r => setDocuments(r.documents)).catch(() => setDocuments([]));
  }, [dossier]);

  // Recherche d'un document du cabinet (bibliothèque, autre affaire) par son nom.
  useEffect(() => {
    if (docQuery.trim().length < 2) { setDocFound([]); return; }
    const timer = setTimeout(() => {
      apiFetch<{ documents: FoundDocument[] }>('/api/agent-missions/document-search?q=' + encodeURIComponent(docQuery.trim()))
        .then(r => setDocFound(r.documents)).catch(() => setDocFound([]));
    }, 250);
    return () => clearTimeout(timer);
  }, [docQuery]);

  const addDocument = (doc: { id: string; name: string }) =>
    setAttached(list => list.some(d => d.id === doc.id) ? list : [...list, { id: doc.id, name: doc.name }]);

  // Fichier du poste : déposé dans le dossier de la mission, puis joint.
  async function uploadFiles(files: FileList | null) {
    if (!files?.length || !dossier) return;
    setUploading(true); setError('');
    try {
      for (const file of Array.from(files)) {
        const doc = await uploadMissionAttachment({ type: dossier.type, id: dossier.id }, file);
        addDocument(doc);
        setDocuments(list => [{ id: doc.id, name: doc.name }, ...list]);
      }
    } catch (e: any) { setError(e.message || 'Dépôt du fichier impossible.'); }
    finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  const toggleDocument = (doc: { id: string; name: string }) =>
    setAttached(list => list.some(d => d.id === doc.id) ? list.filter(d => d.id !== doc.id) : [...list, { id: doc.id, name: doc.name }]);
  // Les pièces déjà retenues restent visibles même si elles ne sont plus dans la liste du dossier.
  const choices: Array<{ id: string; name: string }> = [
    ...documents.map(d => ({ id: d.id, name: d.name + (d.version ? ' (v' + d.version + ')' : '') })),
    ...attached.filter(a => !documents.some(d => d.id === a.id)),
  ];

  async function save() {
    setBusy(true); setError('');
    try {
      await apiFetch('/api/agent-missions/' + encodeURIComponent(missionId), {
        method: 'PATCH',
        body: JSON.stringify({
          task: { title, description, priority, due_date: due || '', assignee_id: assignee || '' },
          dossier: dossier ? { type: dossier.type, id: dossier.id } : null,
          action: kind === 'task'
            ? { kind: 'task' }
            : { kind: 'reply_email', to, subject, body, document_ids: attached.map(d => d.id) },
        }),
      });
      onSaved();
    } catch (e: any) { setError(e.message || 'Correction impossible.'); }
    finally { setBusy(false); }
  }

  return (
    <section className="space-y-3 rounded-lg p-3" aria-label="Corriger la proposition"
      style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
      <h3 className="subheader">Corriger la proposition</h3>

      <label className={label} style={muted}>
        Tâche
        <input value={title} onChange={e => setTitle(e.target.value)} maxLength={180} className="tblr-input mt-1" />
      </label>
      <label className={label} style={muted}>
        Description
        <textarea rows={3} value={description} onChange={e => setDescription(e.target.value)} maxLength={2500} className="tblr-input mt-1" />
      </label>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={label} style={muted}>
          Attribuée à
          <select value={assignee} onChange={e => setAssignee(e.target.value)} className="tblr-input mt-1">
            <option value="">Personne</option>
            {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className={label} style={muted}>
          Priorité
          <select value={priority} onChange={e => setPriority(e.target.value)} className="tblr-input mt-1">
            <option value="low">Basse</option>
            <option value="normal">Normale</option>
            <option value="high">Haute</option>
            <option value="urgent">Urgente</option>
          </select>
        </label>
        <label className={label} style={muted}>
          Échéance
          <input type="date" value={due || ''} onChange={e => setDue(e.target.value)} className="tblr-input mt-1" />
        </label>
      </div>

      <div className="space-y-1">
        <span className={label} style={muted}>Dossier</span>
        {dossier ? (
          <div className="flex items-center gap-2 text-[0.8125rem]" style={{ color: 'var(--tblr-text)' }}>
            <span className="truncate">{DOSSIER_KIND[dossier.type]} : {dossier.label}</span>
            <button type="button" className="btn btn-ghost" onClick={() => setDossier(null)}>Retirer</button>
          </div>
        ) : (
          <p className="text-[0.8125rem]" style={muted}>Aucun dossier rattaché.</p>
        )}
        <input value={query} onChange={e => setQuery(e.target.value)} className="tblr-input"
          placeholder="Rechercher une affaire, une proposition ou un appel d'offres…" aria-label="Rechercher un dossier" />
        {found.length > 0 && (
          <ul className="max-h-48 overflow-y-auto rounded" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
            {found.map(d => (
              <li key={d.type + d.id}>
                <button type="button" className="block w-full px-3 py-1.5 text-left text-[0.8125rem] hover:bg-[var(--tblr-surface-2)]"
                  onClick={() => { setDossier({ type: d.type, id: d.id, label: d.label }); setQuery(''); setFound([]); }}>
                  <span style={muted}>{d.kind}</span> {d.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <fieldset className="space-y-2">
        <legend className={label} style={muted}>Action à exécuter après validation</legend>
        <div className="flex flex-wrap gap-4 text-[0.8125rem]" style={{ color: 'var(--tblr-text)' }}>
          <label className="inline-flex items-center gap-1.5">
            <input type="radio" name="mission-action" checked={kind === 'task'} onChange={() => setKind('task')} /> Créer la tâche seulement
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input type="radio" name="mission-action" checked={kind === 'reply_email'} onChange={() => setKind('reply_email')} /> Répondre par mail
          </label>
        </div>
        {kind === 'reply_email' && (
          <div className="space-y-2">
            <div>
              <span className={label} style={muted}>Destinataire</span>
              <ContactRecipientPicker className="mt-1 mb-1" onPick={c => { if (c.email) setTo(c.email); }} />
              <input type="email" value={to} onChange={e => setTo(e.target.value)} className="tblr-input" aria-label="Adresse du destinataire" />
            </div>
            <label className={label} style={muted}>
              Objet
              <input value={subject} onChange={e => setSubject(e.target.value)} maxLength={250} className="tblr-input mt-1" />
            </label>
            <label className={label} style={muted}>
              Texte du mail
              <textarea rows={6} value={body} onChange={e => setBody(e.target.value)} maxLength={6000} className="tblr-input mt-1" />
            </label>
            {signature && (
              <div>
                <span className={label} style={muted}>Signature ajoutée à l'envoi</span>
                <p className="mt-1 whitespace-pre-wrap text-[0.75rem]" style={muted}>{signature}</p>
              </div>
            )}
            <div className="space-y-1">
              <span className={label} style={muted}>Pièces jointes {attached.length > 0 && '(' + attached.length + ')'}</span>
              {choices.length === 0 ? (
                <p className="text-[0.75rem]" style={muted}>{dossier ? 'Aucun document dans ce dossier.' : 'Rattachez un dossier pour joindre ses documents.'}</p>
              ) : (
                <ul className="mt-1 max-h-40 space-y-1 overflow-y-auto">
                  {choices.map(doc => (
                    <li key={doc.id}>
                      <label className="inline-flex items-center gap-1.5 text-[0.8125rem]" style={{ color: 'var(--tblr-text)' }}>
                        <input type="checkbox" checked={attached.some(a => a.id === doc.id)} onChange={() => toggleDocument(doc)} />
                        {doc.name}
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <input value={docQuery} onChange={e => setDocQuery(e.target.value)} className="tblr-input flex-1"
                  placeholder="Ajouter un document du cabinet (bibliothèque, autre affaire)…" aria-label="Rechercher un document du cabinet" />
                <input ref={fileInput} type="file" multiple className="hidden" onChange={e => void uploadFiles(e.target.files)} />
                <button type="button" className="btn btn-sm inline-flex items-center gap-1.5" disabled={!dossier || uploading}
                  title={dossier ? 'Déposer un fichier dans le dossier et le joindre' : 'Rattachez un dossier pour y déposer un fichier'}
                  onClick={() => fileInput.current?.click()}>
                  {uploading ? <IconLoader2 size={14} className="animate-spin" /> : <IconPaperclip size={14} />}
                  Joindre un fichier
                </button>
              </div>
              {docFound.length > 0 && (
                <ul className="max-h-48 overflow-y-auto rounded" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)' }}>
                  {docFound.map(d => (
                    <li key={d.id}>
                      <button type="button" className="block w-full px-3 py-1.5 text-left text-[0.8125rem] hover:bg-[var(--tblr-surface-2)]"
                        onClick={() => { addDocument({ id: d.id, name: d.name + (d.version ? ' (v' + d.version + ')' : '') }); setDocQuery(''); setDocFound([]); }}>
                        {d.name}{d.version ? ' (v' + d.version + ')' : ''}
                        {d.origin && <span style={muted}> · {d.origin}</span>}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </fieldset>

      {error && <p role="alert" className="text-[0.8125rem]" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Fermer</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || !title.trim()}>
          Enregistrer la correction
        </button>
      </div>
    </section>
  );
}
