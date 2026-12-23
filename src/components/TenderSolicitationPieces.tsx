// Pièces du DCE jointes aux demandes de collaboration (onglet Partenaires d'un appel d'offres) :
// RC et autres pièces déjà déposées dans l'onglet Documents, à cocher, et lien du DCE dans le message.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle, IconLoader2 } from '@tabler/icons-react';
import { fetchAttachableDocuments } from '../lib/emailAttachments';
import { estReglementConsultation, piecesDuDce, selectionParDefaut, type PieceDce } from '../lib/tenderSolicitationMail';
import { normalizeWebLink } from '../../shared/webLink';

export interface ChoixDce {
  /** Faux tant que la liste des pièces n'est pas lue : l'envoi attend. */
  pret: boolean;
  pieces: PieceDce[];
  lien: string | null;
}

export const CHOIX_DCE_INITIAL: ChoixDce = { pret: false, pieces: [], lien: null };

const taille = (octets?: number | null) => !octets ? '' : octets < 1024 * 1024
  ? `${Math.max(1, Math.round(octets / 1024))} Ko` : `${(octets / (1024 * 1024)).toFixed(1).replace('.', ',')} Mo`;

export function TenderSolicitationPieces({ tenderId, dceUrl, onChange }: {
  tenderId: string;
  dceUrl?: string | null;
  onChange: (choix: ChoixDce) => void;
}) {
  const { t } = useTranslation();
  const [pieces, setPieces] = useState<PieceDce[] | null>(null);
  const [echec, setEchec] = useState(false);
  const [coches, setCoches] = useState<ReadonlySet<string>>(new Set());
  const [avecLien, setAvecLien] = useState(true);
  const url = normalizeWebLink(dceUrl);

  const demande = useRef(0);
  const charger = useCallback(async () => {
    const numero = ++demande.current;
    setPieces(null);
    setEchec(false);
    try {
      const lues = piecesDuDce(await fetchAttachableDocuments({ resource_type: 'tenders', resource_id: tenderId }));
      if (numero !== demande.current) return;
      setCoches(new Set(selectionParDefaut(lues)));
      setPieces(lues);
    } catch (err) {
      if (numero !== demande.current) return;
      console.error('Lecture des pièces du DCE impossible :', err);
      setEchec(true);
    }
  }, [tenderId]);
  useEffect(() => { void charger(); return () => { demande.current++; }; }, [charger]);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    onChangeRef.current({
      pret: pieces !== null || echec,
      pieces: (pieces ?? []).filter(p => coches.has(p.id)),
      lien: avecLien ? url : null,
    });
  }, [pieces, echec, coches, avecLien, url]);

  const basculer = (id: string) => setCoches(prev => {
    const suivant = new Set(prev);
    if (!suivant.delete(id)) suivant.add(id);
    return suivant;
  });
  const rc = (pieces ?? []).filter(p => estReglementConsultation(p.name));

  return (
    <fieldset className="space-y-2 min-w-0">
      <legend className="block text-xs font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_sol_dce_title')}</legend>

      {pieces === null && !echec && (
        <p className="text-xs flex items-center gap-1.5" style={{ color: 'var(--tblr-muted)' }}><IconLoader2 size={13} className="animate-spin" /> {t('loading')}</p>
      )}
      {echec && (
        <div role="alert" className="flex items-center gap-2 flex-wrap text-xs" style={{ color: 'var(--tblr-danger)' }}>
          <IconAlertTriangle size={13} /> {t('tender_sol_dce_load_error')}
          <button type="button" onClick={() => void charger()} className="btn btn-secondary">{t('tender_sol_dce_retry')}</button>
        </div>
      )}
      {pieces?.length === 0 && <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('tender_sol_dce_empty')}</p>}

      {!!pieces?.length && (
        <>
          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" className="btn btn-secondary" onClick={() => setCoches(new Set(pieces.map(p => p.id)))}>{t('tender_sol_dce_all')}</button>
            {rc.length > 0 && <button type="button" className="btn btn-secondary" onClick={() => setCoches(new Set(rc.map(p => p.id)))}>{t('tender_sol_dce_rc_only')}</button>}
            <button type="button" className="btn btn-secondary" onClick={() => setCoches(new Set())}>{t('tender_sol_dce_none')}</button>
          </div>
          <ul className="rounded-lg max-h-56 overflow-y-auto" style={{ border: '1px solid var(--tblr-border)' }}>
            {pieces.map(p => (
              <li key={p.id}>
                <label className="flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer" style={{ color: 'var(--tblr-text)' }}>
                  <input type="checkbox" checked={coches.has(p.id)} onChange={() => basculer(p.id)} />
                  <span className="flex-1 min-w-0 truncate" title={p.name}>{p.name}</span>
                  {estReglementConsultation(p.name) && <span className="text-xs font-bold shrink-0">RC</span>}
                  <span className="text-xs shrink-0 tabular-nums" style={{ color: 'var(--tblr-muted)' }}>{taille(p.size_bytes)}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}

      {url && (
        <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--tblr-text)' }}>
          <input type="checkbox" checked={avecLien} onChange={e => setAvecLien(e.target.checked)} />
          <span className="min-w-0 truncate" title={url}>{t('tender_sol_dce_link', { host: new URL(url).hostname })}</span>
        </label>
      )}
    </fieldset>
  );
}
