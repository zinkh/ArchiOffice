// Fenêtres de saisie de l'écran TVA : encaissement, achat, réglages.
import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ModalShell } from '../ui/ModalShell';
import { ContactRecipientPicker, contactDisplayName } from '../ContactRecipientPicker';
import { TvaAide, type SujetTva } from './TvaAide';
import { deductionProposee, type AchatTva, type RegimeTva } from '../../lib/tvaMensuelle';
import { enregistrerAchat, enregistrerEncaissement, enregistrerReglagesTva, type ReglagesTva } from '../../lib/tvaApi';

export function Champ({ label, aide, info, children }: { label: string; aide?: string; info?: SujetTva; children: ReactNode }) {
  const champ = (
    <label className="block text-sm" style={{ color: 'var(--tblr-text)' }}>
      <span className="mb-1 block font-medium">{label}</span>
      {children}
      {aide && <span className="mt-1 block text-xs" style={{ color: 'var(--tblr-muted)' }}>{aide}</span>}
    </label>
  );
  // Hors du <label> : le nom de l'infobulle ne doit pas s'ajouter à celui du champ.
  return info ? <div className="relative">{champ}<TvaAide sujet={info} className="absolute right-0 top-0.5" /></div> : champ;
}

function Fenetre({ titre, onClose, onSave, onDone, dirty, children }: {
  titre: string; onClose: () => void; onSave: () => Promise<unknown>; onDone: () => void; dirty: boolean; children: ReactNode;
}) {
  const { t } = useTranslation();
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const envoyer = async (e: FormEvent) => {
    e.preventDefault();
    // La fenêtre est dans un portail React : l'envoi ne doit pas remonter à un formulaire parent.
    e.stopPropagation();
    setEnCours(true); setErreur(null);
    try { await onSave(); onDone(); }
    catch (err: any) { setErreur(err?.message || t('tva_echec')); setEnCours(false); }
  };
  return (
    <ModalShell title={titre} onClose={onClose} busy={enCours} dirty={dirty} size="md" footer={<>
      <button type="button" className="btn btn-secondary" onClick={onClose} disabled={enCours}>{t('tva_annuler')}</button>
      <button type="submit" form="tva-formulaire" className="btn btn-primary" disabled={enCours}>{t('tva_enregistrer')}</button>
    </>}>
      <form id="tva-formulaire" onSubmit={envoyer} className="space-y-4 p-4 sm:p-6">
        {erreur && <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{erreur}</p>}
        {children}
      </form>
    </ModalShell>
  );
}

export interface CibleEncaissement { id: string | null; invoice_id: string; numero: string; date: string; ttc: number; tva: number | null }

export function EncaissementDialog({ cible, onClose, onDone }: { cible: CibleEncaissement; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const depart = { date: cible.date, ttc: String(cible.ttc), tva: cible.tva === null ? '' : String(cible.tva) };
  const [f, setF] = useState(depart);
  return (
    <Fenetre titre={t('tva_encaissement_titre', { numero: cible.numero })} onClose={onClose} onDone={onDone} dirty={JSON.stringify(f) !== JSON.stringify(depart)}
      onSave={() => enregistrerEncaissement(cible.id, { invoice_id: cible.invoice_id, date_encaissement: f.date, montant_ttc: f.ttc, montant_tva: f.tva.trim() || null })}>
      <Champ label={t('tva_date_encaissement')}><input type="date" required className="tblr-input w-full" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Champ>
      <Champ label={t('tva_montant_recu')}><input inputMode="decimal" required className="tblr-input w-full" value={f.ttc} onChange={e => setF({ ...f, ttc: e.target.value })} /></Champ>
      <Champ label={t('tva_dont_tva')} aide={t('tva_dont_tva_aide')}><input inputMode="decimal" className="tblr-input w-full" value={f.tva} onChange={e => setF({ ...f, tva: e.target.value })} /></Champ>
    </Fenetre>
  );
}

export function AchatDialog({ achat, dateDefaut, onClose, onDone }: { achat: AchatTva | null; dateDefaut: string; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const depart = {
    fournisseur: achat?.fournisseur ?? '', libelle: achat?.libelle ?? '', categorie: achat?.categorie ?? '',
    date_piece: achat?.date_piece ?? dateDefaut, date_deduction: achat?.date_deduction ?? dateDefaut,
    montant_ht: achat ? String(achat.montant_ht) : '', montant_tva: achat ? String(achat.montant_tva) : '',
    taux_deduction: String(achat?.taux_deduction ?? 100), immobilisation: achat?.immobilisation ?? false,
  };
  const [f, setF] = useState(depart);
  const maj = (patch: Partial<typeof depart>) => setF(v => ({ ...v, ...patch }));
  return (
    <Fenetre titre={t(achat ? 'tva_modifier_achat' : 'tva_ajouter_achat')} onClose={onClose} onDone={onDone} dirty={JSON.stringify(f) !== JSON.stringify(depart)} onSave={() => enregistrerAchat(achat?.id ?? null, f)}>
      <div className="space-y-2">
        <Champ label={t('tva_fournisseur')}><input className="tblr-input w-full" value={f.fournisseur} onChange={e => maj({ fournisseur: e.target.value })} /></Champ>
        <ContactRecipientPicker placeholder={t('tva_depuis_contacts')} onPick={c => maj({ fournisseur: c.company_name || contactDisplayName(c) })} />
      </div>
      <Champ label={t('tva_libelle')}><input className="tblr-input w-full" value={f.libelle} onChange={e => maj({ libelle: e.target.value })} /></Champ>
      <Champ label={t('tva_categorie')}>
        <input className="tblr-input w-full" value={f.categorie} onChange={e => maj({ categorie: e.target.value })}
          onBlur={() => { if (f.categorie !== depart.categorie) maj({ taux_deduction: String(deductionProposee(f.categorie)) }); }} />
      </Champ>
      <div className="grid grid-cols-2 gap-3">
        <Champ label={t('tva_montant_ht')}><input inputMode="decimal" required className="tblr-input w-full" value={f.montant_ht} onChange={e => maj({ montant_ht: e.target.value })} /></Champ>
        <Champ label={t('tva_montant_tva')}><input inputMode="decimal" required className="tblr-input w-full" value={f.montant_tva} onChange={e => maj({ montant_tva: e.target.value })} /></Champ>
        <Champ label={t('tva_date_piece')}>
          <input type="date" required className="tblr-input w-full" value={f.date_piece} onChange={e => maj({ date_piece: e.target.value, ...(f.date_deduction === f.date_piece ? { date_deduction: e.target.value } : {}) })} />
        </Champ>
        <Champ label={t('tva_date_deduction')}><input type="date" required className="tblr-input w-full" value={f.date_deduction} onChange={e => maj({ date_deduction: e.target.value })} /></Champ>
      </div>
      <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('tva_date_deduction_aide')}</p>
      <Champ label={t('tva_part_deductible')} info="part"><input inputMode="decimal" required className="tblr-input w-full" value={f.taux_deduction} onChange={e => maj({ taux_deduction: e.target.value })} /></Champ>
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
          <input type="checkbox" checked={f.immobilisation} onChange={e => maj({ immobilisation: e.target.checked })} /> {t('tva_immobilisation')}
        </label>
        <TvaAide sujet="immobilisation" />
      </div>
    </Fenetre>
  );
}

export function ReglagesTvaDialog({ reglages, onClose, onDone }: { reglages: ReglagesTva; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const depart = { regime: reglages.regime, mois_debut: reglages.mois_debut ?? '', credit_initial: String(reglages.credit_initial) };
  const [f, setF] = useState(depart);
  return (
    <Fenetre titre={t('tva_reglages')} onClose={onClose} onDone={onDone} dirty={JSON.stringify(f) !== JSON.stringify(depart)}
      onSave={() => enregistrerReglagesTva({ ...f, mois_debut: f.mois_debut || null })}>
      <Champ label={t('tva_regime')} info="regime">
        <select className="tblr-input w-full" value={f.regime} onChange={e => setF({ ...f, regime: e.target.value as RegimeTva })}>
          <option value="encaissements">{t('tva_regime_encaissements')}</option>
          <option value="debits">{t('tva_regime_debits')}</option>
        </select>
      </Champ>
      <Champ label={t('tva_mois_debut')}><input type="month" className="tblr-input w-full" value={f.mois_debut} onChange={e => setF({ ...f, mois_debut: e.target.value })} /></Champ>
      <Champ label={t('tva_credit_initial')} aide={t('tva_credit_initial_aide')}><input inputMode="decimal" className="tblr-input w-full" value={f.credit_initial} onChange={e => setF({ ...f, credit_initial: e.target.value })} /></Champ>
    </Fenetre>
  );
}
