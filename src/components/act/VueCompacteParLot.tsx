// Vue compacte des pièces reçues, rangées automatiquement lot par lot (voir `src/lib/depotsParLot.ts`).
// Une ligne par pièce ; le détail et les gestes restent dans l'aperçu de la pièce.
import type { ReactNode } from 'react';
import { IconSparkles } from '@tabler/icons-react';
import type { GroupeLot, OrigineLot } from '../../lib/depotsParLot';

const ORIGINE: Record<OrigineLot, string | null> = {
  declare: null,
  nom_fichier: 'lot reconnu d’après le nom du fichier',
  entreprise: 'lot unique de l’entreprise',
  aucune: null,
};

export default function VueCompacteParLot<T>({ groupes, cle, ligne }: {
  groupes: GroupeLot<T>[];
  cle: (piece: T) => string;
  /** Contenu d'une ligne : entreprise, fichier, état, gestes. */
  ligne: (piece: T) => ReactNode;
}) {
  return (
    <div className="divide-y divide-[var(--tblr-border)]">
      {groupes.map(g => (
        <div key={g.lotId ?? 'sans-lot'} className="px-4 py-2.5">
          <h4 className="text-xs font-bold flex items-center gap-2" style={{ color: 'var(--tblr-text)' }}>
            {g.lot ? `Lot ${g.lot.lot_number} : ${g.lot.lot_title}` : 'Lot non précisé'}
            <span className="font-normal" style={{ color: 'var(--tblr-muted)' }}>{g.lignes.length} pièce{g.lignes.length > 1 ? 's' : ''}</span>
          </h4>
          <ul className="mt-1.5 space-y-1">
            {g.lignes.map(({ piece, origine }) => (
              <li key={cle(piece)} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs rounded-md px-2 py-1" style={{ background: 'var(--tblr-surface-2)' }}>
                {ligne(piece)}
                {ORIGINE[origine] && (
                  <span className="inline-flex items-center gap-1 text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }} title={ORIGINE[origine]!}>
                    <IconSparkles size={11} /> auto
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
