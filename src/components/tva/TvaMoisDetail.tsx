// Détail d'un mois : chiffres à reporter sur la CA3, honoraires et achats.
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconEdit, IconLock, IconLockOpen, IconPlus, IconTrash } from '@tabler/icons-react';
import { formatCurrency } from '../../lib/utils';
import { chiffresDuMois, ligneCa3, tvaDeductible, type AchatTva, type LigneCollectee, type MoisTva, type RegimeTva } from '../../lib/tvaMensuelle';
import { TvaAide, type SujetTva } from './TvaAide';
import { nomMois } from '../../lib/tvaExport';

export const eurosEntiers = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} €`;
export const jour = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');
const filet = { borderTop: '1px solid var(--tblr-border)' };
const muet = { color: 'var(--tblr-muted)' };

function Bloc({ titre, aide, action, children }: { titre: string; aide: SujetTva; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card min-w-0">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-1.5"><h2 className="subheader">{titre}</h2><TvaAide sujet={aide} /></div>{action}</div>
      {children}
    </section>
  );
}

export interface ActionsMois {
  declarer: (remboursement: number) => void;
  rouvrir: () => void;
  modifierEncaissement: (l: LigneCollectee) => void;
  supprimerEncaissement: (l: LigneCollectee) => void;
  ajouterAchat: () => void;
  modifierAchat: (a: AchatTva) => void;
  supprimerAchat: (a: AchatTva) => void;
}

export function TvaMoisDetail({ mois, regime, termine, actions }: { mois: MoisTva; regime: RegimeTva; termine: boolean; actions: ActionsMois }) {
  const { t } = useTranslation();
  const [remboursement, setRemboursement] = useState('');
  const c = chiffresDuMois(mois);
  const lignes: { ligne: string; libelle: string; base?: number; taxe: number | null; fort?: boolean }[] = [
    ...c.collectee.map(x => x.taux
      ? { ligne: ligneCa3(x.taux) ?? '', libelle: t('tva_ventes_taux', { taux: x.taux.toLocaleString('fr-FR') }), base: x.base, taxe: x.tva }
      : { ligne: '', libelle: t('tva_ventes_zero'), base: x.base, taxe: null }),
    { ligne: '16', libelle: t('tva_brute'), taxe: c.brute, fort: true },
    { ligne: '19', libelle: t('tva_immobilisations'), taxe: c.deductibleImmobilisations },
    { ligne: '20', libelle: t('tva_biens_services'), taxe: c.deductibleBiens },
    { ligne: '22', libelle: t('tva_credit_report_ligne'), taxe: c.creditAnterieur },
    ...(c.credit > 0 ? [
      { ligne: '25', libelle: t('tva_credit_mois'), taxe: c.credit, fort: true },
      ...(c.remboursement ? [{ ligne: '26', libelle: t('tva_remboursement'), taxe: c.remboursement }] : []),
      { ligne: '27', libelle: t('tva_credit_a_reporter'), taxe: c.creditReporte },
    ] : [{ ligne: '28', libelle: t('tva_nette_due'), taxe: c.aPayer, fort: true }]),
  ];
  return (
    <div className="min-w-0 space-y-4">
      <Bloc titre={`${t('tva_a_reporter')} · ${nomMois(mois.mois)}`} aide="declaration">
        {mois.ecart && (
          <p role="status" className="mb-3 text-sm" style={{ color: 'var(--tblr-warning-ink)' }}>
            {t('tva_ecart_message', { montant: mois.calcul.credit > 0 ? `${t('tva_credit')} ${eurosEntiers(mois.calcul.credit)}` : eurosEntiers(mois.calcul.aPayer) })}
          </p>
        )}
        <table className="w-full text-sm">
          <thead><tr style={{ background: 'var(--tblr-surface-2)' }}>
            <th scope="col" className="p-2 text-left">{t('tva_ligne')}</th><th scope="col" className="p-2 text-left">{t('tva_libelle')}</th>
            <th scope="col" className="p-2 text-right">{t('tva_base')}</th><th scope="col" className="p-2 text-right">{t('tva_taxe')}</th>
          </tr></thead>
          <tbody>{lignes.map((l, i) => (
            <tr key={i} style={{ ...filet, fontWeight: l.fort ? 600 : undefined }}>
              <td className="p-2 tabular-nums" style={muet}>{l.ligne}</td><td className="p-2">{l.libelle}</td>
              <td className="whitespace-nowrap p-2 text-right tabular-nums">{l.base === undefined ? '' : eurosEntiers(l.base)}</td>
              <td className="whitespace-nowrap p-2 text-right tabular-nums">{l.taxe === null ? '' : eurosEntiers(l.taxe)}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="mt-2 text-xs" style={muet}>{t('tva_arrondi_aide')}</p>
        {mois.declaration ? (
          <button type="button" className="btn btn-secondary mt-3" onClick={actions.rouvrir}><IconLockOpen size={16} /> {t('tva_rouvrir')}</button>
        ) : termine && (
          <div className="mt-3 flex flex-wrap items-end gap-3">
            {c.credit > 0 && (
              <label className="text-sm">{t('tva_remboursement')}
                <input inputMode="numeric" className="tblr-input ml-2 w-28" value={remboursement} onChange={e => setRemboursement(e.target.value.replace(/\D/g, ''))} />
              </label>
            )}
            <button type="button" className="btn btn-primary" onClick={() => actions.declarer(Number(remboursement) || 0)}><IconLock size={16} /> {t('tva_marquer')}</button>
          </div>
        )}
      </Bloc>

      <Bloc titre={t(regime === 'debits' ? 'tva_factures_mois' : 'tva_encaissements')} aide={regime === 'debits' ? 'factures' : 'encaissements'}>
        {!mois.collectee.length && <p className="text-sm" style={muet}>{t('tva_aucun_encaissement')}</p>}
        <ul>{mois.collectee.map((l, i) => (
          <li key={l.encaissement_id ?? `${l.invoice_id}-${i}`} className="flex items-center gap-3 py-2 text-sm" style={i ? filet : undefined}>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{l.numero} <span className="font-normal" style={muet}>· {jour(l.date)}</span></p>
              <p className="truncate text-xs" style={muet}>{l.affaire}</p>
            </div>
            <div className="shrink-0 text-right tabular-nums">
              <p>{formatCurrency(l.tranches.reduce((s, x) => s + x.tva, 0))}</p>
              <p className="text-xs" style={muet}>{t('tva_ttc')} {formatCurrency(l.ttc)}</p>
            </div>
            {l.encaissement_id && <div className="flex shrink-0">
              <button type="button" className="btn btn-ghost p-2" onClick={() => actions.modifierEncaissement(l)} aria-label={`${t('tva_modifier')} ${l.numero}`}><IconEdit size={16} /></button>
              <button type="button" className="btn btn-ghost p-2" onClick={() => actions.supprimerEncaissement(l)} aria-label={`${t('tva_supprimer')} ${l.numero}`}><IconTrash size={16} /></button>
            </div>}
          </li>
        ))}</ul>
      </Bloc>

      <Bloc titre={t('tva_achats')} aide="achats" action={<button type="button" className="btn btn-secondary" onClick={actions.ajouterAchat}><IconPlus size={16} /> {t('tva_ajouter_achat')}</button>}>
        {!mois.achats.length && <p className="text-sm" style={muet}>{t('tva_aucun_achat')}</p>}
        <ul>{mois.achats.map((a, i) => {
          const nom = a.fournisseur || a.libelle || a.categorie || t('tva_achats');
          return (
            <li key={a.id} className="flex items-center gap-3 py-2 text-sm" style={i ? filet : undefined}>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{nom} <span className="font-normal" style={muet}>· {jour(a.date_piece)}</span></p>
                <p className="truncate text-xs" style={muet}>{[a.libelle !== nom && a.libelle, a.categorie, a.immobilisation && t('tva_immobilisation'), a.source === 'zoho_expense' && t('tva_zoho_titre')].filter(Boolean).join(' · ')}</p>
              </div>
              <div className="shrink-0 text-right tabular-nums">
                <p>{formatCurrency(tvaDeductible(a))}</p>
                <p className="text-xs" style={muet}>{a.taux_deduction < 100 ? `${a.taux_deduction} % / ${formatCurrency(a.montant_tva)}` : `HT ${formatCurrency(a.montant_ht)}`}</p>
              </div>
              <div className="flex shrink-0">
                <button type="button" className="btn btn-ghost p-2" onClick={() => actions.modifierAchat(a)} aria-label={`${t('tva_modifier')} ${nom}`}><IconEdit size={16} /></button>
                {a.source !== 'zoho_expense' && <button type="button" className="btn btn-ghost p-2" onClick={() => actions.supprimerAchat(a)} aria-label={`${t('tva_supprimer')} ${nom}`}><IconTrash size={16} /></button>}
              </div>
            </li>
          );
        })}</ul>
      </Bloc>
    </div>
  );
}
