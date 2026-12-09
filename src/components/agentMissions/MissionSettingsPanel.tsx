// Réglages d'autonomie du cabinet, repliés derrière un résumé d'une ligne.
import { useState } from 'react';
import { IconAdjustmentsHorizontal, IconChevronDown } from '@tabler/icons-react';

export interface MissionPreferences { enabled: boolean; capture_mail: boolean; capture_mail_review: boolean }

const ITEMS: Array<{ key: keyof MissionPreferences; label: string; short: string; detail: string }> = [
  { key: 'enabled', label: 'Traitement autonome des missions', short: 'Autonomie',
    detail: 'Les agents analysent les sources sans agir à votre place.' },
  { key: 'capture_mail', label: 'Analyser les mails transférés à un agent', short: 'Mails transférés',
    detail: 'Requiert une boîte de réception configurée.' },
  { key: 'capture_mail_review', label: 'Créer des missions depuis les revues de mails', short: 'Revues de mails',
    detail: 'Ne modifie pas la programmation des revues existantes.' },
];

type Props = {
  preferences: MissionPreferences;
  busy: boolean;
  onToggle: (key: keyof MissionPreferences, value: boolean) => void;
};

export function MissionSettingsPanel({ preferences, busy, onToggle }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ borderTop: '1px solid var(--tblr-border)', borderBottom: '1px solid var(--tblr-border)' }}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 py-2 text-left">
        <span className="inline-flex items-center gap-1.5 text-[0.8125rem] font-medium" style={{ color: 'var(--tblr-text)' }}>
          <IconAdjustmentsHorizontal size={16} aria-hidden /> Autonomie du cabinet
        </span>
        {ITEMS.map(item => (
          <span key={item.key} className="text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>
            {item.short} : <span style={{ color: 'var(--tblr-text)' }}>{preferences[item.key] ? 'oui' : 'non'}</span>
          </span>
        ))}
        <IconChevronDown size={16} aria-hidden className="ml-auto"
          style={{ color: 'var(--tblr-muted)', transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .15s' }} />
      </button>
      {open && (
        <div className="space-y-2 pb-3">
          {ITEMS.map(item => (
            <label key={item.key} className="flex cursor-pointer items-start gap-3 text-[0.8125rem]">
              <input type="checkbox" className="mt-0.5" checked={preferences[item.key]} disabled={busy}
                onChange={e => onToggle(item.key, e.target.checked)} />
              <span>
                <span className="font-medium" style={{ color: 'var(--tblr-text)' }}>{item.label}</span>
                <span className="block text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>{item.detail}</span>
              </span>
            </label>
          ))}
          <p className="text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>
            Aucune tâche n'est créée sans votre validation. L'analyse d'un document déposé nécessite toujours votre accord explicite.
          </p>
        </div>
      )}
    </div>
  );
}
