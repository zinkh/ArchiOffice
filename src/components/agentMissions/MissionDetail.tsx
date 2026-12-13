// Détail d'une mission : proposition, références documentaires repliables, journal des relais.
import { useState } from 'react';
import { IconCheck, IconChevronDown, IconFileText, IconRefresh, IconX } from '@tabler/icons-react';
import {
  type MissionSummary, STATUS_LABEL, eventDetail, eventLabel, priorityLabel, shortDate, sourceLabel,
} from './missionLabels';
import { StatusBadge } from './StatusBadge';

export interface MissionEvent { id: string; kind: string; detail: string; created_at: string }
export interface MissionReference {
  source: 'cabinet' | 'mutualized'; document_name: string; version?: number;
  chunk_id?: string; section_title?: string | null; page_number?: number | null;
  excerpt?: string; remote_document_id?: string; source_url?: string | null;
}
export interface MissionDetailData extends MissionSummary {
  events: MissionEvent[];
  rag_references?: MissionReference[];
  specialist_rag_references?: MissionReference[];
}

type Props = {
  detail: MissionDetailData;
  agentName: (id: string | null | undefined) => string | null;
  busy: boolean;
  onAction: (kind: 'approve-task' | 'cancel' | 'retry') => void;
  onVerify: (ref: MissionReference) => Promise<string>;
};

const CANCELLABLE = ['queued', 'running', 'delegated', 'review', 'failed'];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 pt-4" style={{ borderTop: '1px solid var(--tblr-border)' }}>
      <h3 className="subheader">{title}</h3>
      {children}
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{label}</dt>
      <dd className="text-[0.8125rem] truncate" style={{ color: 'var(--tblr-text)' }} title={value}>{value}</dd>
    </div>
  );
}

function ReferenceItem({ reference, onVerify }: { reference: MissionReference; onVerify: Props['onVerify'] }) {
  const [open, setOpen] = useState(false);
  const [proof, setProof] = useState<{ ok: boolean; text: string } | null>(null);
  const meta = [
    reference.version != null ? 'v' + reference.version : null,
    reference.page_number ? 'p. ' + reference.page_number : null,
  ].filter(Boolean).join(' · ');
  const excerpt = (reference.excerpt || '').trim();
  async function verify() {
    try { setProof({ ok: true, text: await onVerify(reference) }); }
    catch (e: any) { setProof({ ok: false, text: e?.message || 'Cette source est indisponible ou remplacée par une autre version.' }); }
  }
  return (
    <li className="py-2" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
      <div className="flex items-start gap-2">
        <IconFileText size={16} stroke={1.6} className="mt-0.5 shrink-0" style={{ color: 'var(--tblr-muted)' }} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-[0.8125rem] font-medium truncate" style={{ color: 'var(--tblr-text)' }} title={reference.document_name}>
              {reference.document_name}
            </span>
            {meta && <span className="text-[0.6875rem] shrink-0" style={{ color: 'var(--tblr-muted)' }}>{meta}</span>}
          </div>
          {reference.section_title && (
            <p className="text-[0.75rem] truncate" style={{ color: 'var(--tblr-muted)' }} title={reference.section_title}>
              {reference.section_title}
            </p>
          )}
          {excerpt && (
            <p className={'mt-1 text-[0.75rem] whitespace-pre-line' + (open ? '' : ' line-clamp-2')} style={{ color: 'var(--tblr-text)' }}>
              {excerpt}
            </p>
          )}
          <div className="mt-1 flex flex-wrap gap-3 text-[0.75rem]">
            {excerpt.length > 140 && (
              <button type="button" className="underline-offset-2 hover:underline" style={{ color: 'var(--tblr-muted)' }}
                onClick={() => setOpen(o => !o)} aria-expanded={open}>
                {open ? 'Réduire le passage' : 'Lire le passage'}
              </button>
            )}
            {reference.source_url && (
              <button type="button" className="underline-offset-2 hover:underline" style={{ color: 'var(--tblr-muted)' }}
                onClick={() => void verify()}>
                Vérifier la version
              </button>
            )}
          </div>
          {proof && (
            <p role="status" className="mt-1 text-[0.75rem]" style={{ color: proof.ok ? 'var(--tblr-text)' : 'var(--tblr-danger)' }}>
              {proof.text}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}

export function MissionDetail({ detail, agentName, busy, onAction, onVerify }: Props) {
  const [refsOpen, setRefsOpen] = useState(false);
  const task = detail.task_proposal;
  const references = [...(detail.rag_references || []), ...(detail.specialist_rag_references || [])];
  const title = task?.title || detail.source_subject || detail.instruction;
  const coordinator = agentName(detail.coordinator_agent_id);
  const specialist = agentName(detail.delegate_agent_id);

  return (
    <article className="card space-y-4" aria-label="Détail de la mission">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>
          <StatusBadge status={detail.status} />
          <span>{shortDate(detail.created_at)}</span>
          {coordinator && <span>· {coordinator}{specialist ? ' puis ' + specialist : ''}</span>}
        </div>
        <h2 className="text-base font-bold leading-snug" style={{ color: 'var(--tblr-text)' }}>{title}</h2>
        {task?.description && (
          <p className="text-sm whitespace-pre-line" style={{ color: 'var(--tblr-text)' }}>{task.description}</p>
        )}
        {detail.error_message && (
          <p role="alert" className="text-[0.8125rem]" style={{ color: 'var(--tblr-danger)' }}>{detail.error_message}</p>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          {detail.status === 'review' && (
            <button type="button" disabled={busy} onClick={() => onAction('approve-task')} className="btn btn-primary">
              <IconCheck size={16} aria-hidden /> Valider et créer la tâche
            </button>
          )}
          {detail.status === 'failed' && (
            <button type="button" disabled={busy} onClick={() => onAction('retry')} className="btn btn-secondary">
              <IconRefresh size={16} aria-hidden /> Réessayer
            </button>
          )}
          {CANCELLABLE.includes(detail.status) && (
            <button type="button" disabled={busy} onClick={() => onAction('cancel')} className="btn btn-ghost">
              <IconX size={16} aria-hidden /> {detail.status === 'review' ? 'Rejeter' : 'Annuler'}
            </button>
          )}
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <Fact label="Affaire" value={detail.project_label || 'Sans affaire'} />
        <Fact label="Source" value={detail.source_sender || sourceLabel(detail.source_type)} />
        {task && <Fact label="Priorité" value={priorityLabel(task.priority)} />}
        {task && <Fact label="Échéance" value={task.due_date ? new Date(task.due_date).toLocaleDateString('fr-FR') : 'Non précisée'} />}
      </dl>

      {detail.source_subject && task?.title && (
        <p className="text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>Objet du mail : {detail.source_subject}</p>
      )}

      {task?.evidence && (
        <Section title="Passage qui justifie la tâche">
          <blockquote className="pl-3 text-sm italic" style={{ borderLeft: '2px solid var(--tblr-text)', color: 'var(--tblr-text)' }}>
            « {task.evidence} »
          </blockquote>
        </Section>
      )}

      {detail.result_text && detail.result_text !== task?.description && (
        <Section title="Analyse de l'agent">
          <p className="text-[0.8125rem] whitespace-pre-line" style={{ color: 'var(--tblr-text)' }}>{detail.result_text}</p>
        </Section>
      )}

      {references.length > 0 && (
        <section className="pt-4" style={{ borderTop: '1px solid var(--tblr-border)' }}>
          <button type="button" onClick={() => setRefsOpen(o => !o)} aria-expanded={refsOpen}
            className="flex w-full items-center justify-between gap-2 text-left">
            <span className="subheader">Références consultées ({references.length})</span>
            <IconChevronDown size={16} aria-hidden style={{ color: 'var(--tblr-muted)', transform: refsOpen ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
          </button>
          {refsOpen && (
            <ul className="mt-1">
              {references.map((ref, i) => (
                <ReferenceItem key={(ref.chunk_id || ref.remote_document_id || '') + i} reference={ref} onVerify={onVerify} />
              ))}
            </ul>
          )}
        </section>
      )}

      {detail.events.length > 0 && (
        <Section title="Journal des relais">
          <ol className="relative ml-1.5 space-y-3" style={{ borderLeft: '1px solid var(--tblr-border)' }}>
            {detail.events.map(event => {
              const text = eventDetail(event.kind, event.detail);
              return (
                <li key={event.id} className="relative pl-4">
                  <span aria-hidden className="absolute -left-[4.5px] top-1.5 h-2 w-2 rounded-full"
                    style={{ background: event.kind === 'failed' ? 'var(--tblr-danger)' : 'var(--tblr-muted)' }} />
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[0.8125rem] font-medium" style={{ color: 'var(--tblr-text)' }}>{eventLabel(event.kind)}</span>
                    <span className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{shortDate(event.created_at)}</span>
                  </div>
                  {text && text !== title && (
                    <p className="text-[0.75rem] whitespace-pre-line line-clamp-4" style={{ color: 'var(--tblr-muted)' }}>{text}</p>
                  )}
                </li>
              );
            })}
          </ol>
        </Section>
      )}
      <p className="sr-only">{STATUS_LABEL[detail.status] || detail.status}</p>
    </article>
  );
}
