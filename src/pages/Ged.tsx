import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  IconStar, IconStarFilled, IconSearch, IconUpload, IconFolder, IconFolderOpen, IconClock, IconInbox,
  IconLayoutList, IconLayoutGrid, IconTable, IconExternalLink, IconChevronRight, IconChevronDown, IconX, IconFile,
  IconFolderPlus, IconPlus, IconPencil, IconTrash, IconUser, IconFileSearch, IconSend, IconArrowsMaximize, IconMail, IconFolderSymlink,
} from '@tabler/icons-react';
import { apiFetch } from '../lib/api';
import { useDragToZone } from '../hooks/useDragToZone';
import { getAccessToken } from '../lib/authToken';
import { openSignedUrl, resolveSignedUrl } from '../lib/signedStorageUrl';
import {
  canReadMetadata, emetteurCandidates, readDocumentMetadata, MAX_METADATA_BYTES, type DocumentMetadata,
} from '../lib/documentMetadata';
import { useUser } from '../UserContext';
import { desktopBridge } from '../lib/desktopBridge';
import { canUseLocalFiles, openLocalFile, revealLocalFile } from '../lib/localFiles';
import { WindowsDrivePreview } from '../components/WindowsDrivePreview';
import { DriveDocumentActions } from '../components/DriveDocumentActions';
import { useDriveDocumentStatuses } from '../hooks/useDriveDocumentStatuses';
import { DiffusionDialog } from '../components/documents/DiffusionDialog';
import { MoveDocumentsDialog } from '../components/documents/MoveDocumentsDialog';
import { AnimatePresence } from 'motion/react';
import { SendDocumentsMail } from '../components/documents/SendDocumentsMail';
import ApercuDocumentDialog, { ApercuDocumentCorps, octetsDepuisUrl } from '../components/ApercuDocumentDialog';
import { typeApercu } from '../lib/apercuDocument';
import { ContactRecipientPicker } from '../components/ContactRecipientPicker';
import type { Document, DocumentVersion, Project } from '../types';
import {
  GED_ALL, NO_FILTERS, NO_PROJECT, countBy, emetteurKey, emetteurLabels, extensionOf, filterDocs, highlightParts, phaseOf, projectOfZone, recentIds, sortDocs,
  statutOf, type GedFilters, type GedNav, type GedSort, type GedSortKey,
} from '../lib/gedView';
import { DOCUMENT_PHASES, buildFolderTree, folderChoices, folderPath, type DocFolder, type FolderNode } from '../lib/gedFolders';

const PHASES: string[] = [...DOCUMENT_PHASES];
const DOC_TYPES = ['Plan', 'Note technique', 'CCTP', 'DPGF', 'BPU', 'DQE', 'Rapport', 'Contrat', 'OS', 'CR réunion', 'Devis', 'Autre'];
const STATUTS: Record<string, { label: string; color: string }> = {
  en_cours: { label: 'En cours', color: 'var(--tblr-primary)' },
  approuve: { label: 'Approuvé', color: 'var(--tblr-success, #2f9e44)' },
  perime: { label: 'Périmé', color: 'var(--tblr-danger, #d63939)' },
};
const EXT_CHIPS: [string, string][] = [['pdf', 'PDF'], ['docx', 'Word'], ['xlsx', 'Excel'], ['dwg', 'DWG'], ['jpg', 'Image']];
const EXT_COLOR: Record<string, string> = { pdf: '#d1453b', docx: '#2b5db8', doc: '#2b5db8', xlsx: '#1f8a4c', xls: '#1f8a4c', dwg: '#c98a12', dxf: '#c98a12' };
/** Temps d'arrêt sur une affaire repliée avant de l'ouvrir pendant un glisser : assez pour la traverser sans l'ouvrir. */
const HOVER_OPEN_MS = 500;
const FAV_KEY = 'ged:favs';
type View = 'list' | 'details' | 'grid';

const readFavs = (): Set<string> => {
  try { return new Set(JSON.parse(localStorage.getItem(FAV_KEY) || '[]')); } catch { return new Set(); }
};
const fmtDate = (iso?: string) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? '-' : new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
};

function Highlight({ text, query }: { text: string; query: string }) {
  return <>{highlightParts(text, query).map((p, i) => p.hit
    ? <mark key={i} className="rounded-sm px-0.5" style={{ background: '#fff1a8', color: 'inherit' }}>{p.text}</mark>
    : <span key={i}>{p.text}</span>)}</>;
}

function FileIcon({ name, size = 26 }: { name: string; size?: number }) {
  const ext = extensionOf(name);
  return (
    <span className="grid place-items-center rounded text-white font-bold shrink-0"
      style={{ width: size, height: size, fontSize: size * 0.36, background: EXT_COLOR[ext] || 'var(--tblr-muted)' }} aria-hidden="true">
      {ext ? ext.slice(0, 3).toUpperCase() : <IconFile size={size * 0.6} />}
    </span>
  );
}

function StatutDot({ statut }: { statut: string }) {
  const s = STATUTS[statut] || STATUTS.en_cours;
  return <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full" style={{ background: s.color }} />{s.label}</span>;
}

function NavButton({ active, onClick, icon, children, count, indent = 0 }: {
  active: boolean; onClick: () => void; icon?: React.ReactNode; children: React.ReactNode; count?: number; indent?: number;
}) {
  return (
    <button type="button" onClick={onClick} aria-current={active ? 'true' : undefined}
      className="w-full flex items-center gap-2 text-left rounded-lg py-1.5 pr-2 text-sm min-h-9 transition-colors hover:bg-[var(--tblr-surface-2)]"
      style={{ paddingLeft: 8 + indent * 16, ...(active ? { background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)', fontWeight: 600 } : { color: 'var(--tblr-text)' }) }}>
      {icon}<span className="truncate">{children}</span>
      {count !== undefined && <span className="ml-auto text-xs" style={{ color: 'var(--tblr-muted)' }}>{count}</span>}
    </button>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <div className="px-2 pt-3 pb-1 uppercase tracking-wider text-[0.6875rem] font-bold" style={{ color: 'var(--tblr-muted)' }}>{children}</div>;
}

interface ContactChoice { id: string; label: string }

/** Destination d'un import : affaire (vide = à classer), phase et dossier libre (vide = racine de la phase). */
interface ImportTarget { projectId: string; phase: string; folderId: string }

const hasFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer?.types || []).includes('Files');

/** Émetteur lu dans les métadonnées d'un fichier déposé, sans jamais bloquer l'import : vide si rien n'est lisible. */
async function emetteurOfFile(file: File): Promise<string> {
  if (!canReadMetadata(file.name) || file.size > MAX_METADATA_BYTES) return '';
  return emetteurCandidates(await readDocumentMetadata(await file.arrayBuffer(), file.name))[0] || '';
}

const META_ROWS: [keyof DocumentMetadata, string][] = [
  ['author', 'Auteur'], ['organization', 'Société'], ['lastModifiedBy', 'Dernier auteur'], ['software', 'Logiciel'], ['title', 'Titre'], ['createdAt', 'Créé le'],
];

/**
 * Émetteur d'un document : saisie libre, choix parmi les contacts du cabinet, ou valeur reprise des métadonnées
 * du fichier (lues à la demande dans le navigateur). Rien n'est enregistré sans un geste de l'utilisateur.
 */
function EmetteurEditor({ doc, contacts, onSave }: {
  doc: Document; contacts: ContactChoice[];
  onSave: (emetteur: string, contact: ContactChoice | null) => Promise<boolean>;
}) {
  const [value, setValue] = useState(doc.emetteur || '');
  const [busy, setBusy] = useState(false);
  const [meta, setMeta] = useState<{ state: 'idle' | 'loading' | 'none' | 'ready'; data: DocumentMetadata | null }>({ state: 'idle', data: null });
  const listId = `ged-contacts-${doc.id}`;
  const dirty = value.trim() !== (doc.emetteur || '').trim();
  const hasFilters = !!(filters.phase || filters.type || filters.statut || filters.extensions.size);
  const muted = { color: 'var(--tblr-muted)' } as const;
  const field = { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' } as const;
  const canRead = canReadMetadata(doc.name) && !!doc.file_url;

  const save = async (next: string, contact: ContactChoice | null) => {
    setBusy(true);
    const ok = await onSave(next.trim(), contact);
    setBusy(false);
    if (ok) setValue(next.trim());
  };
  const submit = () => {
    const typed = value.trim();
    // Un nom saisi qui est exactement celui d'un contact rattache la fiche, sinon le texte reste libre.
    const match = contacts.find(c => emetteurKeyOf(c.label) === emetteurKeyOf(typed)) || null;
    void save(typed, match);
  };
  const readMeta = async () => {
    setMeta({ state: 'loading', data: null });
    try {
      const res = await fetch(await resolveSignedUrl(doc.file_url));
      if (!res.ok) throw new Error('download');
      const data = await readDocumentMetadata(await res.arrayBuffer(), doc.name);
      setMeta(data ? { state: 'ready', data } : { state: 'none', data: null });
    } catch { setMeta({ state: 'none', data: null }); }
  };
  const candidates = meta.state === 'ready' ? emetteurCandidates(meta.data) : [];

  return (
    <div className="space-y-2">
      <form className="flex gap-1.5" onSubmit={e => { e.preventDefault(); if (dirty && !busy) submit(); }}>
        <input list={listId} aria-label="Émetteur" value={value} maxLength={120} placeholder="Société ou personne"
          onChange={e => setValue(e.target.value)} className="flex-1 min-w-0 rounded-lg px-2.5 py-2 text-sm min-h-9" style={field} />
        <datalist id={listId}>{contacts.map(c => <option key={c.id} value={c.label} />)}</datalist>
        <button type="submit" disabled={!dirty || busy} className="rounded-lg px-3 text-sm font-semibold min-h-9 disabled:opacity-40" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>
          {busy ? '…' : 'Enregistrer'}
        </button>
      </form>
      <ContactRecipientPicker placeholder="Choisir ou créer dans les contacts…" onPick={c => {
        const label = String(c.company_name || `${c.first_name || ''} ${c.last_name || ''}`).trim();
        if (label) { setValue(label); void save(label, { id: String(c.id), label }); }
      }} />
      {doc.contact_id && doc.emetteur && <p className="text-xs" style={muted}><IconUser size={12} className="inline mr-1" aria-hidden="true" />Rattaché à la fiche contact.</p>}

      {canRead && (
        <div className="rounded-lg p-2.5 space-y-2" style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
          <button type="button" onClick={() => void readMeta()} disabled={meta.state === 'loading'}
            className="inline-flex items-center gap-1.5 text-xs font-semibold underline disabled:opacity-50">
            <IconFileSearch size={14} aria-hidden="true" />{meta.state === 'loading' ? 'Lecture…' : 'Lire les métadonnées du fichier'}
          </button>
          {meta.state === 'none' && <p className="text-xs" style={muted}>Aucune métadonnée lisible (fichier chiffré, vide, ou inaccessible depuis le navigateur).</p>}
          {meta.state === 'ready' && meta.data && (
            <>
              <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs">
                {META_ROWS.filter(([k]) => meta.data![k]).map(([k, label]) => (
                  <div key={k} className="contents"><dt style={muted}>{label}</dt><dd className="break-words">{k === 'createdAt' ? fmtDate(meta.data![k]) : meta.data![k]}</dd></div>
                ))}
              </dl>
              {candidates.length === 0
                ? <p className="text-xs" style={muted}>Aucun émetteur exploitable dans ces métadonnées.</p>
                : <div className="flex flex-wrap gap-1.5" role="group" aria-label="Émetteurs proposés par les métadonnées">
                  {candidates.map(c => <button key={c} type="button" disabled={busy} onClick={() => { setValue(c); void save(c, null); }}
                    className="rounded-full px-2.5 py-1 text-xs" style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)', border: '1px solid var(--tblr-primary)' }}>Utiliser « {c} »</button>)}
                </div>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

const emetteurKeyOf = (label: string): string => emetteurKey({ id: '', name: '', emetteur: label });

/**
 * GED générale (`/documents`) ou, avec `projectId`, GED d'une seule affaire (onglet Documents de la fiche) :
 * mêmes arborescence, propriétés, versions, diffusion et dépôt de fichiers depuis le bureau, limités à l'affaire.
 */
export default function Ged({ projectId }: { projectId?: string } = {}) {
  const { t } = useTranslation();
  const { currentUser, activeTenantId } = useUser();
  const [docs, setDocs] = useState<Document[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [nav, setNav] = useState<GedNav>(projectId ? { kind: 'project', project: projectId } : GED_ALL);
  const [filters, setFilters] = useState<GedFilters>(NO_FILTERS);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [compactNav, setCompactNav] = useState(false);
  const [compactFilters, setCompactFilters] = useState(false);
  const [view, setView] = useState<View>('list');
  const [sort, setSort] = useState<GedSort>({ key: 'date', dir: 'desc' });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tab, setTab] = useState<'props' | 'versions' | 'activity' | 'apercu'>('props');
  const [favs, setFavs] = useState<Set<string>>(readFavs);
  const [expanded, setExpanded] = useState<Set<string>>(new Set(projectId ? [projectId] : []));
  const [versions, setVersions] = useState<DocumentVersion[] | null>(null);
  const [diffusionDoc, setDiffusionDoc] = useState<Document | null>(null);
  // Sélection multiple (cases à cocher) et envoi par mail des documents cochés.
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [mailDocs, setMailDocs] = useState<Document[] | null>(null);
  // Déplacement des documents cochés vers une affaire et une phase. Toutes les affaires et tous les dossiers du
  // cabinet sont proposés, même depuis l'onglet Documents d'une affaire (`projects` et `folders` y sont limités).
  const [moveDocs, setMoveDocs] = useState<Document[] | null>(null);
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  const [allFolders, setAllFolders] = useState<DocFolder[]>([]);
  // Aperçu d'un document (ou d'une de ses versions antérieures : `versionLabel`) sans quitter la GED.
  const [apercu, setApercu] = useState<{ nom: string; fileUrl: string; docId: string; versionLabel?: string } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [folders, setFolders] = useState<DocFolder[]>([]);
  // Formulaire de création de dossier (barre de commandes ou « + » d'une phase) et renommage du dossier ouvert.
  const [folderForm, setFolderForm] = useState<{ project: string; phase: string; parent: string; name: string } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folderBusy, setFolderBusy] = useState(false);
  const [contacts, setContacts] = useState<ContactChoice[] | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // Dans une affaire, seules les données de cette affaire sont gardées : navigation, comptes et recherche s'y limitent.
  const inScope = <T extends { project_id?: string | null }>(rows: T[]): T[] => (projectId ? rows.filter(r => r.project_id === projectId) : rows);
  const refresh = async () => {
    const data = await apiFetch<Document[]>('/api/documents');
    setDocs(inScope(Array.isArray(data) ? data : []));
  };
  useEffect(() => {
    let current = true;
    Promise.all([
      apiFetch<Document[]>('/api/documents'),
      apiFetch<Project[]>('/api/projects').catch(() => [] as Project[]),
      apiFetch<DocFolder[]>('/api/document-folders').catch(() => [] as DocFolder[]),
    ]).then(([d, p, f]) => {
      if (!current) return;
      setAllProjects(Array.isArray(p) ? p : []); setAllFolders(Array.isArray(f) ? f : []);
      setDocs(inScope(Array.isArray(d) ? d : [])); setProjects((Array.isArray(p) ? p : []).filter(x => !projectId || x.id === projectId)); setFolders(inScope(Array.isArray(f) ? f : []));
    })
      .catch(() => { if (current) setError('Les documents sont indisponibles pour le moment.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, []);

  const projectName = useMemo(() => {
    const byId = new Map(projects.map(p => [p.id, p.name]));
    return (id?: string | null) => (id ? byId.get(id) || '' : '');
  }, [projects]);

  const recent = useMemo(() => recentIds(docs), [docs]);
  const visible = useMemo(() => sortDocs(
    filterDocs(docs, nav, filters, { favs, recent, projectName, folders }), sort, projectName),
  [docs, nav, filters, favs, recent, projectName, sort, folders]);
  const selected = docs.find(d => d.id === selectedId) || null;
  const checkedDocs = useMemo(() => docs.filter(d => checked.has(d.id)), [docs, checked]);
  const allVisibleChecked = visible.length > 0 && visible.every(d => checked.has(d.id));
  const someVisibleChecked = visible.some(d => checked.has(d.id));
  const toggleChecked = (id: string) => setChecked(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  // « Tout sélectionner » porte sur les documents affichés (filtres et dossier courants).
  const toggleAllVisible = () => setChecked(prev => {
    const next = new Set(prev);
    if (allVisibleChecked) visible.forEach(d => next.delete(d.id)); else visible.forEach(d => next.add(d.id));
    return next;
  });
  const mailProjectName = (() => {
    const ids = new Set((mailDocs || []).map(d => d.project_id || ''));
    return ids.size === 1 ? projectName([...ids][0]) || undefined : undefined;
  })();

  // Lecteur ArchiOffice Drive (client de bureau seulement) : proposé si le composant, le forfait et le service le permettent.
  // `driveReason` dit pourquoi il ne l'est pas, sinon la zone disparaîtrait sans un mot.
  const [driveEnabled, setDriveEnabled] = useState(false);
  const [driveReason, setDriveReason] = useState<'component' | 'plan' | 'unreachable' | null>(null);
  useEffect(() => {
    setDriveEnabled(false);
    setDriveReason(null);
    const bridge = desktopBridge();
    if (!bridge) return;
    if (!bridge.openDriveDocument) { setDriveReason('component'); return; }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let current = true;
    void apiFetch<{ enabled: boolean; local?: boolean }>('/api/desktop/v1/capabilities', { signal: controller.signal })
      .then(cap => {
        if (!current) return;
        const ok = cap.enabled && cap.local === true;
        setDriveEnabled(ok);
        setDriveReason(ok ? null : 'plan');
      })
      .catch(() => { if (current) setDriveReason('unreachable'); }).finally(() => clearTimeout(timeout));
    return () => { current = false; clearTimeout(timeout); controller.abort(); };
  }, [currentUser?.id, activeTenantId]);
  const driveTransfers = useDriveDocumentStatuses(visible.map(d => `doc:${d.id}`), driveEnabled ? `${currentUser?.id}:${activeTenantId}` : null);

  // Les contacts ne sont chargés qu'à la première ouverture d'un détail : ils ne servent qu'à choisir un émetteur.
  useEffect(() => {
    if (!selected || contacts !== null) return;
    let current = true;
    apiFetch<any>('/api/contacts')
      .then(r => {
        const rows: any[] = Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : [];
        const choices = rows.map(c => ({ id: String(c.id), label: String(c.company_name || `${c.first_name || ''} ${c.last_name || ''}`).trim() }))
          .filter(c => c.label).sort((a, b) => a.label.localeCompare(b.label, 'fr'));
        if (current) setContacts(choices);
      })
      .catch(() => { if (current) setContacts([]); });
    return () => { current = false; };
  }, [selected?.id, contacts]);

  useEffect(() => {
    setVersions(null);
    if (!selected || tab !== 'versions') return;
    let current = true;
    apiFetch<DocumentVersion[]>(`/api/documents/${selected.id}/versions`)
      .then(v => { if (current) setVersions(Array.isArray(v) ? v : []); })
      .catch(() => { if (current) setVersions([]); });
    return () => { current = false; };
  }, [selected?.id, tab]);

  const toggleFav = (id: string) => setFavs(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    try { localStorage.setItem(FAV_KEY, JSON.stringify([...next])); } catch { /* préférence locale seulement */ }
    return next;
  });
  const toggleExpanded = (key: string) => setExpanded(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const flash = (ok: boolean, text: string) => { setNotice({ ok, text }); setTimeout(() => setNotice(null), 5000); };

  // Classement d'un document : affaire et phase. Le fichier ne bouge pas, mise à jour optimiste.
  // `folderId` : un dossier choisi (« » pour sortir du dossier) ; sans lui le serveur retire le dossier si
  // l'affaire ou la phase change, et le garde sinon.
  const classify = async (doc: Document, projectId: string, phase: string, folderId?: string) => {
    const previous = docs;
    const moved = (doc.project_id || '') !== projectId || phaseOf(doc) !== phase;
    const nextFolder = folderId !== undefined ? (folderId || null) : (moved ? null : (doc as any).folder_id ?? null);
    setDocs(prev => prev.map(d => d.id === doc.id ? { ...d, project_id: projectId as any, phase: phase as any, folder_id: nextFolder } as Document : d));
    try {
      await apiFetch(`/api/documents/${doc.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: doc.name, category: doc.category, description: doc.description || '',
          emetteur: doc.emetteur || '', doc_type: doc.doc_type || '', phase, project_id: projectId,
          ...(folderId !== undefined ? { folder_id: folderId } : {}),
        }),
      });
      flash(true, 'Document classé.');
      void refresh();
    } catch { setDocs(previous); flash(false, 'Le classement a échoué.'); }
  };

  // Glisser un document (souris, ou appui long au doigt) sur la navigation de gauche pour le classer.
  // Clés de zone : `p:<affaire>` (garde la phase), `p:<affaire>:<phase>` (racine de la phase), `f:<dossier>`, `none` (À classer).
  const navRef = useRef<HTMLElement>(null);
  const { drag, itemProps, zoneProps } = useDragToZone<string>({
    scrollRef: navRef,
    onDrop: (id, zone) => {
      const doc = docs.find(d => d.id === id);
      if (!doc) return;
      const [kind, key, phase] = zone.split(':');
      const unchanged = (project: string, ph: string, folder: string) =>
        (doc.project_id || '') === project && phaseOf(doc) === ph && ((doc as any).folder_id || '') === folder;
      if (kind === 'none') { if (!unchanged('', phaseOf(doc), '')) void classify(doc, '', phaseOf(doc), ''); return; }
      if (kind === 'f') {
        const folder = folders.find(f => f.id === key);
        if (folder && !unchanged(folder.project_id, folder.phase, folder.id)) void classify(doc, folder.project_id, folder.phase, folder.id);
        return;
      }
      const project = key === NO_PROJECT ? '' : key;
      const target = phase || phaseOf(doc);
      if (phase ? !unchanged(project, target, '') : (doc.project_id || '') !== project) void classify(doc, project, target, phase ? '' : undefined);
    },
  });
  const [filesDragging, setFilesDragging] = useState(false);
  const dragging = !!drag || filesDragging;
  const dropStyle = (key: string): React.CSSProperties => drag?.over === key
    ? { outline: '2px dashed var(--tblr-primary)', outlineOffset: -2, background: 'var(--tblr-primary-lt)', borderRadius: 8 } : {};

  // Fichiers glissés depuis le bureau (glisser-déposer natif du navigateur, distinct du geste ci-dessus) : déposés
  // sur une affaire, une phase, un dossier ou « À classer » de la navigation, ou sur la liste (destination ouverte).
  const [fileOver, setFileOver] = useState<string | null>(null);
  const targetOfZone = (zone: string): ImportTarget | null => {
    const [kind, key, phase] = zone.split(':');
    if (kind === 'none') return { projectId: '', phase: 'Général', folderId: '' };
    if (kind === 'f') {
      const folder = folders.find(f => f.id === key);
      return folder ? { projectId: folder.project_id, phase: folder.phase, folderId: folder.id } : null;
    }
    return { projectId: key === NO_PROJECT ? '' : key, phase: phase || 'Général', folderId: '' };
  };
  const fileDrop = (zone: string) => ({
    onDragOver: (e: React.DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; if (fileOver !== zone) setFileOver(zone); },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFileOver(prev => (prev === zone ? null : prev)); },
    onDrop: (e: React.DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); e.stopPropagation(); setFileOver(null);
      const target = zone === 'list' ? undefined : targetOfZone(zone) || undefined;
      void importFiles(Array.from(e.dataTransfer.files), target);
    },
  });
  // Contour de la cible : geste interne (`drag.over`) ou fichier venu du bureau (`fileOver`).
  const dropMark = (key: string): React.CSSProperties => (fileOver === key ? { outline: '2px dashed var(--tblr-primary)', outlineOffset: -2, background: 'var(--tblr-primary-lt)', borderRadius: 8 } : dropStyle(key));
  // Pendant un glisser (document ou fichiers du bureau), les affaires restent repliées : celle sur laquelle on
  // s'attarde s'ouvre et le reste jusqu'à la fin du geste, pour que la liste ne bouge pas sous le pointeur.
  const [hoverOpened, setHoverOpened] = useState<ReadonlySet<string>>(new Set());
  const hoveredProject = projectOfZone(drag?.over ?? fileOver);
  useEffect(() => {
    if (!dragging) { setHoverOpened(new Set()); return; }
    if (!hoveredProject) return;
    const timer = setTimeout(() => setHoverOpened(prev => new Set(prev).add(hoveredProject)), HOVER_OPEN_MS);
    return () => clearTimeout(timer);
  }, [dragging, hoveredProject]);
  useEffect(() => {
    const isFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');
    const start = (e: DragEvent) => { if (isFiles(e)) setFilesDragging(true); };
    const end = () => { setFilesDragging(false); setFileOver(null); };
    // Un fichier lâché hors d'une cible ne doit pas être ouvert par le navigateur à la place de la page.
    const guard = (e: DragEvent) => { if (isFiles(e)) e.preventDefault(); };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) end(); };
    window.addEventListener('dragenter', start); window.addEventListener('dragover', guard);
    window.addEventListener('dragleave', leave); window.addEventListener('dragend', end); window.addEventListener('drop', end);
    return () => {
      window.removeEventListener('dragenter', start); window.removeEventListener('dragover', guard);
      window.removeEventListener('dragleave', leave); window.removeEventListener('dragend', end); window.removeEventListener('drop', end);
    };
  }, []);

  // Émetteur d'un document : le serveur réécrit tous les champs du corps (phase, type, nom...), on les renvoie donc
  // tels qu'ils sont. Un contact choisi rattache la fiche (contact_id), un texte libre la détache.
  const saveEmetteur = async (doc: Document, emetteur: string, contact: ContactChoice | null): Promise<boolean> => {
    const previous = docs;
    setDocs(prev => prev.map(d => d.id === doc.id ? { ...d, emetteur, contact_id: contact?.id || '', contact_name: contact?.label || '' } as Document : d));
    try {
      await apiFetch(`/api/documents/${doc.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: doc.name, category: doc.category, description: doc.description || '',
          emetteur, doc_type: doc.doc_type || '', phase: doc.phase || '',
          contact_id: contact?.id || '', contact_name: contact?.label || '',
        }),
      });
      flash(true, emetteur ? 'Émetteur enregistré.' : 'Émetteur retiré.');
      void refresh();
      return true;
    } catch { setDocs(previous); flash(false, "L'émetteur n'a pas pu être enregistré."); return false; }
  };

  // Import : le dossier ouvert dans la navigation (affaire, phase) devient la destination.
  const importFiles = async (files: FileList | File[] | null, to?: ImportTarget) => {
    const list = Array.from(files || []);
    if (!list.length) return;
    const inProject = nav.kind === 'project' || nav.kind === 'folder';
    const targetProject = to ? to.projectId : inProject && nav.project !== NO_PROJECT ? nav.project || '' : (projectId || '');
    const phase = to ? to.phase : inProject && nav.value ? nav.value : 'Général';
    const folderId = to ? to.folderId : nav.kind === 'folder' ? nav.folder || '' : '';
    setUploading(true);
    let failed = 0;
    try {
      const token = await getAccessToken();
      for (const file of list) {
        const form = new FormData();
        form.append('file', file); form.append('name', file.name); form.append('category', 'Other');
        form.append('phase', phase); form.append('description', ''); form.append('uploaded_by', currentUser?.name || 'Unknown');
        form.append('indice', 'A'); form.append('doc_type', '');
        form.append('emetteur', await emetteurOfFile(file).catch(() => ''));
        if (targetProject) form.append('project_id', targetProject);
        if (folderId) form.append('folder_id', folderId);
        try {
          const res = await fetch('/api/documents', { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
          if (!res.ok) failed++;
        } catch { failed++; }
      }
    } finally { setUploading(false); if (fileInput.current) fileInput.current.value = ''; }
    await refresh();
    const s = (n: number) => (n > 1 ? 's' : '');
    flash(failed === 0, failed === 0
      ? `${list.length} document${s(list.length)} importé${s(list.length)}.`
      : `${failed} fichier${s(failed)} sur ${list.length} n'${failed > 1 ? 'ont' : 'a'} pas pu être importé${s(failed)}.`);
  };

  // Dossiers libres sous les phases.
  const [confirmDelete, setConfirmDelete] = useState(false);
  const currentFolder = nav.kind === 'folder' ? folders.find(f => f.id === nav.folder) : undefined;
  const refreshFolders = async () => {
    const data = await apiFetch<DocFolder[]>('/api/document-folders').catch(() => null);
    if (Array.isArray(data)) { setFolders(inScope(data)); setAllFolders(data); }
  };
  const createFolder = async () => {
    if (!folderForm || folderBusy) return;
    setFolderBusy(true);
    try {
      const created = await apiFetch<DocFolder>('/api/document-folders', {
        method: 'POST',
        body: JSON.stringify({ project_id: folderForm.project, phase: folderForm.phase, parent_id: folderForm.parent || undefined, name: folderForm.name }),
      });
      await refreshFolders();
      setExpanded(prev => new Set(prev).add(folderForm.project));
      setFolderForm(null);
      go({ kind: 'folder', project: created.project_id, value: created.phase, folder: created.id });
      flash(true, 'Dossier créé.');
    } catch (e: any) { flash(false, e?.message || 'Le dossier n’a pas pu être créé.'); }
    finally { setFolderBusy(false); }
  };
  const renameFolder = async (id: string, name: string) => {
    if (folderBusy) return;
    setFolderBusy(true);
    try {
      await apiFetch(`/api/document-folders/${id}`, { method: 'PUT', body: JSON.stringify({ name }) });
      await refreshFolders();
      setRenaming(null);
      flash(true, 'Dossier renommé.');
    } catch (e: any) { flash(false, e?.message || 'Le dossier n’a pas pu être renommé.'); }
    finally { setFolderBusy(false); }
  };
  const deleteFolder = async (folder: DocFolder) => {
    if (folderBusy) return;
    setFolderBusy(true);
    try {
      await apiFetch(`/api/document-folders/${folder.id}`, { method: 'DELETE' });
      await refreshFolders();
      setConfirmDelete(false);
      go({ kind: 'project', project: folder.project_id, value: folder.phase });
      flash(true, 'Dossier supprimé.');
    } catch (e: any) { setConfirmDelete(false); flash(false, e?.message || 'Le dossier n’a pas pu être supprimé.'); }
    finally { setFolderBusy(false); }
  };
  const folderDocCount = (id: string) => {
    const ids = new Set<string>([id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const f of folders) if (f.parent_id && ids.has(f.parent_id) && !ids.has(f.id)) { ids.add(f.id); grew = true; }
    }
    return docs.filter(d => d.folder_id && ids.has(d.folder_id)).length;
  };
  const renderFolders = (nodes: FolderNode[]): React.ReactNode => nodes.map(node => (
    <div key={node.id}>
      <div {...zoneProps(`f:${node.id}`)} {...fileDrop(`f:${node.id}`)} style={dropMark(`f:${node.id}`)}>
        <NavButton indent={2 + node.depth} active={nav.kind === 'folder' && nav.folder === node.id}
          onClick={() => go({ kind: 'folder', project: node.project_id, value: node.phase, folder: node.id })}
          icon={<IconFolder size={14} aria-hidden="true" />} count={folderDocCount(node.id)}>{node.name}</NavButton>
      </div>
      {renderFolders(node.children)}
    </div>
  ));

  // Compteurs de la navigation.
  const byProject = useMemo(() => countBy(docs, d => d.project_id || NO_PROJECT), [docs]);
  const byPhase = useMemo(() => countBy(docs, phaseOf), [docs]);
  const byType = useMemo(() => countBy(docs, d => d.doc_type || ''), [docs]);
  const byStatut = useMemo(() => countBy(docs, statutOf), [docs]);
  const byEmetteur = useMemo(() => countBy(docs, emetteurKey), [docs]);
  const emetteurName = useMemo(() => emetteurLabels(docs), [docs]);
  // Une phase apparaît dès qu'elle a des documents ou des dossiers.
  const projectPhases = (projectId: string) => {
    const m = countBy(docs.filter(d => (d.project_id || NO_PROJECT) === projectId), phaseOf);
    const withFolders = new Set(folders.filter(f => f.project_id === projectId).map(f => f.phase));
    return PHASES.filter(p => m.has(p) || withFolders.has(p)).map(p => [p, m.get(p) || 0] as const);
  };
  const navProjects = useMemo(() => projects.filter(p => byProject.has(p.id) || folders.some(f => f.project_id === p.id))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true })), [projects, byProject, folders]);

  const isNav = (kind: GedNav['kind'], project?: string, value?: string) =>
    nav.kind === kind && (nav.project || '') === (project || '') && (nav.value || '') === (value || '');
  const go = (next: GedNav) => { setNav(next); setSelectedId(null); setRenaming(null); setConfirmDelete(false); };

  const sortBy = (key: GedSortKey) => setSort(s => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }));
  const headStyle = { color: 'var(--tblr-muted)', background: 'var(--tblr-surface-2)', borderBottom: '1px solid var(--tblr-border)' } as const;
  const sortHead = (k: GedSortKey, label: string) => (
    <th scope="col" aria-sort={sort.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className="px-3 py-2 text-left text-xs font-semibold whitespace-nowrap" style={headStyle}>
      <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1">
        {label}{sort.key === k && <span aria-hidden="true">{sort.dir === 'asc' ? '▲' : '▼'}</span>}
      </button>
    </th>
  );

  const title = (() => {
    switch (nav.kind) {
      case 'all': return 'Tous les documents';
      case 'recent': return 'Récents';
      case 'fav': return 'Favoris';
      case 'toclass': return 'À classer';
      case 'phase': return `Phase ${nav.value}`;
      case 'type': return nav.value ? nav.value : 'Sans type';
      case 'statut': return STATUTS[nav.value || '']?.label || 'Statut';
      case 'emetteur': return nav.value ? `Émetteur · ${emetteurName.get(nav.value) || nav.value}` : 'Sans émetteur';
      case 'folder': return `${projectName(nav.project) || 'Projet'} · ${nav.value} · ${folderPath(nav.folder, folders).join(' / ') || 'Dossier'}`;
      case 'project': return `${nav.project === NO_PROJECT ? 'Sans projet' : projectName(nav.project) || 'Projet'}${nav.value ? ` · ${nav.value}` : ''}`;
    }
  })();

  const surface = { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' } as const;
  const control = 'rounded-lg px-2.5 py-2 text-sm min-h-11 lg:min-h-9';
  const controlStyle = { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' } as const;
  const toggleExt = (ext: string) => setFilters(f => {
    const next = new Set(f.extensions);
    const group = ext === 'jpg' ? ['jpg', 'jpeg', 'png'] : [ext];
    if (group.every(e => next.has(e))) group.forEach(e => next.delete(e)); else group.forEach(e => next.add(e));
    return { ...f, extensions: next };
  });
  const muted = { color: 'var(--tblr-muted)' } as const;

  return (
    <div className="space-y-3">
      {/* Barre de commandes */}
      <div role="toolbar" aria-label="Commandes des documents" className="flex flex-wrap items-center gap-2 rounded-xl p-2" style={surface}>
        <input ref={fileInput} type="file" multiple className="hidden" aria-label="Choisir des fichiers à importer" onChange={e => void importFiles(e.target.files)} />
        <button type="button" disabled={uploading} onClick={() => fileInput.current?.click()}
          className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold min-h-11 lg:min-h-9 disabled:opacity-50" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>
          <IconUpload size={16} aria-hidden="true" />{uploading ? 'Import en cours…' : 'Importer'}
        </button>
        <label className="flex items-center gap-2 flex-1 basis-full sm:basis-auto min-w-0 rounded-lg px-3 min-h-11 lg:min-h-9" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
          <IconSearch size={16} aria-hidden="true" style={muted} />
          <input type="search" value={filters.search} onChange={e => setFilters(f => ({ ...f, search: e.target.value }))}
            placeholder="Rechercher un document, un projet, un type…" aria-label="Recherche dans les documents"
            className="flex-1 min-w-0 bg-transparent outline-none text-sm py-2" style={{ color: 'var(--tblr-text)' }} />
          {filters.search && <button type="button" aria-label="Effacer la recherche" className="min-h-11 min-w-11 inline-flex items-center justify-center rounded focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]" onClick={() => setFilters(f => ({ ...f, search: '' }))}><IconX size={16} aria-hidden="true" /></button>}
        </label>
        <button type="button" className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm min-h-9" style={controlStyle}
          onClick={() => setFolderForm({
            project: nav.project && nav.project !== NO_PROJECT ? nav.project : (projects[0]?.id || ''),
            phase: nav.value && PHASES.includes(nav.value) ? nav.value : 'PRO',
            parent: nav.kind === 'folder' ? nav.folder || '' : '', name: '',
          })}>
          <IconFolderPlus size={16} aria-hidden="true" />Nouveau dossier
        </button>
        {!projectId && <Link to="/settings" className="text-xs underline" style={muted}>Réglages du partage et du lecteur</Link>}
      </div>

      {projectId && driveEnabled && <WindowsDrivePreview key={`${currentUser?.id}:${activeTenantId}`} projectId={projectId} />}
      {projectId && !driveEnabled && driveReason && (
        <div className="rounded-lg px-3 py-2 text-xs max-w-prose" role="status" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>
          <strong style={{ color: 'var(--tblr-text)' }}>{t('windows_drive_unavailable_title')}</strong>
          {' : '}{t(`windows_drive_unavailable_${driveReason}`)}
        </div>
      )}

      {folderForm && (
        <form aria-label="Nouveau dossier" className="flex flex-wrap items-end gap-2 rounded-xl p-3" style={surface}
          onSubmit={e => { e.preventDefault(); void createFolder(); }}>
          <label className="text-xs space-y-1 block" style={muted}>Affaire
            <select className={`${control} block`} style={controlStyle} value={folderForm.project}
              onChange={e => setFolderForm({ ...folderForm, project: e.target.value, parent: '' })}>
              <option value="" disabled>Choisir…</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="text-xs space-y-1 block" style={muted}>Phase
            <select className={`${control} block`} style={controlStyle} value={folderForm.phase}
              onChange={e => setFolderForm({ ...folderForm, phase: e.target.value, parent: '' })}>
              {PHASES.map(p => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label className="text-xs space-y-1 block" style={muted}>Dans
            <select className={`${control} block`} style={controlStyle} value={folderForm.parent}
              onChange={e => setFolderForm({ ...folderForm, parent: e.target.value })}>
              <option value="">Racine de la phase</option>
              {folderChoices(folderForm.project, folderForm.phase, folders).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
          <label className="text-xs space-y-1 block flex-1 min-w-[12rem]" style={muted}>Nom du dossier
            <input autoFocus required maxLength={80} className={`${control} block w-full`} style={controlStyle} value={folderForm.name}
              onChange={e => setFolderForm({ ...folderForm, name: e.target.value })} placeholder="Plans, Pièces écrites…" />
          </label>
          <button type="submit" disabled={folderBusy || !folderForm.project || !folderForm.name.trim()}
            className="rounded-lg px-3 py-2 text-sm font-semibold min-h-11 lg:min-h-9 disabled:opacity-50" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>
            {folderBusy ? 'Création…' : 'Créer le dossier'}
          </button>
          <button type="button" className="text-sm underline min-h-9" style={muted} onClick={() => setFolderForm(null)}>Annuler</button>
        </form>
      )}

      <div className="grid gap-3 lg:grid-cols-[15.5rem_minmax(0,1fr)] xl:grid-cols-[16rem_minmax(0,1fr)_24rem] 2xl:grid-cols-[17rem_minmax(0,1fr)_28rem] items-start">
        {/* Navigation */}
        <div className="min-w-0 lg:sticky lg:top-2">
        <button type="button" aria-expanded={compactNav} className="btn btn-secondary w-full min-h-11 lg:hidden" onClick={() => setCompactNav(v => !v)}>Navigation des documents</button>
        <nav ref={navRef} aria-label="Navigation des documents" className={`${compactNav || dragging || filesDragging ? "block" : "hidden"} lg:block rounded-xl p-2 max-h-[60dvh] lg:max-h-[calc(100dvh-8rem)] overflow-y-auto`} style={surface}>
          <NavButton active={isNav('all')} onClick={() => go(GED_ALL)} icon={<IconFolderOpen size={16} aria-hidden="true" />} count={docs.length}>Tous les documents</NavButton>
          <NavButton active={isNav('recent')} onClick={() => go({ kind: 'recent' })} icon={<IconClock size={16} aria-hidden="true" />}>Récents</NavButton>
          <NavButton active={isNav('fav')} onClick={() => go({ kind: 'fav' })} icon={<IconStar size={16} aria-hidden="true" />} count={favs.size}>Favoris</NavButton>
          {!projectId && (
          <div {...zoneProps('none')} {...fileDrop('none')} style={dropMark('none')}>
            <NavButton active={isNav('toclass')} onClick={() => go({ kind: 'toclass' })} icon={<IconInbox size={16} aria-hidden="true" />} count={byProject.get(NO_PROJECT) || 0}>À classer</NavButton>
          </div>
          )}

          <SectionTitle>Par projet</SectionTitle>
          {[...(dragging ? [...projects].sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true })) : navProjects).map(p => ({ id: p.id, name: p.name })), ...(byProject.has(NO_PROJECT) || dragging ? [{ id: NO_PROJECT, name: 'Sans projet' }] : [])].map(p => {
            const open = expanded.has(p.id) || hoverOpened.has(p.id);
            return (
              <div key={p.id}>
                <div className="flex items-center">
                  <button type="button" onClick={() => toggleExpanded(p.id)} aria-expanded={open} aria-label={`${open ? 'Replier' : 'Déplier'} ${p.name}`}
                    className="p-1.5 rounded hover:bg-[var(--tblr-surface-2)]" style={muted}>
                    {open ? <IconChevronDown size={14} aria-hidden="true" /> : <IconChevronRight size={14} aria-hidden="true" />}
                  </button>
                  <div className="flex-1 min-w-0" {...zoneProps(`p:${p.id}`)} {...fileDrop(`p:${p.id}`)} style={dropMark(`p:${p.id}`)}>
                    <NavButton active={isNav('project', p.id)} onClick={() => { go({ kind: 'project', project: p.id }); if (!open) toggleExpanded(p.id); }}
                      icon={<IconFolder size={16} aria-hidden="true" />} count={byProject.get(p.id)}>{p.name}</NavButton>
                  </div>
                </div>
                {open && (dragging ? PHASES.map(ph => [ph, countBy(docs.filter(d => (d.project_id || NO_PROJECT) === p.id), phaseOf).get(ph) || 0] as const) : projectPhases(p.id)).map(([phase, n]) => (
                  <div key={phase}>
                    <div className="flex items-center">
                      <div className="flex-1 min-w-0" {...zoneProps(`p:${p.id}:${phase}`)} {...fileDrop(`p:${p.id}:${phase}`)} style={dropMark(`p:${p.id}:${phase}`)}>
                        <NavButton indent={2} active={isNav('project', p.id, phase)} onClick={() => go({ kind: 'project', project: p.id, value: phase })} count={n}>{phase}</NavButton>
                      </div>
                      {p.id !== NO_PROJECT && (
                        <button type="button" aria-label={`Nouveau dossier dans ${phase}`} title="Nouveau dossier"
                          onClick={() => setFolderForm({ project: p.id, phase, parent: '', name: '' })}
                          className="p-1.5 rounded hover:bg-[var(--tblr-surface-2)]" style={muted}><IconPlus size={14} aria-hidden="true" /></button>
                      )}
                    </div>
                    {p.id !== NO_PROJECT && renderFolders(buildFolderTree(folders.filter(f => f.project_id === p.id && f.phase === phase)))}
                  </div>
                ))}
              </div>
            );
          })}

          <SectionTitle>Par phase</SectionTitle>
          {PHASES.filter(p => byPhase.has(p)).map(p => (
            <NavButton key={p} active={isNav('phase', undefined, p)} onClick={() => go({ kind: 'phase', value: p })} count={byPhase.get(p)}>{p}</NavButton>
          ))}
          <SectionTitle>Par type</SectionTitle>
          {[...byType.keys()].sort((a, b) => a.localeCompare(b, 'fr')).map(t => (
            <NavButton key={t || 'none'} active={isNav('type', undefined, t)} onClick={() => go({ kind: 'type', value: t })} count={byType.get(t)}>{t || 'Sans type'}</NavButton>
          ))}
          <SectionTitle>Par émetteur</SectionTitle>
          {[...byEmetteur.keys()].filter(k => k).sort((a, b) => (emetteurName.get(a) || a).localeCompare(emetteurName.get(b) || b, 'fr')).map(k => (
            <NavButton key={k} active={isNav('emetteur', undefined, k)} onClick={() => go({ kind: 'emetteur', value: k })} count={byEmetteur.get(k)}
              icon={<IconUser size={14} aria-hidden="true" />}>{emetteurName.get(k) || k}</NavButton>
          ))}
          {byEmetteur.has('') && (
            <NavButton active={isNav('emetteur', undefined, '')} onClick={() => go({ kind: 'emetteur', value: '' })} count={byEmetteur.get('')}
              icon={<IconUser size={14} aria-hidden="true" />}>Sans émetteur</NavButton>
          )}
          <SectionTitle>Statut qualité</SectionTitle>
          {Object.entries(STATUTS).map(([key, s]) => (
            <NavButton key={key} active={isNav('statut', undefined, key)} onClick={() => go({ kind: 'statut', value: key })} count={byStatut.get(key) || 0}
              icon={<span className="w-2 h-2 rounded-full ml-1" style={{ background: s.color }} aria-hidden="true" />}>{s.label}</NavButton>
          ))}
        </nav>
        </div>

        {/* Liste */}
        <section aria-label="Liste des documents" className="rounded-xl min-w-0 relative" style={{ ...surface, ...(fileOver === 'list' ? { outline: '2px dashed var(--tblr-primary)', outlineOffset: -2 } : {}) }} {...fileDrop('list')}>
          {fileOver === 'list' && (
            <div className="absolute inset-0 z-10 grid place-items-center rounded-xl text-sm font-semibold pointer-events-none" style={{ background: 'color-mix(in srgb, var(--tblr-primary-lt) 85%, transparent)', color: 'var(--tblr-primary)' }}>
              Déposez les fichiers pour les importer dans « {title} »
            </div>
          )}
          <div className="px-4 pt-3 pb-1">
            <h1 className="text-lg font-semibold" style={{ color: 'var(--tblr-text)' }}>{title}</h1>
            <p className="text-xs" role="status" style={muted}>
              {visible.length} document{visible.length > 1 ? 's' : ''}{filters.search.trim() ? ` pour « ${filters.search.trim()} »` : ''}
            </p>
          </div>
          {currentFolder && (
            <div className="flex flex-wrap items-center gap-2 px-4 pt-1">
              {renaming !== null ? (
                <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void renameFolder(currentFolder.id, renaming); }}>
                  <input autoFocus aria-label="Nouveau nom du dossier" maxLength={80} className={control} style={controlStyle} value={renaming} onChange={e => setRenaming(e.target.value)} />
                  <button type="submit" disabled={folderBusy || !renaming.trim()} className={control} style={controlStyle}>Enregistrer</button>
                  <button type="button" className="text-xs underline" style={muted} onClick={() => setRenaming(null)}>Annuler</button>
                </form>
              ) : (
                <>
                  <button type="button" className="inline-flex items-center gap-1.5 text-xs rounded-lg px-2.5 py-1.5" style={controlStyle} onClick={() => setRenaming(currentFolder.name)}><IconPencil size={14} aria-hidden="true" />Renommer</button>
                  <button type="button" className="inline-flex items-center gap-1.5 text-xs rounded-lg px-2.5 py-1.5" style={controlStyle}
                    onClick={() => setFolderForm({ project: currentFolder.project_id, phase: currentFolder.phase, parent: currentFolder.id, name: '' })}><IconFolderPlus size={14} aria-hidden="true" />Sous-dossier</button>
                  {confirmDelete ? (
                    <>
                      <span className="text-xs" style={muted}>Supprimer ce dossier ? Il doit être vide.</span>
                      <button type="button" disabled={folderBusy} className="text-xs rounded-lg px-2.5 py-1.5 font-semibold" style={{ background: 'var(--tblr-danger, #d63939)', color: '#fff' }} onClick={() => void deleteFolder(currentFolder)}>Confirmer</button>
                      <button type="button" className="text-xs underline" style={muted} onClick={() => setConfirmDelete(false)}>Annuler</button>
                    </>
                  ) : (
                    <button type="button" className="inline-flex items-center gap-1.5 text-xs rounded-lg px-2.5 py-1.5" style={controlStyle} onClick={() => setConfirmDelete(true)}><IconTrash size={14} aria-hidden="true" />Supprimer</button>
                  )}
                </>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 px-4 pb-3 pt-2">
            <button type="button" aria-expanded={compactFilters} className="btn btn-secondary min-h-11 lg:hidden" onClick={() => setCompactFilters(v => !v)}>Filtres{hasFilters ? " (actifs)" : ""}</button>
            <div className={`${compactFilters ? "flex" : "hidden"} lg:flex flex-wrap items-center gap-2 min-w-0`}>
            <select aria-label="Phase" className={control} style={controlStyle} value={filters.phase} onChange={e => setFilters(f => ({ ...f, phase: e.target.value }))}>
              <option value="">Phase : toutes</option>{PHASES.map(p => <option key={p}>{p}</option>)}
            </select>
            <select aria-label="Type" className={control} style={controlStyle} value={filters.type} onChange={e => setFilters(f => ({ ...f, type: e.target.value }))}>
              <option value="">Type : tous</option>{DOC_TYPES.map(t => <option key={t}>{t}</option>)}
            </select>
            <select aria-label="Statut" className={control} style={controlStyle} value={filters.statut} onChange={e => setFilters(f => ({ ...f, statut: e.target.value }))}>
              <option value="">Statut : tous</option>{Object.entries(STATUTS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
            </select>
            <button type="button" aria-expanded={showAdvanced} onClick={() => setShowAdvanced(v => !v)} className={control} style={controlStyle}>Filtres avancés</button>
            </div>
            {hasFilters && <button type="button" className="min-h-11 text-xs underline" style={muted} onClick={() => setFilters(f => ({ ...NO_FILTERS, search: f.search }))}>Effacer les filtres</button>}
            <div role="group" aria-label="Affichage" className="ml-auto inline-flex rounded-lg overflow-hidden" style={{ border: '1px solid var(--tblr-border)' }}>
              {([['list', 'Liste', IconLayoutList], ['details', 'Détails', IconTable], ['grid', 'Vignettes', IconLayoutGrid]] as const).map(([v, label, Icon]) => (
                <button key={v} type="button" aria-label={label} aria-pressed={view === v} title={label} onClick={() => setView(v)}
                  className="px-3 min-h-9" style={view === v ? { background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' } : { background: 'var(--tblr-surface)', color: 'var(--tblr-muted)' }}>
                  <Icon size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
          {showAdvanced && (
            <div className={`${compactFilters ? "flex" : "hidden"} lg:flex flex-wrap items-center gap-2 px-4 pb-3`}>
              <span className="text-xs" style={muted}>Extension :</span>
              {EXT_CHIPS.map(([ext, label]) => {
                const on = filters.extensions.has(ext);
                return <button key={ext} type="button" aria-pressed={on} onClick={() => toggleExt(ext)} className="rounded-full px-3 py-1 text-xs"
                  style={on ? { background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)', border: '1px solid var(--tblr-primary)' } : { background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}>{label}</button>;
              })}
              <button type="button" className="text-xs underline" style={muted} onClick={() => setFilters(f => ({ ...NO_FILTERS, search: f.search }))}>Réinitialiser les filtres</button>
            </div>
          )}
          {checkedDocs.length > 0 && (
            <div role="region" aria-label={t('ged_selection_count', { count: checkedDocs.length }) as string} className="flex flex-wrap items-center gap-2 mx-4 mb-3 px-3 py-2 rounded-lg" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
              <span className="text-sm font-semibold">{t('ged_selection_count', { count: checkedDocs.length })}</span>
              <button type="button" className="btn btn-secondary inline-flex items-center gap-1.5 text-xs ml-auto" onClick={() => setMoveDocs(checkedDocs)}>
                <IconFolderSymlink size={14} aria-hidden="true" />{t('ged_move_action')}
              </button>
              <button type="button" className="btn btn-primary inline-flex items-center gap-1.5 text-xs" onClick={() => setMailDocs(checkedDocs)}>
                <IconMail size={14} aria-hidden="true" />{t('ged_mail_send')}
              </button>
              <button type="button" className="text-xs underline" style={muted} onClick={() => setChecked(new Set())}>{t('ged_selection_clear')}</button>
            </div>
          )}
          {notice && <p role="status" className="px-4 pb-2 text-xs font-medium" style={{ color: notice.ok ? 'var(--tblr-success, #2f9e44)' : 'var(--tblr-danger)' }}>{notice.text}</p>}
          {error && <p role="alert" className="px-4 pb-2 text-sm" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
          {loading && <p className="px-4 pb-4 text-sm" style={muted}>Chargement des documents…</p>}
          {!loading && !error && visible.length === 0 && (
            <p className="px-4 pb-6 text-sm" style={muted}>Aucun document ne correspond à ces critères.</p>
          )}

          {visible.length > 0 && view !== 'grid' && (
            <div role="region" aria-label="Tableau des documents" tabIndex={0} className="relative min-w-0 max-w-full overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]">
              <table className="w-full min-w-[40rem] text-sm">
                <thead><tr>
                  <th scope="col" className="pl-3 py-2 w-8" style={headStyle}>
                    <input type="checkbox" aria-label={t('ged_select_all') as string} title={t('ged_select_all') as string}
                      checked={allVisibleChecked} ref={el => { if (el) el.indeterminate = !allVisibleChecked && someVisibleChecked; }}
                      onChange={toggleAllVisible} className="cursor-pointer" />
                  </th>
                  {sortHead('name', 'Document')}
                  {view === 'details' && sortHead('project', 'Projet')}
                  {sortHead('phase', 'Phase')}{sortHead('type', 'Type')}{sortHead('emetteur', 'Émetteur')}
                  {view === 'details' && sortHead('indice', 'Indice')}
                  {view === 'details' && <th scope="col" className="px-3 py-2 text-left text-xs font-semibold whitespace-nowrap" style={headStyle}>Dossier</th>}
                  {sortHead('date', 'Déposé le')}
                  <th scope="col" className="px-3 py-2 text-left text-xs font-semibold" style={headStyle}>Statut</th>
                </tr></thead>
                <tbody>
                  {visible.map(d => (
                    <tr key={d.id} tabIndex={0} aria-selected={d.id === selectedId} onClick={() => setSelectedId(d.id)} {...itemProps(d.id, 'doc')}
                      onKeyDown={e => {
                        if (e.key === 'Enter') setSelectedId(d.id);
                        // Barre d'espace : coup d'œil sur le document, comme dans un explorateur de fichiers.
                        const complet = docs.find(x => x.id === d.id);
                        if (e.key === ' ' && complet && typeApercu(d.name) !== 'inconnu') { e.preventDefault(); setSelectedId(d.id); setApercu({ nom: complet.name, fileUrl: complet.file_url, docId: d.id }); }
                      }}
                      className="cursor-pointer hover:bg-[var(--tblr-surface-2)]"
                      style={{ borderBottom: '1px solid var(--tblr-border)', opacity: drag?.id === d.id ? 0.4 : 1, ...(d.id === selectedId ? { background: 'var(--tblr-primary-lt)' } : {}) }}>
                      <td className="pl-3 py-2 w-8" onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
                        <input type="checkbox" aria-label={t('ged_select_doc', { name: d.name }) as string} checked={checked.has(d.id)}
                          onChange={() => toggleChecked(d.id)} onKeyDown={e => e.stopPropagation()} className="cursor-pointer" />
                      </td>
                      <td className="px-3 py-2"><span className="flex items-center gap-2.5 font-semibold min-w-0">
                        <FileIcon name={d.name} /><span className="truncate max-w-[26rem] 2xl:max-w-[40rem]"><Highlight text={d.name} query={filters.search} /></span>
                        {favs.has(d.id) && <IconStarFilled size={13} aria-label="Favori" style={{ color: '#f2b93b' }} />}
                      </span></td>
                      {view === 'details' && <td className="px-3 py-2 whitespace-nowrap">{projectName(d.project_id) || 'Sans projet'}</td>}
                      <td className="px-3 py-2">{phaseOf(d)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{d.doc_type || '-'}</td>
                      <td className="px-3 py-2 max-w-[14rem] truncate" title={d.emetteur || undefined}>{d.emetteur || '-'}</td>
                      {view === 'details' && <td className="px-3 py-2">{d.indice || '-'}</td>}
                      {view === 'details' && <td className="px-3 py-2 whitespace-nowrap">{folderPath(d.folder_id, folders).join(' / ') || '-'}</td>}
                      <td className="px-3 py-2 whitespace-nowrap">{fmtDate(d.uploaded_at)}</td>
                      <td className="px-3 py-2 whitespace-nowrap"><StatutDot statut={statutOf(d)} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {visible.length > 0 && view === 'grid' && (
            <>
              <label className="flex items-center gap-2 px-4 text-xs cursor-pointer" style={muted}>
                <input type="checkbox" checked={allVisibleChecked} ref={el => { if (el) el.indeterminate = !allVisibleChecked && someVisibleChecked; }}
                  onChange={toggleAllVisible} />
                {t('ged_select_all')}
              </label>
              <div className="grid gap-3 p-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(9.5rem, 1fr))' }}>
                {visible.map(d => (
                  <div key={d.id} className="relative min-w-0">
                    <button type="button" onClick={() => setSelectedId(d.id)} aria-pressed={d.id === selectedId} {...itemProps(d.id, 'doc')}
                      className="w-full h-full text-left rounded-lg p-3 flex flex-col gap-2 min-w-0"
                      style={{ opacity: drag?.id === d.id ? 0.4 : 1, border: `1px solid ${d.id === selectedId ? 'var(--tblr-primary)' : 'var(--tblr-border)'}`, background: d.id === selectedId ? 'var(--tblr-primary-lt)' : 'var(--tblr-surface)' }}>
                      <span className="grid place-items-center h-16 rounded-md" style={{ background: 'var(--tblr-surface-2)' }}><FileIcon name={d.name} size={34} /></span>
                      <span className="font-semibold text-sm break-words"><Highlight text={d.name} query={filters.search} /></span>
                      <span className="text-xs" style={muted}>{projectName(d.project_id) || 'Sans projet'} · {phaseOf(d)}{d.indice ? ` · ind. ${d.indice}` : ''}</span>
                    </button>
                    <input type="checkbox" aria-label={t('ged_select_doc', { name: d.name }) as string} checked={checked.has(d.id)}
                      onChange={() => toggleChecked(d.id)} className="absolute top-2 left-2 cursor-pointer" />
                  </div>
                ))}
              </div>
            </>
          )}
        </section>

        {/* Détail */}
        <aside aria-label="Détail du document" className="rounded-xl p-4 space-y-3 lg:col-span-2 xl:col-span-1 xl:sticky xl:top-2" style={surface}>
          {!selected ? (
            <p className="text-sm" style={muted}>Sélectionnez un document pour voir ses propriétés, ses versions et son activité.</p>
          ) : (
            <>
              <div className="flex items-start gap-2.5">
                <FileIcon name={selected.name} size={32} />
                <h2 className="flex-1 min-w-0 font-semibold break-words" style={{ color: 'var(--tblr-text)' }}>{selected.name}</h2>
                <button type="button" aria-label={favs.has(selected.id) ? 'Retirer des favoris' : 'Ajouter aux favoris'} onClick={() => toggleFav(selected.id)} className="p-1.5 rounded min-h-9 min-w-9 grid place-items-center">
                  {favs.has(selected.id) ? <IconStarFilled size={18} style={{ color: '#f2b93b' }} /> : <IconStar size={18} style={muted} />}
                </button>
                <button type="button" aria-label="Fermer le détail" onClick={() => setSelectedId(null)} className="p-1.5 rounded min-h-9 min-w-9 grid place-items-center"><IconX size={16} style={muted} /></button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" className="inline-flex items-center gap-1.5 text-xs rounded-lg px-2.5 py-1.5" style={controlStyle} onClick={() => setDiffusionDoc(selected)}>
                  <IconSend size={14} aria-hidden="true" />Diffuser
                </button>
                {canUseLocalFiles() && selected.file_url && (
                  <>
                    <button type="button" className="inline-flex items-center gap-1.5 text-xs rounded-lg px-2.5 py-1.5" style={controlStyle} onClick={() => revealLocalFile(selected.file_url)}>
                      <IconFolderOpen size={14} aria-hidden="true" />{t('local_file_reveal')}
                    </button>
                    <button type="button" className="inline-flex items-center gap-1.5 text-xs rounded-lg px-2.5 py-1.5" style={controlStyle} onClick={() => openLocalFile(selected.file_url)}>
                      <IconExternalLink size={14} aria-hidden="true" />{t('local_file_open')}
                    </button>
                  </>
                )}
                {driveEnabled && <DriveDocumentActions key={`${currentUser?.id}:${activeTenantId}:${selected.id}`} documentId={selected.id}
                  transfer={driveTransfers.statuses[`doc:${selected.id}`]} unavailable={driveTransfers.unavailable} onActivity={driveTransfers.refresh} />}
              </div>
              <div role="tablist" aria-label="Détail" className="flex gap-4" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                {([['props', 'Propriétés'], ['versions', 'Versions'], ['activity', 'Activité'], ['apercu', 'Aperçu']] as const).map(([k, label]) => (
                  <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className="py-2 text-sm"
                    style={tab === k ? { color: 'var(--tblr-primary)', fontWeight: 600, borderBottom: '2px solid var(--tblr-primary)' } : { color: 'var(--tblr-muted)', borderBottom: '2px solid transparent' }}>{label}</button>
                ))}
              </div>

              {tab === 'props' && (
                <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
                  <dt style={muted}>Projet</dt>
                  <dd><select aria-label="Projet" className={`${control} w-full`} style={controlStyle} value={selected.project_id || ''} onChange={e => void classify(selected, e.target.value, phaseOf(selected))}>
                    <option value="">Sans projet</option>{projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></dd>
                  <dt style={muted}>Phase</dt>
                  <dd><select aria-label="Phase du document" className={`${control} w-full`} style={controlStyle} value={phaseOf(selected)} onChange={e => void classify(selected, selected.project_id || '', e.target.value)}>
                    {PHASES.map(p => <option key={p}>{p}</option>)}</select></dd>
                  <dt style={muted}>Dossier</dt>
                  <dd><select aria-label="Dossier du document" className={`${control} w-full`} style={controlStyle} disabled={!selected.project_id}
                    value={selected.folder_id || ''} onChange={e => void classify(selected, selected.project_id || '', phaseOf(selected), e.target.value)}>
                    <option value="">À la racine de la phase</option>
                    {folderChoices(selected.project_id, phaseOf(selected), folders).map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select></dd>
                  <dt style={muted}>Type</dt><dd>{selected.doc_type || '-'}</dd>
                  <dt style={muted}>Indice</dt><dd>{selected.indice || '-'}</dd>
                  <dt style={muted}>Version</dt><dd>{selected.version ?? 1}</dd>
                  <dt style={muted}>Statut</dt><dd><StatutDot statut={statutOf(selected)} /></dd>
                  <dt style={muted}>Émetteur</dt>
                  <dd><EmetteurEditor key={selected.id} doc={selected} contacts={contacts || []} onSave={(e, c) => saveEmetteur(selected, e, c)} /></dd>
                  <dt style={muted}>Déposé</dt><dd>{fmtDate(selected.uploaded_at)}<br /><span className="text-xs" style={muted}>{selected.uploaded_by}</span></dd>
                  {selected.description && <><dt style={muted}>Description</dt><dd className="break-words">{selected.description}</dd></>}
                </dl>
              )}
              {tab === 'versions' && (
                versions === null ? <p className="text-sm" style={muted}>Chargement…</p>
                  : versions.length === 0 ? <p className="text-sm" style={muted}>Aucune version antérieure enregistrée.</p>
                    : <ul className="space-y-2 text-sm">{[...versions].sort((a, b) => b.version - a.version).map(v => (
                      <li key={v.id} className="flex items-center justify-between gap-2">
                        <span>Version {v.version}{v.version === selected.version ? ' (courante)' : ''}<br /><span className="text-xs" style={muted}>{v.uploaded_by} · {fmtDate(v.uploaded_at)}</span></span>
                        <span className="flex items-center gap-3">
                          <button type="button" className="text-xs underline" onClick={() => setApercu({ nom: selected.name, fileUrl: v.file_url, docId: selected.id, versionLabel: `version ${v.version}` })}>Aperçu</button>
                          <button type="button" className="text-xs underline" onClick={() => void openSignedUrl(v.file_url)}>Ouvrir</button>
                        </span>
                      </li>))}</ul>
              )}
              {tab === 'activity' && (
                <ul className="space-y-2 text-sm">
                  <li className="flex justify-between gap-2"><span>Déposé par {selected.uploaded_by}</span><span className="text-xs" style={muted}>{fmtDate(selected.uploaded_at)}</span></li>
                  {selected.date_approbation && <li className="flex justify-between gap-2"><span>Approuvé par {selected.approbateur || '-'}</span><span className="text-xs" style={muted}>{fmtDate(selected.date_approbation)}</span></li>}
                  {selected.validation_status && <li>Validation : {selected.validation_status}</li>}
                </ul>
              )}
              {tab === 'apercu' && (
                <div className="space-y-2">
                  {/* Aperçu dans le volet, rechargé à chaque document ; « Agrandir » ouvre la fenêtre plein écran. */}
                  <ApercuDocumentCorps key={`${selected.id}:${selected.file_url}`} nom={selected.name}
                    charger={async () => octetsDepuisUrl(await resolveSignedUrl(selected.file_url))}
                    onOuvrir={() => void openSignedUrl(selected.file_url)}
                    className="h-[65dvh] rounded-lg" />
                  {typeApercu(selected.name) !== 'inconnu' && (
                    <button type="button" className="inline-flex items-center gap-1.5 text-xs underline" style={muted}
                      onClick={() => setApercu({ nom: selected.name, fileUrl: selected.file_url, docId: selected.id })}>
                      <IconArrowsMaximize size={14} aria-hidden="true" />Agrandir
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-2 pt-1">
                <button type="button" onClick={() => void openSignedUrl(selected.file_url)} className="inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold min-h-9" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>
                  <IconExternalLink size={16} aria-hidden="true" />Ouvrir le document
                </button>
                {selected.project_id && (
                  <Link to={`/projects/${selected.project_id}?tab=DOCS`} className="inline-flex items-center justify-center rounded-lg px-3 py-2 text-sm min-h-9" style={controlStyle}>
                    Voir dans le projet
                  </Link>
                )}
              </div>
            </>
          )}
        </aside>

        {diffusionDoc && <DiffusionDialog doc={diffusionDoc} onClose={() => setDiffusionDoc(null)} />}
        <AnimatePresence>
          {moveDocs && (
            <MoveDocumentsDialog key="move" docs={moveDocs} projects={allProjects} folders={allFolders} onClose={() => setMoveDocs(null)}
              onDone={result => {
                // Seuls les documents en échec restent cochés, et à reprendre dans la fenêtre.
                const failedIds = new Set(result.failed.map(f => f.id));
                setChecked(failedIds);
                setMoveDocs(prev => (prev && failedIds.size > 0 ? prev.filter(d => failedIds.has(d.id)) : prev));
                if (result.moved.length > 0) flash(true, t('ged_move_done', { count: result.moved.length }) as string);
                else if (result.failed.length === 0) flash(true, t('ged_move_nothing') as string);
                void refresh().catch(() => flash(false, t('ged_move_refresh_error') as string));
              }} />
          )}
        </AnimatePresence>
        {mailDocs && (
          <SendDocumentsMail docs={mailDocs} projectName={mailProjectName} onClose={() => setMailDocs(null)}
            onSent={() => { setChecked(new Set()); setNotice({ ok: true, text: t('ged_mail_sent', { count: mailDocs.length }) as string }); }} />
        )}
        {apercu && (() => {
          // Flèches : le document précédent / suivant de la liste affichée (ceux qu'on sait montrer), pour feuilleter.
          const feuilletables = visible.flatMap(v => docs.find(d => d.id === v.id) ?? []).filter(d => typeApercu(d.name) !== 'inconnu');
          const rang = apercu.versionLabel ? -1 : feuilletables.findIndex(d => d.id === apercu.docId);
          const aller = (d: Document | undefined) => d ? () => { setSelectedId(d.id); setApercu({ nom: d.name, fileUrl: d.file_url, docId: d.id }); } : undefined;
          const doc = docs.find(d => d.id === apercu.docId);
          return (
            <ApercuDocumentDialog
              key={`${apercu.docId}:${apercu.fileUrl}`}
              nom={apercu.nom} titre={apercu.nom}
              sousTitre={[apercu.versionLabel, doc ? `v${doc.version}` : null].filter(Boolean).join(' · ') || undefined}
              charger={async () => octetsDepuisUrl(await resolveSignedUrl(apercu.fileUrl))}
              onOuvrir={() => void openSignedUrl(apercu.fileUrl)}
              onClose={() => setApercu(null)}
              navigation={rang >= 0 ? { position: `${rang + 1} / ${feuilletables.length}`, precedent: aller(feuilletables[rang - 1]), suivant: aller(feuilletables[rang + 1]) } : undefined}
            />
          );
        })()}
      </div>
    </div>
  );
}
