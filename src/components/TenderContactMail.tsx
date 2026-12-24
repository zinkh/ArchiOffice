import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconMail } from '@tabler/icons-react';
import { contactEmailInText, normalizeContactEmail } from '../../shared/contactEmail';
import { useMailAccounts } from '../hooks/useMailAccounts';
import type { Tender } from '../types';
import MailComposeModal from './MailComposeModal';

interface Props {
  tender: Pick<Tender, 'title' | 'description' | 'contact_email'>;
}

function ContactMailWindow({ to, title, onClose }: { to: string; title: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { accounts, loading } = useMailAccounts();
  if (loading) return null;
  return (
    <MailComposeModal
      accounts={accounts}
      title={t('tender_contact_mail') as string}
      initial={{
        to,
        subject: t('tender_contact_mail_subject', { title }) as string,
        body: t('tender_contact_mail_body', { title }) as string,
      }}
      onClose={onClose}
    />
  );
}

/** Bouton « Écrire au contact » : l'adresse vient de l'avis, à défaut du texte de l'annonce, sinon elle se choisit dans la fenêtre. */
export function TenderContactMail({ tender }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const email = normalizeContactEmail(tender.contact_email) ?? contactEmailInText(tender.description);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn btn-secondary" title={email ?? t('tender_contact_mail_none') as string}>
        <IconMail size={16} /> {t('tender_contact_mail')}
      </button>
      {open && <ContactMailWindow to={email ?? ''} title={tender.title.replace(/\s+/g, ' ').trim()} onClose={() => setOpen(false)} />}
    </>
  );
}
