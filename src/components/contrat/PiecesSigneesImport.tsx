import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCircleCheck, IconTrash, IconUpload } from '@tabler/icons-react';
import { postForm } from '../ResourceAttachments';
import { CATEGORIE_PIECES_MARCHE, PIECES_MARCHE, devinerPiece, nomDocumentPiece, type PieceMarche } from '../../lib/piecesMarche';

interface Ligne { id: string; file: File; type: PieceMarche; etat: 'a_envoyer' | 'envoyee' | 'erreur'; erreur?: string }

/**
 * Import des pièces signées par le maître d'ouvrage (acte d'engagement, CCAP, CCTP, autres)
 * dans les documents de l'affaire. Une pièce refusée reste dans la liste, les autres sont gardées.
 */
export function PiecesSigneesImport({ projectId, onBusyChange, onImported }: {
  projectId: string;
  onBusyChange?: (busy: boolean) => void;
  onImported?: (nombre: number) => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [lignes, setLignes] = useState<Ligne[]>([]);
  const [envoi, setEnvoi] = useState(false);
  const [survol, setSurvol] = useState(false);

  const ajouter = (files: FileList | null) => {
    if (!files?.length) return;
    setLignes(prev => [...prev, ...Array.from(files).map((file): Ligne => ({
      id: crypto.randomUUID(), file, type: devinerPiece(file.name), etat: 'a_envoyer',
    }))]);
  };
  const modifier = (id: string, patch: Partial<Ligne>) =>
    setLignes(prev => prev.map(l => (l.id === id ? { ...l, ...patch } : l)));

  const aEnvoyer = lignes.filter(l => l.etat !== 'envoyee');

  const importer = async () => {
    setEnvoi(true);
    onBusyChange?.(true);
    let reussies = 0;
    for (const ligne of aEnvoyer) {
      const form = new FormData();
      form.append('file', ligne.file);
      form.append('project_id', projectId);
      form.append('name', nomDocumentPiece(ligne.file.name, ligne.type));
      form.append('category', CATEGORIE_PIECES_MARCHE);
      form.append('doc_type', 'Contrat');
      form.append('description', `${t(`marche_piece_${ligne.type}`)}, ${t('marche_piece_signee')}`);
      try {
        await postForm('/api/documents', form);
        modifier(ligne.id, { etat: 'envoyee', erreur: undefined });
        reussies += 1;
      } catch (e) {
        modifier(ligne.id, { etat: 'erreur', erreur: e instanceof Error ? e.message : t('marche_import_error') });
      }
    }
    setEnvoi(false);
    onBusyChange?.(false);
    if (reussies > 0) onImported?.(reussies);
  };

  return (
    <div className="space-y-3">
      <label
        htmlFor={inputId}
        onDragOver={e => { e.preventDefault(); setSurvol(true); }}
        onDragLeave={() => setSurvol(false)}
        onDrop={e => { e.preventDefault(); setSurvol(false); if (!envoi) ajouter(e.dataTransfer.files); }}
        className="flex flex-col items-center gap-1 p-5 rounded-lg text-center cursor-pointer focus-within:ring-2 focus-within:ring-[var(--tblr-primary)]"
        style={{ border: `1px dashed ${survol ? 'var(--tblr-primary)' : 'var(--tblr-border)'}`, background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)' }}
      >
        <IconUpload size={20} aria-hidden="true" style={{ color: 'var(--tblr-muted)' }} />
        <span className="text-sm font-medium">{t('marche_import_drop')}</span>
        <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('marche_import_types')}</span>
        <input ref={inputRef} id={inputId} type="file" multiple disabled={envoi} className="sr-only"
          onChange={e => { ajouter(e.target.files); e.target.value = ''; }} />
      </label>

      {lignes.length > 0 && (
        <ul className="rounded-lg" style={{ border: '1px solid var(--tblr-border)' }}>
          {lignes.map((l, i) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2 px-3 py-2" style={i ? { borderTop: '1px solid var(--tblr-border)' } : undefined}>
              <div className="min-w-0 flex-1 basis-48">
                <p className="text-sm truncate" style={{ color: 'var(--tblr-text)' }} title={l.file.name}>{l.file.name}</p>
                {l.erreur && <p role="alert" className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{l.erreur}</p>}
              </div>
              {l.etat === 'envoyee' ? (
                <span className="flex items-center gap-1 text-xs font-medium" style={{ color: 'var(--tblr-success)' }}>
                  <IconCircleCheck size={16} aria-hidden="true" />{t('marche_import_done')}
                </span>
              ) : (
                <>
                  <select className="tblr-input" style={{ width: 'auto' }} disabled={envoi} value={l.type}
                    aria-label={t('marche_import_type_of', { name: l.file.name })}
                    onChange={e => modifier(l.id, { type: e.target.value as PieceMarche })}>
                    {PIECES_MARCHE.map(p => <option key={p} value={p}>{t(`marche_piece_${p}`)}</option>)}
                  </select>
                  <button type="button" className="btn btn-ghost p-2" disabled={envoi}
                    aria-label={t('marche_import_remove', { name: l.file.name })}
                    onClick={() => setLignes(prev => prev.filter(x => x.id !== l.id))}>
                    <IconTrash size={16} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {aEnvoyer.length > 0 && (
        <button type="button" className="btn btn-primary" disabled={envoi} onClick={importer}>
          {envoi ? t('marche_import_sending') : t('marche_import_submit', { count: aEnvoyer.length })}
        </button>
      )}
    </div>
  );
}
