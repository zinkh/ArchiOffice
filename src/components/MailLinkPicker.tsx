// Choix du dossier auquel rattacher un message : affaire, proposition ou appel
// d'offres. Partagé par la liste de la boîte mail et la modale de lecture.
// Les listes sont lues à l'ouverture quand l'appelant ne les fournit pas.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconLoader2, IconX } from '@tabler/icons-react';
import { fetchJson } from '../lib/api';
import type { Project, Proposal, Tender } from '../types';

export type MailLinkLocalType = 'project' | 'proposal' | 'tender';

interface MailLinkPickerProps {
  subject: string;
  projects?: Project[];
  proposals?: Proposal[];
  tenders?: Tender[];
  /** Dossiers déjà rattachés (`type:id`), signalés dans la liste. */
  alreadyLinked?: Set<string>;
  onAttach: (localType: MailLinkLocalType, localId: string) => void | Promise<void>;
  onClose: () => void;
}

const TYPES: MailLinkLocalType[] = ['project', 'proposal', 'tender'];

export default function MailLinkPicker({ subject, projects, proposals, tenders, alreadyLinked, onAttach, onClose }: MailLinkPickerProps) {
  const { t } = useTranslation();
  const [type, setType] = useState<MailLinkLocalType>('project');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lists, setLists] = useState<{ projects: Project[]; proposals: Proposal[]; tenders: Tender[] }>({
    projects: projects || [], proposals: proposals || [], tenders: tenders || [],
  });
  const [loading, setLoading] = useState(!projects || !proposals || !tenders);

  useEffect(() => {
    if (projects && proposals && tenders) {
      setLists({ projects, proposals, tenders });
      return;
    }
    let cancelled = false;
    Promise.all([
      projects ? Promise.resolve(projects) : fetchJson<Project[]>('/api/projects').catch(() => [] as Project[]),
      proposals ? Promise.resolve(proposals) : fetchJson<Proposal[]>('/api/proposals').catch(() => [] as Proposal[]),
      tenders ? Promise.resolve(tenders) : fetchJson<Tender[]>('/api/tenders').catch(() => [] as Tender[]),
    ]).then(([p, pr, tn]) => {
      if (cancelled) return;
      setLists({ projects: p || [], proposals: pr || [], tenders: tn || [] });
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [projects, proposals, tenders]);

  const options = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = type === 'project'
      ? lists.projects.map(p => ({ id: p.id, label: [p.project_code, p.name].filter(Boolean).join(' ') }))
      : type === 'proposal'
      ? lists.proposals.map(p => ({ id: p.id, label: [p.reference, p.title].filter(Boolean).join(' ') }))
      : lists.tenders.map(tn => ({ id: tn.id, label: tn.title }));
    return (q ? list.filter(o => o.label?.toLowerCase().includes(q)) : list).slice(0, 30);
  }, [type, query, lists]);

  const pick = async (id: string) => {
    setBusyId(id);
    setError(null);
    try {
      await onAttach(type, id);
    } catch (err: any) {
      setError(err?.message || t('mail_action_error') as string);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="rounded-xl shadow-xl w-full max-w-md max-h-[80dvh] flex flex-col" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }} onClick={e => e.stopPropagation()}>
        <div className="p-4 flex justify-between items-center" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          <div className="min-w-0">
            <h3 className="text-sm font-bold truncate" style={{ color: 'var(--tblr-text)' }}>{t('mail_link_title')}</h3>
            <p className="text-xs truncate" style={{ color: 'var(--tblr-muted)' }}>{subject || '(Sans objet)'}</p>
          </div>
          <button onClick={onClose} aria-label={t('btn_close') as string} style={{ color: 'var(--tblr-muted)' }}><IconX size={18} /></button>
        </div>
        <div className="p-4 space-y-3 flex-1 overflow-y-auto">
          <div className="flex gap-2" role="tablist">
            {TYPES.map(opt => (
              <button
                key={opt}
                role="tab"
                aria-selected={opt === type}
                onClick={() => setType(opt)}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium"
                style={opt === type
                  ? { background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)', border: '1px solid var(--tblr-primary)' }
                  : { border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}
              >
                {t(`mailbox_attach_type_${opt}`)}
              </button>
            ))}
          </div>
          <input
            autoFocus
            placeholder={t('mailbox_attach_search_placeholder') as string}
            className="w-full p-2 rounded-lg text-sm"
            style={{ background: 'var(--tblr-bg)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
          {error && <p className="text-xs text-red-700 dark:text-red-400" role="alert">{error}</p>}
          {loading ? (
            <div className="flex justify-center py-4" style={{ color: 'var(--tblr-muted)' }}><IconLoader2 size={16} className="animate-spin" /></div>
          ) : (
            <div className="space-y-1">
              {options.map(o => {
                const linked = alreadyLinked?.has(`${type}:${o.id}`);
                return (
                  <button
                    key={o.id}
                    onClick={() => pick(o.id)}
                    disabled={!!busyId || linked}
                    className="w-full flex items-center gap-2 text-left px-3 py-2 rounded-lg text-sm hover:bg-black/5 dark:hover:bg-white/5 transition-colors disabled:opacity-60"
                    style={{ border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                  >
                    <span className="truncate flex-1">{o.label || t('mailbox_attach_untitled')}</span>
                    {busyId === o.id && <IconLoader2 size={13} className="animate-spin shrink-0" />}
                    {linked && <span className="text-xs shrink-0" style={{ color: 'var(--tblr-muted)' }}>{t('correspondence_linked')}</span>}
                  </button>
                );
              })}
              {options.length === 0 && (
                <p className="text-sm text-center py-4" style={{ color: 'var(--tblr-muted)' }}>{t('correspondence_search_empty')}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
