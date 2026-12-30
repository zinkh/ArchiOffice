// TVA à verser, mois par mois (atelier de facturation). Calcul : src/lib/tvaMensuelle.ts.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnimatePresence } from 'motion/react';
import { IconArrowLeft, IconChevronLeft, IconChevronRight, IconFileSpreadsheet, IconSettings } from '@tabler/icons-react';
import { StatTile } from '../components/ui/StatTile';
import { useConfirmDialog } from '../components/ui/ConfirmDialog';
import { AchatDialog, EncaissementDialog, ReglagesTvaDialog, type CibleEncaissement } from '../components/tva/TvaDialogs';
import { eurosEntiers, TvaMoisDetail } from '../components/tva/TvaMoisDetail';
import { TvaAide, type SujetTva } from '../components/tva/TvaAide';
import { ZohoExpenseCard } from '../components/tva/ZohoExpenseCard';
import { ajouterMois, chiffresDuMois, type AchatTva, type MoisTva } from '../lib/tvaMensuelle';
import { declarerMois, lireTva, rouvrirMois, supprimerLigneTva, type VueTva } from '../lib/tvaApi';
import { exporterTva, nomMois } from '../lib/tvaExport';
import { formatCurrency } from '../lib/utils';
import { useUser } from '../UserContext';

const moisCourant = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const muet = { color: 'var(--tblr-muted)' };
const filet = { borderTop: '1px solid var(--tblr-border)' };
const ALERTES_VISIBLES = 5;

type Fenetre = { type: 'reglages' } | { type: 'encaissement'; cible: CibleEncaissement } | { type: 'achat'; achat: AchatTva | null } | null;

export default function TvaMensuelle() {
  const { t } = useTranslation();
  const { currentUser } = useUser();
  const admin = currentUser?.system_role === 'admin';
  const { confirm, dialog } = useConfirmDialog();
  const [searchParams, setSearchParams] = useSearchParams();
  // Le mois à déclarer est le mois écoulé : c'est lui qu'on ouvre d'abord.
  const [choisi, setChoisi] = useState(() => ajouterMois(moisCourant(), -1));
  const annee = Number(choisi.slice(0, 4));
  const [vue, setVue] = useState<VueTva | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [fenetre, setFenetre] = useState<Fenetre>(null);
  const [toutes, setToutes] = useState(false);
  const demande = useRef(0);

  const charger = useCallback(async () => {
    const n = ++demande.current;
    setErreur(null);
    try {
      const v = await lireTva(annee);
      if (n === demande.current) setVue(v);
    } catch (e: any) {
      if (n === demande.current) { setVue(null); setErreur(e?.message || t('tva_erreur_lecture')); }
    }
  }, [annee, t]);
  useEffect(() => { void charger(); }, [charger]);

  // Retour de l'écran de consentement Zoho.
  useEffect(() => {
    const refus = searchParams.get('zoho_error');
    if (!refus && searchParams.get('zoho_connected') !== '1') return;
    setMessage(refus ? t('tva_zoho_refus', { code: refus }) : t('tva_zoho_ok'));
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams, t]);

  const agir = async (action: () => Promise<unknown>) => {
    setMessage(null);
    try { await action(); await charger(); } catch (e: any) { setMessage(e?.message || t('tva_echec')); }
  };
  const confirmer = (title: string, message?: string, danger = false) =>
    confirm({ title, message, confirmLabel: danger ? t('tva_supprimer') : title.replace(/ \?$|\?$/, ''), cancelLabel: t('tva_annuler'), ...(danger ? { tone: 'danger' as const } : {}) });

  const avecAide = (texte: string, sujet: SujetTva) => <span className="inline-flex items-start gap-1.5">{texte}<TvaAide sujet={sujet} /></span>;

  const courant = moisCourant();
  const pret = vue?.annee === annee ? vue : null;
  const mois = pret?.mois.find(m => m.mois === choisi) ?? null;
  const chiffres = mois ? chiffresDuMois(mois) : null;
  const statut = (m: MoisTva) => m.ecart ? t('tva_ecart') : m.declaration ? t('tva_declaree') : m.mois < courant ? t('tva_a_declarer') : m.mois === courant ? t('tva_en_cours') : t('tva_a_venir');
  const couleurStatut = (m: MoisTva) => m.ecart ? 'var(--tblr-warning-ink)' : m.declaration ? 'var(--tblr-success)' : 'var(--tblr-muted)';
  const fermer = () => setFenetre(null);
  const termine = () => { setFenetre(null); setMessage(null); void charger(); };
  const alertes = pret?.alertes ?? [];

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <Link to="/invoices" className="inline-flex items-center gap-1 text-sm" style={{ color: 'var(--tblr-primary)' }}><IconArrowLeft size={16} /> {t('tva_retour')}</Link>
          <h1 className="text-lg font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('tva_titre')}</h1>
          <p className="text-sm" style={muet}>{t(pret?.reglages.regime === 'debits' ? 'tva_sous_titre_debits' : 'tva_sous_titre_encaissements')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center">
            <button type="button" className="btn btn-ghost p-2" aria-label={t('tva_annee_prec')} onClick={() => setChoisi(ajouterMois(choisi, -12))}><IconChevronLeft size={18} /></button>
            <span className="px-1 font-semibold tabular-nums">{annee}</span>
            <button type="button" className="btn btn-ghost p-2" aria-label={t('tva_annee_suiv')} onClick={() => setChoisi(ajouterMois(choisi, 12))}><IconChevronRight size={18} /></button>
          </div>
          <button type="button" className="btn btn-secondary" disabled={!pret?.mois.length} onClick={() => pret && agir(() => exporterTva(annee, pret.mois, pret.reglages.regime))}><IconFileSpreadsheet size={16} /> {t('tva_exporter')}</button>
          {admin && <button type="button" className="btn btn-secondary" disabled={!pret} onClick={() => setFenetre({ type: 'reglages' })}><IconSettings size={16} /> {t('tva_reglages')}</button>}
        </div>
      </div>

      {message && <div className="card text-sm" role="status">{message}</div>}
      {erreur && <div className="card" role="alert"><p>{erreur}</p><button type="button" className="btn btn-secondary mt-2" onClick={() => void charger()}>{t('tva_reessayer')}</button></div>}

      {pret && (<>
        {chiffres && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label={avecAide(chiffres.credit > 0 ? t('tva_credit') : t('tva_a_verser'), 'a_verser')} value={eurosEntiers(chiffres.credit > 0 ? chiffres.credit : chiffres.aPayer)} sub={nomMois(choisi)} />
            <StatTile label={avecAide(t('tva_collectee'), pret.reglages.regime === 'debits' ? 'collectee_debits' : 'collectee_encaissements')} value={eurosEntiers(chiffres.brute)} />
            <StatTile label={avecAide(t('tva_deductible'), 'deductible')} value={eurosEntiers(chiffres.deductibleBiens + chiffres.deductibleImmobilisations)} />
            <StatTile label={avecAide(t('tva_credit_anterieur'), 'credit')} value={eurosEntiers(chiffres.creditAnterieur)} />
          </div>
        )}

        {alertes.length > 0 && (
          <section className="card">
            <h2 className="subheader">{t('tva_a_completer', { n: alertes.length })}</h2>
            <p className="mb-2 text-sm" style={muet}>{t('tva_a_completer_aide')}</p>
            <ul>{(toutes ? alertes : alertes.slice(0, ALERTES_VISIBLES)).map(({ motif, facture, montant }, i) => {
              const numero = facture.invoice_number || facture.affaire_invoice_number || facture.id.slice(0, 8);
              // La TVA d'une facture importée sans elle se complète sur son encaissement : la facture ne change pas.
              const recu = motif === 'tva_nulle' ? pret.mois.flatMap(m => m.collectee).find(l => l.invoice_id === facture.id && l.encaissement_id && l.tva_saisie === null) : undefined;
              const cible: CibleEncaissement | null = motif === 'date_manquante' ? { id: null, invoice_id: facture.id, numero, date: '', ttc: montant, tva: null }
                : recu ? { id: recu.encaissement_id, invoice_id: facture.id, numero, date: recu.date, ttc: recu.ttc, tva: null } : null;
              return (
                <li key={`${facture.id}-${motif}`} className="flex items-center gap-3 py-2 text-sm" style={i ? filet : undefined}>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{numero} <span className="font-normal tabular-nums" style={muet}>· {formatCurrency(montant)}</span></p>
                    <p className="text-xs" style={muet}>{t(`tva_motif_${motif}`)}</p>
                  </div>
                  {cible
                    ? <button type="button" className="btn btn-secondary shrink-0" onClick={() => setFenetre({ type: 'encaissement', cible })}>{t('tva_completer')}</button>
                    : <Link className="btn btn-secondary shrink-0" to={`/invoices?open=${facture.id}`}>{t('tva_voir_facture')}</Link>}
                </li>
              );
            })}</ul>
            {alertes.length > ALERTES_VISIBLES && !toutes && <button type="button" className="btn btn-ghost mt-1" onClick={() => setToutes(true)}>+ {alertes.length - ALERTES_VISIBLES}</button>}
          </section>
        )}

        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
          <div className="min-w-0 space-y-4">
            <section className="card">
              {!pret.mois.length ? <p className="text-sm" style={muet}>{t('tva_aucun_mois')}</p> : (
                <table className="w-full text-sm">
                  <thead><tr style={{ background: 'var(--tblr-surface-2)' }}>
                    <th scope="col" className="p-2 text-left">{t('tva_mois')}</th>
                    <th scope="col" className="hidden p-2 text-right sm:table-cell">{t('tva_collectee')}</th>
                    <th scope="col" className="hidden p-2 text-right sm:table-cell">{t('tva_deductible')}</th>
                    <th scope="col" className="p-2 text-right">{t('tva_a_verser')}</th>
                    <th scope="col" className="p-2 text-left">{t('tva_statut')}</th>
                  </tr></thead>
                  <tbody>{pret.mois.map(m => {
                    const c = chiffresDuMois(m);
                    return (
                      <tr key={m.mois} style={{ ...filet, background: m.mois === choisi ? 'var(--tblr-primary-lt)' : undefined }}>
                        <td className="p-0"><button type="button" aria-pressed={m.mois === choisi} className="w-full p-2 text-left font-medium" onClick={() => setChoisi(m.mois)}>{nomMois(m.mois).replace(` ${annee}`, '')}</button></td>
                        <td className="hidden p-2 text-right tabular-nums sm:table-cell">{eurosEntiers(c.brute)}</td>
                        <td className="hidden p-2 text-right tabular-nums sm:table-cell">{eurosEntiers(c.deductibleBiens + c.deductibleImmobilisations)}</td>
                        <td className="whitespace-nowrap p-2 text-right font-semibold tabular-nums">{c.credit > 0 ? <span style={muet}>{t('tva_credit')} {eurosEntiers(c.credit)}</span> : eurosEntiers(c.aPayer)}</td>
                        <td className="p-2 text-xs" style={{ color: couleurStatut(m) }}>{statut(m)}</td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              )}
            </section>
            <ZohoExpenseCard zoho={pret.zoho} admin={admin} onChange={() => void charger()} onMessage={setMessage} />
          </div>

          {mois && <TvaMoisDetail key={mois.mois} mois={mois} regime={pret.reglages.regime} termine={mois.mois < courant} actions={{
            declarer: async r => { if (await confirmer(t('tva_confirm_declarer'), t('tva_confirm_declarer_aide'))) await agir(() => declarerMois(mois.mois, r)); },
            rouvrir: async () => { if (await confirmer(t('tva_confirm_rouvrir'), t('tva_confirm_rouvrir_aide'))) await agir(() => rouvrirMois(mois.mois)); },
            modifierEncaissement: l => setFenetre({ type: 'encaissement', cible: { id: l.encaissement_id, invoice_id: l.invoice_id, numero: l.numero, date: l.date, ttc: l.ttc, tva: l.tva_saisie } }),
            supprimerEncaissement: async l => { if (await confirmer(t('tva_confirm_suppr'), `${l.numero} · ${formatCurrency(l.ttc)}`, true)) await agir(() => supprimerLigneTva('encaissements', l.encaissement_id as string)); },
            ajouterAchat: () => setFenetre({ type: 'achat', achat: null }),
            modifierAchat: a => setFenetre({ type: 'achat', achat: a }),
            supprimerAchat: async a => { if (await confirmer(t('tva_confirm_suppr'), `${a.fournisseur || a.libelle || ''} · ${formatCurrency(a.montant_ht)}`, true)) await agir(() => supprimerLigneTva('achats', a.id)); },
          }} />}
        </div>
      </>)}

      <AnimatePresence>
        {fenetre?.type === 'reglages' && pret && <ReglagesTvaDialog key="reglages" reglages={pret.reglages} onClose={fermer} onDone={termine} />}
        {fenetre?.type === 'encaissement' && <EncaissementDialog key="encaissement" cible={fenetre.cible} onClose={fermer} onDone={termine} />}
        {fenetre?.type === 'achat' && <AchatDialog key="achat" achat={fenetre.achat} dateDefaut={`${choisi}-01`} onClose={fermer} onDone={termine} />}
      </AnimatePresence>
      {dialog}
    </div>
  );
}
