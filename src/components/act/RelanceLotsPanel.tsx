import { useMemo, useState } from 'react';
import { IconMail } from '@tabler/icons-react';
import MailComposeModal from '../MailComposeModal';
import { useMailAccounts } from '../../hooks/useMailAccounts';
import { construireRecapitulatif, LIBELLES_STATUT_LOT, type EntreeRecapitulatif } from '../../lib/actRecapitulatif';
import { construireBrouillonRelance, lotsARelancer, type EntrepriseRelance, type DestinataireRelance, type LotARelancer } from '../../lib/actRelance';
import type { TitulaireListing } from '../../lib/accordCadreTitulaires';

interface Props {
  projectName: string;
  donnees: EntreeRecapitulatif;
  /** Listing de l'accord-cadre ; null tant qu'il n'est pas lu ou s'il est illisible (aucune relance proposée). */
  listing: TitulaireListing[] | null;
  secteur?: string | null;
  entreprises: EntrepriseRelance[];
}

/**
 * Relance des lots infructueux (ACT, F8). Pour chaque lot non attribué, les titulaires de l'accord-cadre sont listés ;
 * « Préparer la relance » ouvre un brouillon de message à relire. AUCUN envoi automatique : rien ne part sans le bouton
 * d'envoi de la fenêtre de message, qui laisse le choix et la modification des destinataires.
 */
export default function RelanceLotsPanel({ projectName, donnees, listing, secteur, entreprises }: Props) {
  const { accounts, loading } = useMailAccounts();
  const [brouillon, setBrouillon] = useState<{ lot: LotARelancer; dest: DestinataireRelance } | null>(null);

  const lots = useMemo(() => {
    if (!listing?.length) return [];
    const numeros = new Map(donnees.lots.map(l => [l.id, l.lot_number]));
    return lotsARelancer({
      lignes: construireRecapitulatif(donnees).lignes, listing, entreprises, secteur,
      numeroDuLot: id => String(numeros.get(id) ?? ''),
    });
  }, [donnees, listing, entreprises, secteur]);

  if (!lots.length) return null;

  return (
    <section className="card p-4 space-y-3" aria-label="Relance des lots infructueux">
      <div>
        <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>Relance des lots non attribués</h3>
        <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>
          Titulaires de l’accord-cadre à solliciter de nouveau. Le brouillon se prépare et se relit : aucun message ne part sans votre envoi.
        </p>
      </div>
      {lots.map(l => (
        <div key={l.lotId} className="space-y-1">
          <p className="text-xs font-bold" style={{ color: 'var(--tblr-text)' }}>
            {l.lot} <span className="font-normal" style={{ color: 'var(--tblr-muted)' }}>({LIBELLES_STATUT_LOT[l.statut]})</span>
          </p>
          {l.destinataires.length === 0 && (
            <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>Aucun titulaire de ce lot dans le listing de l’accord-cadre.</p>
          )}
          <ul className="space-y-1">
            {l.destinataires.map(d => (
              <li key={d.siret || d.nom} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="min-w-0 break-words" style={{ color: 'var(--tblr-text)' }}>
                  {d.nom}
                  {d.aRepondu && <span style={{ color: 'var(--tblr-muted)' }}> · a déjà remis une offre</span>}
                  {!d.emails.length && <span style={{ color: 'var(--tblr-muted)' }}> · adresse à choisir dans les contacts</span>}
                </span>
                <button type="button" className="btn btn-sm min-h-11 shrink-0" disabled={loading} onClick={() => setBrouillon({ lot: l, dest: d })}>
                  <IconMail size={14} /> Préparer la relance
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {brouillon && !loading && (() => {
        const b = construireBrouillonRelance({ projectName, lot: brouillon.lot.lot, statut: brouillon.lot.statut });
        return (
          <MailComposeModal
            accounts={accounts}
            initial={{ to: brouillon.dest.emails.join(', '), subject: b.objet, body: b.corps }}
            onSent={() => setBrouillon(null)}
            onClose={() => setBrouillon(null)}
          />
        );
      })()}
    </section>
  );
}
