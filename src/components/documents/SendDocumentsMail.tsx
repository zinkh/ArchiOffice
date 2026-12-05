import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconX } from '@tabler/icons-react';
import MailComposeModal, { type MailSentInfo } from '../MailComposeModal';
import { useMailAccounts } from '../../hooks/useMailAccounts';
import { documentToFile } from '../../lib/emailAttachments';
import { recordMailDiffusions } from '../../lib/documentMailDiffusion';
import type { Document } from '../../types';

const muted = { color: 'var(--tblr-muted)' } as const;

/**
 * Envoi par mail de plusieurs documents de la GED : chaque document est téléchargé puis joint d'office
 * à la fenêtre de rédaction habituelle (compte d'envoi, destinataires depuis les contacts, limite de taille).
 * Une fois le message parti, l'envoi est consigné dans l'historique de diffusion de chaque document,
 * le même que celui du bouton « Diffuser ».
 */
export function SendDocumentsMail({ docs, projectName, onClose, onSent }: {
  docs: Document[];
  projectName?: string;
  onClose: () => void;
  onSent?: () => void;
}) {
  const { t } = useTranslation();
  const { accounts, loading } = useMailAccounts();
  const [files, setFiles] = useState<File[] | null>(null);
  const [done, setDone] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    (async () => {
      const out: File[] = [];
      for (const d of docs) {
        try { out.push(await documentToFile(d)); }
        catch (e: any) {
          if (current) setError(t('ged_mail_prepare_error', { name: d.name, error: e?.message || '' }) as string);
          return;
        }
        if (!current) return;
        setDone(out.length);
      }
      if (current) setFiles(out);
    })();
    return () => { current = false; };
    // Les documents sont figés à l'ouverture de la fenêtre.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (files && !loading) {
    const base = t('ged_mail_subject', { count: docs.length, name: docs[0]?.name || '' }) as string;
    const subject = projectName ? t('ged_mail_subject_project', { project: projectName, subject: base }) as string : base;
    const list = docs.map(d => `- ${d.name}${d.indice ? ` (ind. ${d.indice})` : ''}`).join('\n');
    return (
      <MailComposeModal
        accounts={accounts}
        title={t('ged_mail_title') as string}
        initial={{ subject, body: t('ged_mail_body', { list }) as string }}
        initialFiles={files}
        onSent={(envoi: MailSentInfo) => {
          void recordMailDiffusions(docs.map(d => d.id), envoi, t('ged_mail_diffusion_note', { subject: envoi.subject }) as string)
            .finally(() => onSent?.());
        }}
        onClose={onClose}
      />
    );
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" role="dialog" aria-modal="true" aria-label={t('ged_mail_title') as string}>
      <div className="p-5 rounded-lg w-full max-w-md" style={{ background: 'var(--tblr-surface)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}>
        <div className="flex justify-between items-center mb-3">
          <h2 className="text-base font-bold">{t('ged_mail_title')}</h2>
          <button type="button" onClick={onClose} aria-label={t('btn_close') as string} className="p-2 rounded-lg" style={muted}><IconX size={18} /></button>
        </div>
        {error
          ? <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{error}</p>
          : <p role="status" className="text-sm" style={muted}>{t('ged_mail_preparing', { done, total: docs.length })}</p>}
      </div>
    </div>
  );
}
