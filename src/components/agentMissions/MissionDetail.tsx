// Détail d'une mission : proposition, références documentaires repliables, journal des relais.
import { useState } from 'react';
import {
  IconCheck, IconChevronDown, IconChevronLeft, IconChevronRight, IconFileText, IconPaperclip, IconPencil, IconRefresh, IconSend, IconX,
} from '@tabler/icons-react';
import {
  DOSSIER_KIND, type MissionPlan, type MissionSummary, STATUS_LABEL, eventDetail, eventLabel, plainAgentText,
  priorityLabel, shortDate, sourceLabel,
} from './missionLabels';
import { MissionEditor } from './MissionEditor';
import { StatusBadge } from './StatusBadge';

export interface MissionEvent { id: string; kind: string; detail: string; created_at: string }
export interface MissionReference {
  source: 'cabinet' | 'mutualized'; document_name: string; version?: number;
  chunk_id?: string; section_title?: string | null; page_number?: number | null;
  excerpt?: string; remote_document_id?: string; source_url?: string | null;
}
export interface MissionDetailData extends MissionSummary {
  events: MissionEvent[];
  plan?: MissionPlan | null;
  rag_references?: MissionReference[];
  specialist_rag_references?: MissionReference[];
}

export type MissionActionKind = 'approve-task' | 'execute' | 'cancel' | 'retry';
export interface MissionNav { position: number; total: number; onPrev: (() => void) | null; onNext: (() => void) | null }

type Props = {
  detail: MissionDetailData;
  agentName: (id: string | null | undefined) => string | null;
  busy: boolean;
  nav: MissionNav | null;
  onAction: (kind: MissionActionKind) => void;
  onVerify: (ref: MissionReference) => Promise<string>;
  onEdited: () => void;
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

function NavBar({ nav }: { nav: MissionNav }) {
  return (
    <div className="ml-auto flex items-center gap-1" aria-label="Parcourir les missions">
      <button type="button" className="btn btn-ghost !px-1.5" disabled={!nav.onPrev} onClick={() => nav.onPrev?.()}
        title="Mission précédente (flèche gauche)" aria-label="Mission précédente">
        <IconChevronLeft size={16} aria-hidden />
      </button>
      <span className="tabular-nums text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>{nav.position} / {nav.total}</span>
      <button type="button" className="btn btn-ghost !px-1.5" disabled={!nav.onNext} onClick={() => nav.onNext?.()}
        title="Mission suivante (flèche droite)" aria-label="Mission suivante">
        <IconChevronRight size={16} aria-hidden />
      </button>
    </div>
  );
}

/** Mail que l'agent propose d'envoyer, tel qu'il partira après validation. */
function ProposedMail({ plan }: { plan: MissionPlan }) {
  const action = plan.action!;
  const sent = plan.execution?.sent_at;
  return (
    <Section title={sent ? 'Mail envoyé' : 'Action proposée : répondre par mail'}>
      <div className="space-y-2 rounded-lg p-3" style={{ border: '1px solid var(--tblr-border)' }}>
        <dl className="grid grid-cols-[4.5rem_1fr] gap-x-2 gap-y-1 text-[0.8125rem]">
          <dt style={{ color: 'var(--tblr-muted)' }}>À</dt>
          <dd style={{ color: action.to ? 'var(--tblr-text)' : 'var(--tblr-danger)' }}>{action.to || 'Destinataire à choisir'}</dd>
          <dt style={{ color: 'var(--tblr-muted)' }}>Objet</dt>
          <dd style={{ color: 'var(--tblr-text)' }}>{action.subject || 'Sans objet'}</dd>
          {sent && <><dt style={{ color: 'var(--tblr-muted)' }}>Envoyé</dt><dd style={{ color: 'var(--tblr-text)' }}>{shortDate(sent)}{plan.execution?.from ? ' depuis ' + plan.execution.from : ''}</dd></>}
        </dl>
        {action.body && (
          <p className="text-[0.8125rem] whitespace-pre-line pt-2" style={{ color: 'var(--tblr-text)', borderTop: '1px solid var(--tblr-border)' }}>
            {action.body}
          </p>
        )}
        {action.documents.length > 0 && (
          <ul className="flex flex-wrap gap-2 pt-1">
            {action.documents.map(d => (
              <li key={d.id} className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[0.75rem]"
                style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)' }}>
                <IconPaperclip size={13} aria-hidden /> {d.name}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

export function MissionDetail({ detail, agentName, busy, nav, onAction, onVerify, onEdited }: Props) {
  const [refsOpen, setRefsOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const plan = detail.plan || null;
  const mail = plan?.action?.kind === 'reply_email' ? plan.action : null;
  const dossier = plan?.dossier || null;
  const analysis = detail.result_text ? plainAgentText(detail.result_text) : '';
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
          {nav && <NavBar nav={nav} />}
        </div>
        <h2 className="text-base font-bold leading-snug" style={{ color: 'var(--tblr-text)' }}>{title}</h2>
        {task?.description && (
          <p className="text-sm whitespace-pre-line" style={{ color: 'var(--tblr-text)' }}>{task.description}</p>
        )}
        {detail.error_message && (
          <p role="alert" className="text-[0.8125rem]" style={{ color: 'var(--tblr-danger)' }}>{detail.error_message}</p>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          {detail.status === 'review' && mail && (
            <button type="button" disabled={busy || editing || !mail.to} onClick={() => onAction('execute')} className="btn btn-primary"
              title={mail.to ? 'Envoie le mail depuis votre boîte, puis crée la tâche close' : 'Choisissez d\'abord le destinataire'}>
              <IconSend size={16} aria-hidden /> Valider et exécuter
            </button>
          )}
          {detail.status === 'review' && (
            <button type="button" disabled={busy || editing} onClick={() => onAction('approve-task')}
              className={mail ? 'btn btn-secondary' : 'btn btn-primary'}>
              <IconCheck size={16} aria-hidden /> Valider et créer la tâche
            </button>
          )}
          {detail.status === 'review' && !editing && (
            <button type="button" disabled={busy} onClick={() => setEditing(true)} className="btn btn-secondary">
              <IconPencil size={16} aria-hidden /> Corriger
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

      {editing && (
        <MissionEditor key={detail.id} missionId={detail.id} task={task} plan={plan}
          onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onEdited(); }} />
      )}

      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
        <Fact label={dossier ? DOSSIER_KIND[dossier.type] : 'Affaire'}
          value={dossier && dossier.type !== 'project' ? dossier.label : detail.project_label || dossier?.label || 'Non identifiée'} />
        {task && <Fact label="Attribuée à" value={task.assignee_name || 'Personne'} />}
        <Fact label="Action" value={mail ? (plan?.execution?.sent_at ? 'Mail envoyé' : 'Répondre par mail') : 'Créer une tâche'} />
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

      {mail && plan && !editing && <ProposedMail plan={plan} />}

      {analysis && analysis !== task?.description && (
        <Section title="Analyse de l'agent">
          <p className="text-[0.8125rem] whitespace-pre-line" style={{ color: 'var(--tblr-text)' }}>{analysis}</p>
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
