import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconFile,
  IconFolderDown,
  IconBulb,
  IconLink,
  IconLoader2,
  IconRobot,
  IconShare3,
} from '@tabler/icons-react';
import { useAgentChat } from '@zinkh/archioffice-agents/client';
import { apiFetch } from '../lib/api';
import { getAccessToken } from '../lib/authToken';
import { useUser } from '../UserContext';
import {
  agentDraft, inspirationDeposits, isHandledShare, markShareHandled, materializeFiles, readShare, shareText, sharedLinks,
  type PendingShare,
} from '../lib/pendingShare';
import { parseTags } from '../lib/inspirationTags';
import type { Project } from '../types';

const PHASES = ['Général', 'ESQ', 'APS', 'APD', 'PC', 'PRO', 'DCE', 'ACT', 'VISA', 'DET', 'AOR'] as const;
const CATEGORIES = ['General', 'Plans', 'Administratif', 'Courriers', 'Photos', 'Comptabilité', 'Autre'];

type Outcome = 'documents' | 'inspirations';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

/** Envoi multipart : apiFetch force un Content-Type JSON, qui casserait la frontière du formulaire. */
async function postForm(url: string, fields: Record<string, string>, file: File | null, failure: string): Promise<any> {
  const token = await getAccessToken();
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (file) form.append('file', file);
  const response = await fetch(url, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: form,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw new Error(payload?.error || `${failure} (${response.status}).`);
  return payload;
}

export default function ShareTarget() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { currentUser } = useUser();
  const { openChat } = useAgentChat();

  const shareId = searchParams.get('shareId') || '';
  const shareError = searchParams.get('shareError') === '1';

  const [pendingShare, setPendingShare] = useState<PendingShare | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsFailed, setProjectsFailed] = useState(false);
  const [projectId, setProjectId] = useState('');
  const [category, setCategory] = useState('General');
  const [phase, setPhase] = useState<(typeof PHASES)[number]>('Général');
  const [docType, setDocType] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'agent' | Outcome | null>(null);
  const [done, setDone] = useState<Outcome | null>(null);
  const [tags, setTags] = useState('');
  const [error, setError] = useState<string | null>(
    shareError ? 'Android n’a pas pu transmettre ce partage à ArchiOffice.' : null,
  );

  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (!shareId) {
        if (!shareError) setError('Aucun partage Android en attente.');
        setLoading(false);
        return;
      }

      try {
        const share = await readShare(shareId);
        if (cancelled) return;
        // Adresse rouverte après coup (bouton Retour, application relancée) : le partage a déjà été traité,
        // on ouvre l'écran où il a été rangé au lieu d'annoncer une erreur.
        if (share && isHandledShare(share)) {
          navigate(share.destination, { replace: true });
          return;
        }
        if (share) setPendingShare(share);
        else setError('Ce partage est introuvable sur cet appareil. Partagez à nouveau le contenu depuis l’autre application.');
      } catch (e: any) {
        if (!cancelled) setError(e?.message || 'Impossible de préparer le partage.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    // La liste des affaires est un confort : son échec ne doit pas masquer le partage.
    apiFetch<Project[]>('/api/projects')
      .then(list => { if (!cancelled) setProjects((list || []).slice().sort((a, b) => a.name.localeCompare(b.name, 'fr'))); })
      .catch(() => { if (!cancelled) setProjectsFailed(true); });

    return () => { cancelled = true; };
  }, [shareId, shareError, navigate]);

  const files = useMemo(() => pendingShare ? materializeFiles(pendingShare) : [], [pendingShare]);
  const contextText = pendingShare ? shareText(pendingShare) : '';

  const canInspire = !!pendingShare && (files.some(file => file.type.startsWith('image/')) || sharedLinks(pendingShare).length > 0);

  // Le contenu est déjà enregistré côté serveur : une trace non écrite n'est pas un échec pour la personne.
  const close = (share: PendingShare, destination: string) =>
    markShareHandled(share.id, destination).catch(e => console.warn('[partage] trace non enregistrée :', e));

  async function run(kind: 'agent' | Outcome, action: (share: PendingShare) => Promise<void>, failure: string) {
    if (!pendingShare || files.length === 0 || busy) return;
    setBusy(kind);
    setError(null);
    try {
      await action(pendingShare);
    } catch (e: any) {
      setError(e?.message || failure);
    } finally {
      setBusy(null);
    }
  }

  const sendToAgent = () => run('agent', async share => {
    const attachedDocuments: { id: string; name: string }[] = [];
    for (const file of files) {
      // A shared item is deliberately persisted in an inbox-like state
      // before the agent sees it. The agent/user can then decide the real
      // project, phase and category instead of silently filing it wrong.
      const document = await postForm('/api/documents', {
        name: file.name, category: 'À classer', phase: 'Général', description: contextText, indice: 'A',
        emetteur: currentUser?.name || '', ...(projectId ? { project_id: projectId } : {}),
      }, file, `Échec de la préparation de « ${file.name} »`);
      if (!document?.id) throw new Error(`Le document « ${file.name} » a été importé sans identifiant exploitable.`);
      attachedDocuments.push({ id: document.id, name: file.name });
    }

    // Keep the chat visible over a useful workspace rather than leaving the
    // now-consumed share-target form underneath it. `replace` : le bouton Retour ne ramène pas au partage traité.
    const destination = projectId ? `/projects/${projectId}` : '/documents';
    await close(share, destination);
    openChat(undefined, agentDraft(share), attachedDocuments, projectId || undefined, { newDiscussion: true });
    navigate(destination, { replace: true });
  }, 'Impossible de transmettre ce partage à l’agent.');

  const addToInspirations = () => run('inspirations', async share => {
    for (const { fields, file } of inspirationDeposits(share, files, { projectId, tags: parseTags(tags) })) {
      await postForm('/api/inspiration-items', fields, file, 'Échec de l’ajout aux inspirations');
    }
    await close(share, '/inspirations');
    setDone('inspirations');
  }, 'Impossible d’ajouter ce partage aux inspirations.');

  const upload = () => run('documents', async share => {
    for (const file of files) {
      await postForm('/api/documents', {
        project_id: projectId, name: file.name, category, phase, description: contextText, indice: 'A',
        emetteur: currentUser?.name || '', doc_type: docType,
      }, file, `Échec de l’import de « ${file.name} »`);
    }
    await close(share, projectId ? `/projects/${projectId}` : '/documents');
    setDone('documents');
  }, 'Échec de l’import.');

  if (loading) {
    return (
      <div className="min-h-[50dvh] flex items-center justify-center">
        <IconLoader2 size={28} className="animate-spin" style={{ color: 'var(--tblr-primary)' }} />
      </div>
    );
  }

  if (done) {
    return (
      <div className="max-w-xl mx-auto py-8">
        <div
          className="rounded-lg border p-6 text-center"
          style={{ background: 'var(--tblr-surface)', borderColor: 'var(--tblr-border)' }}
        >
          <IconCircleCheck size={44} className="mx-auto mb-3" style={{ color: 'var(--tblr-success)' }} />
          <h2 className="text-xl font-bold mb-1">{done === 'inspirations' ? 'Ajouté aux inspirations' : 'Partage importé'}</h2>
          <p className="text-sm mb-5" style={{ color: 'var(--tblr-muted)' }}>
            {done === 'inspirations'
              ? 'La référence se retrouve dans la page Inspirations, avec son lien.'
              : files.length > 1 ? `${files.length} fichiers ont été ajoutés à ArchiOffice.` : 'Le document a été ajouté à ArchiOffice.'}
          </p>
          <div className="flex flex-col sm:flex-row justify-center gap-2">
            {projectId && (
              <button type="button" onClick={() => navigate(`/projects/${projectId}`, { replace: true })} className="btn btn-secondary">
                Ouvrir l’affaire
              </button>
            )}
            <button type="button" onClick={() => navigate(done === 'inspirations' ? '/inspirations' : '/documents', { replace: true })} className="btn btn-primary">
              {done === 'inspirations' ? 'Voir les inspirations' : 'Voir les documents'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-2xl mx-auto py-4 sm:py-8">
      <div className="flex items-center gap-3 mb-5">
        <div
          className="w-11 h-11 rounded-lg flex items-center justify-center shrink-0"
          style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}
        >
          <IconShare3 size={23} />
        </div>
        <div>
          <h1 className="text-xl font-bold">Ajouter à ArchiOffice</h1>
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>
            Choisissez où va le contenu reçu depuis le menu Partager d’Android.
          </p>
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-start gap-2 rounded-lg border p-3 text-sm" style={{ borderColor: 'var(--tblr-danger)', color: 'var(--tblr-danger)' }}>
          <IconAlertTriangle size={18} className="shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {!pendingShare && (
        <button type="button" onClick={() => navigate('/', { replace: true })} className="btn btn-secondary">Retour à l’accueil</button>
      )}

      {pendingShare && (
        <div
          className="rounded-lg border overflow-hidden"
          style={{ background: 'var(--tblr-surface)', borderColor: 'var(--tblr-border)' }}
        >
          <div className="p-4 sm:p-5 border-b" style={{ borderColor: 'var(--tblr-border)' }}>
            <p className="text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--tblr-muted)' }}>
              Contenu reçu
            </p>

            {files.length > 0 && (
              <div className="space-y-2">
                {files.map((file, index) => (
                  <div
                    key={`${file.name}-${index}`}
                    className="flex items-center gap-3 rounded-lg border px-3 py-2.5"
                    style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface-2)' }}
                  >
                    <IconFile size={18} className="shrink-0" style={{ color: 'var(--tblr-primary)' }} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium truncate">{file.name}</p>
                      <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
                        {file.type || 'Fichier'} · {formatSize(file.size)}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {contextText && pendingShare.files.length > 0 && (
              <div className="mt-3 flex items-start gap-2 text-sm" style={{ color: 'var(--tblr-muted)' }}>
                <IconLink size={16} className="shrink-0 mt-0.5" />
                <p className="whitespace-pre-wrap break-words line-clamp-4">{contextText}</p>
              </div>
            )}
          </div>

          <div className="p-4 sm:p-5 space-y-4">
            <label className="block">
              <span className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--tblr-muted)' }}>Affaire (facultatif)</span>
              <select value={projectId} onChange={e => setProjectId(e.target.value)} className="tblr-input w-full">
                <option value="">Sans affaire</option>
                {projects.map(project => (
                  <option key={project.id} value={project.id}>{project.name}</option>
                ))}
              </select>
              {projectsFailed && <span className="block mt-1 text-xs" style={{ color: 'var(--tblr-muted)' }}>La liste des affaires n’a pas pu être lue : le partage peut se ranger sans affaire.</span>}
            </label>

            <button type="button" onClick={sendToAgent} disabled={!!busy || files.length === 0} className="btn btn-primary w-full justify-center">
              {busy === 'agent' ? <IconLoader2 size={17} className="animate-spin" /> : <IconRobot size={17} />}
              {busy === 'agent' ? 'Préparation de la discussion…' : 'Nouvelle discussion avec l’agent'}
            </button>

            {canInspire && (
              <div className="rounded-lg border p-3 space-y-3" style={{ borderColor: 'var(--tblr-border)' }}>
                <label className="block">
                  <span className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--tblr-muted)' }}>Tags de l’inspiration (facultatif)</span>
                  <input value={tags} onChange={e => setTags(e.target.value)} maxLength={900} placeholder="Bois, façade, pavillon" className="tblr-input w-full" />
                </label>
                <button type="button" onClick={addToInspirations} disabled={!!busy} className="btn btn-secondary w-full justify-center">
                  {busy === 'inspirations' ? <IconLoader2 size={17} className="animate-spin" /> : <IconBulb size={17} />}
                  {busy === 'inspirations' ? 'Ajout en cours…' : 'Ajouter aux inspirations'}
                </button>
              </div>
            )}

            <details className="rounded-lg border p-3" style={{ borderColor: 'var(--tblr-border)' }}>
              <summary className="cursor-pointer text-sm font-semibold">Classer dans les documents</summary>
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--tblr-muted)' }}>Catégorie</span>
                    <select value={category} onChange={e => setCategory(e.target.value)} className="tblr-input w-full">
                      {CATEGORIES.map(value => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <label className="block">
                    <span className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--tblr-muted)' }}>Phase</span>
                    <select value={phase} onChange={e => setPhase(e.target.value as (typeof PHASES)[number])} className="tblr-input w-full">
                      {PHASES.map(value => <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                </div>
                <label className="block">
                  <span className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--tblr-muted)' }}>Type de document</span>
                  <input value={docType} onChange={e => setDocType(e.target.value)} placeholder="Plan, CR réunion, devis, photo…" className="tblr-input w-full" />
                </label>
                <button type="button" onClick={upload} disabled={!!busy || files.length === 0} className="btn btn-secondary w-full justify-center">
                  {busy === 'documents' ? <IconLoader2 size={17} className="animate-spin" /> : <IconFolderDown size={17} />}
                  {busy === 'documents' ? 'Import en cours…' : 'Classer le document'}
                </button>
              </div>
            </details>

            <button type="button" onClick={() => navigate('/', { replace: true })} disabled={!!busy} className="btn btn-ghost w-full justify-center">Annuler</button>
          </div>
        </div>
      )}
    </div>
  );
}
