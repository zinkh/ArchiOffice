// Suivi des VISA d'une affaire : fiches groupées par lot (une fiche par envoi et par entreprise),
// récapitulatif de tous les documents, documents à fournir par lot, import du tableau Excel.
// Remplace le tableau Excel « Suivi VISA » du cabinet. Les anciennes fiches sans lignes restent
// gérées par l'écran historique de ProjectDetail.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconFileImport, IconPlus, IconTrash, IconEdit, IconFileTypePdf, IconFileSpreadsheet } from '@tabler/icons-react';
import { PillTabs } from '../ui/PillTabs';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { ContactAutocomplete } from '../ContactAutocomplete';
import { ContactModal } from '../ContactModal';
import { EtatBadge, EtatSelect, Fenetre, libelleLot } from './visaUi';
import { VisaFicheEditor } from './VisaFicheEditor';
import { VisaRecap } from './VisaRecap';
import { VisaImportDialog } from './VisaImportDialog';
import { StatutCircuitBadge } from '../validation/CircuitSuivi';
import { circuitsApi, type ResumeCircuit } from '../../lib/validationCircuitApi';
import { visaSuiviApi, type AFournir, type FicheVisa } from '../../lib/visaSuiviApi';
import { STATUT_LIBELLES, dateFr, indicateursParEtat, type VisaEtat } from '../../lib/visaSuivi';
import { exportFicheVisaToExcel, exportFicheVisaToPDF } from '../../lib/visaExport';
import type { AgencySettings } from '../../lib/proposalExport';
import type { Contact, ProjectLot } from '../../types';

interface Props {
  projectId: string;
  projectName: string;
  lots: ProjectLot[];
  contacts: Contact[];
  settings: AgencySettings | null;
  notifier: (message: string, type?: 'success' | 'error') => void;
  /** Propose l'aide au visa sur chaque document de la fiche. */
  aideVisa?: boolean;
  /** Identifiants des fiches gérées ici, pour que l'écran historique ne les répète pas. */
  onFichesChargees?: (ids: string[]) => void;
}

type Onglet = 'fiches' | 'recap' | 'afournir';

export function VisaSuivi({ projectId, projectName, lots, contacts, settings, notifier, aideVisa, onFichesChargees }: Props) {
  const { t } = useTranslation();
  const [onglet, setOnglet] = useState<Onglet>('fiches');
  const [fiches, setFiches] = useState<FicheVisa[]>([]);
  const [aFournir, setAFournir] = useState<AFournir[]>([]);
  const [version, setVersion] = useState(0);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [nouvelle, setNouvelle] = useState(false);
  const [importOuvert, setImportOuvert] = useState(false);
  const [filtreEntreprise, setFiltreEntreprise] = useState('');
  const [filtreEtat, setFiltreEtat] = useState<VisaEtat | ''>('');
  const [contactsLocaux, setContactsLocaux] = useState<Contact[]>(contacts);
  useEffect(() => setContactsLocaux(contacts), [contacts]);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  const charger = useCallback(async () => {
    try {
      const r = await visaSuiviApi.charger(projectId);
      const gerees = r.fiches.filter(f => f.numero_envoi !== null && f.numero_envoi !== undefined);
      setFiches(gerees);
      setAFournir(r.a_fournir);
      setVersion(v => v + 1);
      onFichesChargees?.(gerees.map(f => f.id));
    } catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); }
  }, [projectId, notifier, onFichesChargees, t]);

  useEffect(() => { void charger(); }, [charger]);

  // Circuits de validation de chaque fiche (badge de la colonne Statut), relus à la fermeture d'une fiche.
  // Lecture seule : un échec laisse simplement la colonne sans badge.
  const [circuits, setCircuits] = useState<Map<string, ResumeCircuit>>(new Map());
  useEffect(() => {
    if (ouverte) return;
    let annule = false;
    circuitsApi.resumes(projectId, 'visa')
      .then(r => { if (!annule) setCircuits(new Map(r.map(x => [x.objet_id, x]))); })
      .catch(() => { /* badge facultatif */ });
    return () => { annule = true; };
  }, [projectId, ouverte, version]);

  const parLot = useMemo(() => new Map(lots.map(l => [l.id, l])), [lots]);
  const entreprises = useMemo(() => {
    const m = new Map<string, string>();
    fiches.forEach(f => { if (f.entreprise_key) m.set(f.entreprise_key, f.entreprise_nom ?? f.entreprise_key); });
    return [...m.entries()];
  }, [fiches]);

  const visibles = useMemo(() => fiches.filter(f =>
    (!filtreEntreprise || f.entreprise_key === filtreEntreprise) && (!filtreEtat || f.lignes.some(l => l.etat === filtreEtat))), [fiches, filtreEntreprise, filtreEtat]);

  const groupes = useMemo(() => {
    const m = new Map<string, FicheVisa[]>();
    for (const f of visibles) m.set(f.lot_id ?? '', [...(m.get(f.lot_id ?? '') ?? []), f]);
    return [...m.entries()].sort(([a], [b]) => (parLot.get(a)?.lot_number ?? '~').localeCompare(parLot.get(b)?.lot_number ?? '~', 'fr', { numeric: true }));
  }, [visibles, parLot]);

  const ficheOuverte = fiches.find(f => f.id === ouverte) ?? null;

  const supprimer = async (f: FicheVisa) => {
    const ok = await confirm({ title: t('visasuivi_confirm_suppr_fiche'), confirmLabel: t('visasuivi_supprimer'), cancelLabel: t('visasuivi_fermer'), tone: 'danger' });
    if (!ok) return;
    try { await visaSuiviApi.supprimerFiche(projectId, f.id); await charger(); }
    catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); }
  };

  const exporter = async (f: FicheVisa, format: 'pdf' | 'xlsx') => {
    if (!settings) return;
    try {
      const lot = f.lot_id ? parLot.get(f.lot_id) : undefined;
      if (format === 'pdf') await exportFicheVisaToPDF(f, lot, settings, projectName);
      else await exportFicheVisaToExcel(f, lot, settings, projectName);
    } catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <PillTabs
          ariaLabel={t('visasuivi_titre')} activeId={onglet} onChange={id => setOnglet(id as Onglet)}
          tabs={[{ id: 'fiches', label: t('visasuivi_onglet_fiches') }, { id: 'recap', label: t('visasuivi_onglet_recap') }, { id: 'afournir', label: t('visasuivi_onglet_afournir') }]}
        />
        <div className="ml-auto flex gap-2">
          <button type="button" className="btn btn-secondary" onClick={() => setImportOuvert(true)}><IconFileImport size={14} />{t('visasuivi_importer')}</button>
          <button type="button" className="btn btn-primary" onClick={() => setNouvelle(true)}><IconPlus size={14} />{t('visasuivi_nouvelle_fiche')}</button>
        </div>
      </div>

      {onglet === 'fiches' && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <select aria-label={t('visasuivi_filtre_entreprise')} className="tblr-input text-xs" value={filtreEntreprise} onChange={e => setFiltreEntreprise(e.target.value)}>
              <option value="">{t('visasuivi_toutes')}</option>
              {entreprises.map(([k, nom]) => <option key={k} value={k}>{nom}</option>)}
            </select>
            <EtatSelect value={filtreEtat} onChange={setFiltreEtat} label={t('visasuivi_filtre_etat')} vide={t('visasuivi_tous')} />
          </div>
          {groupes.length === 0 && <p className="text-sm text-[var(--tblr-muted)]">{t('visasuivi_aucune_fiche')}</p>}
          {groupes.map(([lotId, liste]) => (
            <section key={lotId} className="card overflow-hidden">
              <h3 className="px-4 py-2 text-[0.6875rem] uppercase tracking-wider font-bold text-[var(--tblr-text)]" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                {libelleLot(parLot.get(lotId), t('visasuivi_sans_lot'))}
              </h3>
              <div className="overflow-x-auto">
                <table className="tblr-table w-full text-xs">
                  <thead><tr>
                    <th>{t('visasuivi_envoi')}</th><th>{t('visasuivi_filtre_entreprise')}</th><th>{t('visasuivi_reception')}</th><th>{t('visasuivi_documents')}</th><th>{t('visasuivi_statut')}</th><th><span className="sr-only">{t('visasuivi_actions')}</span></th>
                  </tr></thead>
                  <tbody>
                    {[...liste].sort((a, b) => (a.entreprise_nom ?? '').localeCompare(b.entreprise_nom ?? '', 'fr') || (a.numero_envoi ?? 0) - (b.numero_envoi ?? 0)).map(f => {
                      const i = indicateursParEtat(f.lignes);
                      return (
                        <tr key={f.id}>
                          <td className="font-bold">{f.numero_envoi}</td>
                          <td>{f.entreprise_nom}</td>
                          <td>{dateFr(f.date_reception)}</td>
                          <td>
                            <span className="inline-flex gap-1 flex-wrap items-center">
                              {i.total} {(['V', 'VO', 'R', 'SO', 'en_attente'] as VisaEtat[]).filter(e => i[e] > 0).map(e => <span key={e} className="inline-flex items-center gap-1"><EtatBadge etat={e} />{i[e]}</span>)}
                            </span>
                          </td>
                          <td>
                            <span className="inline-flex flex-wrap items-center gap-1">
                              {STATUT_LIBELLES[f.status]}
                              {circuits.get(f.id) && <StatutCircuitBadge statut={circuits.get(f.id)!.statut} />}
                              {circuits.get(f.id)?.a_moi && <span className="text-[0.6875rem] font-bold" style={{ color: 'var(--tblr-primary)' }}>{t('circuit_a_vous')}</span>}
                            </span>
                          </td>
                          <td className="whitespace-nowrap text-right">
                            <button type="button" className="btn btn-ghost" title={t('visasuivi_ouvrir')} aria-label={t('visasuivi_ouvrir')} onClick={() => setOuverte(f.id)}><IconEdit size={14} /></button>
                            <button type="button" className="btn btn-ghost" title={t('visasuivi_pdf')} aria-label={t('visasuivi_pdf')} disabled={!settings} onClick={() => exporter(f, 'pdf')}><IconFileTypePdf size={14} /></button>
                            <button type="button" className="btn btn-ghost" title={t('visasuivi_excel')} aria-label={t('visasuivi_excel')} disabled={!settings} onClick={() => exporter(f, 'xlsx')}><IconFileSpreadsheet size={14} /></button>
                            <button type="button" className="btn btn-ghost" title={t('visasuivi_supprimer')} aria-label={t('visasuivi_supprimer')} onClick={() => supprimer(f)}><IconTrash size={14} /></button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </>
      )}

      {onglet === 'recap' && <VisaRecap projectId={projectId} projectName={projectName} settings={settings} version={version} notifier={notifier} />}

      {onglet === 'afournir' && (
        <AFournirPanneau projectId={projectId} lots={lots} liste={aFournir} onChanged={charger} notifier={notifier} />
      )}

      {ficheOuverte && (
        <VisaFicheEditor
          projectId={projectId} projectName={projectName} fiche={ficheOuverte} lot={ficheOuverte.lot_id ? parLot.get(ficheOuverte.lot_id) : undefined}
          settings={settings} aideVisa={aideVisa} onClose={() => setOuverte(null)} onChanged={charger} notifier={notifier}
        />
      )}

      {nouvelle && (
        <NouvelleFiche
          projectId={projectId} lots={lots} contacts={contactsLocaux} onContactCree={c => setContactsLocaux(prev => [...prev, c])}
          onClose={() => setNouvelle(false)} notifier={notifier}
          onCreee={async f => { setNouvelle(false); await charger(); setOuverte(f.id); }}
        />
      )}

      {importOuvert && <VisaImportDialog projectId={projectId} onClose={() => setImportOuvert(false)} onImported={charger} notifier={notifier} />}
      {confirmDialog}
    </div>
  );
}

function NouvelleFiche({ projectId, lots, contacts, onContactCree, onClose, onCreee, notifier }: {
  projectId: string; lots: ProjectLot[]; contacts: Contact[]; onContactCree: (c: Contact) => void;
  onClose: () => void; onCreee: (f: FicheVisa) => Promise<void>; notifier: Props['notifier'];
}) {
  const { t } = useTranslation();
  const [lotId, setLotId] = useState('');
  const [contactId, setContactId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [modalContact, setModalContact] = useState<{ ouvert: boolean; nom: string }>({ ouvert: false, nom: '' });
  const [occupe, setOccupe] = useState(false);

  const lot = lots.find(l => l.id === lotId);
  // Sans choix explicite, la fiche prend l'entreprise du lot (le serveur applique la même règle).
  const contactEffectif = contactId || lot?.contact_id || '';

  const creer = async () => {
    setOccupe(true);
    try {
      const f = await visaSuiviApi.creerFiche(projectId, { lot_id: lotId, ...(contactEffectif ? { contact_id: contactEffectif } : {}), date_reception: date || null });
      await onCreee(f);
    } catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); setOccupe(false); }
  };

  return (
    <Fenetre titre={t('visasuivi_nouvelle_fiche')} onClose={onClose}>
      <div className="space-y-3">
        <label className="block text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_filtre_lot')}
          <select className="tblr-input text-xs w-full mt-1" value={lotId} onChange={e => setLotId(e.target.value)}>
            <option value="">{t('visasuivi_import_choisir_lot')}</option>
            {lots.map(l => <option key={l.id} value={l.id}>{libelleLot(l, '')}{l.contact_name ? ` · ${l.contact_name}` : ''}</option>)}
          </select>
        </label>
        <div>
          <span className="block text-xs font-semibold text-[var(--tblr-muted)] mb-1">{t('visasuivi_filtre_entreprise')}</span>
          <ContactAutocomplete
            contacts={contacts} value={contactEffectif} onChange={setContactId}
            placeholder={t('visasuivi_entreprise_placeholder')} addNewLabel={t('visasuivi_creer_contact')}
            onAddNew={nom => setModalContact({ ouvert: true, nom })}
          />
        </div>
        <label className="block text-xs font-semibold text-[var(--tblr-muted)]">{t('visasuivi_reception')}
          <input type="date" className="tblr-input text-xs w-full mt-1" value={date} onChange={e => setDate(e.target.value)} />
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>{t('visasuivi_fermer')}</button>
          <button type="button" className="btn btn-primary disabled:opacity-60" disabled={!lotId || !contactEffectif || occupe} onClick={creer}>{t('visasuivi_creer')}</button>
        </div>
      </div>
      <ContactModal
        isOpen={modalContact.ouvert} onClose={() => setModalContact({ ouvert: false, nom: '' })}
        initialCategory="entreprise" initialData={modalContact.nom ? { company_name: modalContact.nom } : undefined}
        onSuccess={c => { onContactCree(c); setContactId(c.id); setModalContact({ ouvert: false, nom: '' }); }}
      />
    </Fenetre>
  );
}

function AFournirPanneau({ projectId, lots, liste, onChanged, notifier }: {
  projectId: string; lots: ProjectLot[]; liste: AFournir[]; onChanged: () => Promise<void>; notifier: Props['notifier'];
}) {
  const { t } = useTranslation();
  const [saisie, setSaisie] = useState<Record<string, string>>({});

  const ajouter = async (lotId: string) => {
    const designation = (saisie[lotId] ?? '').trim();
    if (!designation) return;
    try { await visaSuiviApi.ajouterAFournir(projectId, { lot_id: lotId, designation }); setSaisie(p => ({ ...p, [lotId]: '' })); await onChanged(); }
    catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); }
  };
  const retirer = async (id: string) => {
    try { await visaSuiviApi.supprimerAFournir(projectId, id); await onChanged(); }
    catch (e: any) { notifier(e?.message || t('visasuivi_erreur'), 'error'); }
  };

  return (
    <div className="space-y-3">
      {[...lots].sort((a, b) => a.lot_number.localeCompare(b.lot_number, 'fr', { numeric: true })).map(l => (
        <section key={l.id} className="card p-4">
          <h3 className="text-[0.6875rem] uppercase tracking-wider font-bold text-[var(--tblr-text)] mb-2">{libelleLot(l, '')}</h3>
          <ul className="space-y-1 mb-2">
            {liste.filter(a => a.lot_id === l.id).map(a => (
              <li key={a.id} className="flex items-center gap-2 text-xs text-[var(--tblr-text)]">
                <span className="flex-1">{a.designation}</span>
                <button type="button" className="btn btn-ghost" aria-label={t('visasuivi_supprimer')} onClick={() => retirer(a.id)}><IconTrash size={14} /></button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <input className="tblr-input text-xs flex-1" aria-label={t('visasuivi_afournir_designation')} placeholder={t('visasuivi_afournir_designation')} value={saisie[l.id] ?? ''}
              onChange={e => setSaisie(p => ({ ...p, [l.id]: e.target.value }))} onKeyDown={e => { if (e.key === 'Enter') void ajouter(l.id); }} />
            <button type="button" className="btn btn-secondary" onClick={() => ajouter(l.id)}><IconPlus size={14} />{t('visasuivi_ajouter')}</button>
          </div>
        </section>
      ))}
      {lots.length === 0 && <p className="text-sm text-[var(--tblr-muted)]">{t('visasuivi_aucun_lot')}</p>}
    </div>
  );
}
