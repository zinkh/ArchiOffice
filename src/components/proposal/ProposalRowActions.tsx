import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconArchive, IconCircleCheck, IconEdit, IconFileText, IconPhoneCall, IconSend, IconX } from '@tabler/icons-react';
import type { Proposal } from '../../types';
import { canArchiveProposal } from '../../lib/proposalFollowUp';

/** Une couleur par fonction, définie dans `src/index.css` (`.action-icon[data-action]`, claire et sombre). */
type ActionTone = 'relancer' | 'modifier' | 'exporter' | 'envoyer' | 'accepter' | 'archiver' | 'refuser';

interface Props {
  proposal: Proposal;
  /** Liste repliée du téléphone : icônes réduites, sans l'export XML ni le refus. */
  compact?: boolean;
  /** Archivage en cours sur cette ligne : évite un second envoi. */
  archiving?: boolean;
  onFollowUp: () => void;
  onEdit: () => void;
  onExport: () => void;
  onSend: () => void;
  onAccept: () => void;
  onArchive: () => void;
  onReject: () => void;
}

function ActionIcon({ tone, label, disabled, onClick, children }: {
  tone: ActionTone; label: string; disabled?: boolean; onClick: () => void; children: ReactNode;
}) {
  return (
    <button type="button" className="action-icon" data-action={tone} disabled={disabled} onClick={onClick} title={label} aria-label={label}>
      {children}
    </button>
  );
}

/** Actions d'une ligne de la liste des propositions (tableau et liste repliée). */
export function ProposalRowActions({ proposal, compact = false, archiving = false, ...on }: Props) {
  const { t } = useTranslation();
  const size = compact ? 18 : 20;
  const archived = !!proposal.archived_at;
  const open = !archived && proposal.status !== 'Accepted';
  return (
    <div className={compact ? 'flex flex-wrap justify-end gap-2 [&>button]:!min-w-11 [&>button]:!min-h-11' : 'flex items-center justify-end gap-2'}>
      <ActionIcon tone="relancer" label={t('proposal_fu_title')} onClick={on.onFollowUp}><IconPhoneCall size={size} /></ActionIcon>
      <ActionIcon tone="modifier" label={t('prop_a_edit')} disabled={archived} onClick={on.onEdit}><IconEdit size={size} /></ActionIcon>
      {!compact && <ActionIcon tone="exporter" label={t('prop_a_export_xml')} onClick={on.onExport}><IconFileText size={size} /></ActionIcon>}
      <ActionIcon tone="envoyer" label={t('proposals_send_to_client')} disabled={archived} onClick={on.onSend}><IconSend size={size} /></ActionIcon>
      {open && <ActionIcon tone="accepter" label={t('prop_a_accept_create')} onClick={on.onAccept}><IconCircleCheck size={size} /></ActionIcon>}
      {canArchiveProposal(proposal) && <ActionIcon tone="archiver" label={t('prop_a_archive')} disabled={archiving} onClick={on.onArchive}><IconArchive size={size} /></ActionIcon>}
      {open && !compact && (
        <ActionIcon tone="refuser" label={proposal.status === 'Draft' ? t('prop_a_delete_draft') : t('prop_a_reject')} onClick={on.onReject}><IconX size={size} /></ActionIcon>
      )}
    </div>
  );
}
