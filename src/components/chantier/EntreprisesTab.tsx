import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { adresseEntreprise } from '../../lib/entrepriseAdresse';
import { trierObservations, useOrdreObservations } from '../../lib/observationOrder';
import { queuedJsonRequest } from '../../lib/offlineQueue';
import { upsertById } from '../../lib/observationsLocal';
import { apiFetch } from '../../lib/api';
import { loadContactsForAttendees } from '../../lib/meetingAttendeesOffline';
import type { Contact, Observation, ProjectLot } from '../../types';
import IntervenantsEntreprise, { RolesSuggestions, type LotIntervenant } from './IntervenantsEntreprise';

export type { LotIntervenant };

interface MarcheLu { id: string; lot_numero?: string | null; act_lot_id?: string | null; entreprise_nom?: string | null; type_marche?: string | null; statut?: string | null }
interface SousTraitantLu { id: string; marche_id: string; nom: string; objet?: string | null }

const normaliserNumeroLot = (v: unknown) => String(v ?? '').trim().toUpperCase().replace(/^0+(?=\d)/, '');

/**
 * Entreprise de chaque lot : la fiche du lot, à défaut l'attribution de l'ACT,
 * à défaut le marché de travaux du lot. Les sous-traitants viennent des marchés (onglet RDT).
 * Les intervenants (personnes, avec leur rôle) se saisissent ici, par entreprise.
 */
export default function EntreprisesTab({ projectId, lots_list, observations, onObservationsChange }: { projectId: string; lots_list: ProjectLot[]; observations: Observation[]; onObservationsChange?: () => void }) {
  const [marches, setMarches] = useState<MarcheLu[]>([]);
  const [sousTraitants, setSousTraitants] = useState<SousTraitantLu[]>([]);
  const [attributions, setAttributions] = useState<{ lot_id: string; entreprise_id: string }[]>([]);
  const [entreprisesAct, setEntreprisesAct] = useState<{ id: string; nom?: string }[]>([]);
  const [intervenants, setIntervenants] = useState<LotIntervenant[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [ordre, setOrdre] = useOrdreObservations();
  // Lots dont le panneau d'observations est ouvert, observations créées ici (avant relecture) et saisie en cours.
  const [ouverts, setOuverts] = useState<Set<string>>(new Set());
  const [ajoutees, setAjoutees] = useState<Observation[]>([]);
  const [saisie, setSaisie] = useState<Record<string, string>>({});
  const [enCours, setEnCours] = useState<string | null>(null);
  const bascule = (lotId: string) => setOuverts(prev => { const n = new Set(prev); if (n.has(lotId)) n.delete(lotId); else n.add(lotId); return n; });
  const toutesObservations = ajoutees.reduce((liste, o) => (liste.some(x => x.id === o.id) ? liste : [...liste, o]), observations);

  const ajouterObservation = async (lot: ProjectLot) => {
    const texte = (saisie[lot.id] || '').trim();
    if (!texte || enCours) return;
    setEnCours(lot.id); setErreur(null);
    // Id généré côté client : une création rejouée après coupure réseau ne crée jamais deux observations.
    const id = crypto.randomUUID();
    const body = { id, texte, statut: 'À faire' as const, type: 'observation' as const, lot_id: lot.id, contact_id: lot.contact_id || undefined };
    const lotJoin = { lot: { id: lot.id, lot_number: lot.lot_number, lot_title: lot.lot_title } };
    try {
      const { queued, data } = await queuedJsonRequest<Observation>({ entity: 'observation', id, method: 'POST', url: `/api/projects/${projectId}/observations`, body });
      const creee = { ...(queued || !data ? { ...body, project_id: projectId, pendingSync: true } : data), ...lotJoin } as unknown as Observation;
      setAjoutees(prev => upsertById(prev, creee));
      setSaisie(prev => ({ ...prev, [lot.id]: '' }));
      onObservationsChange?.();
    } catch (e: any) {
      setErreur(e?.message || "L'observation n'a pas pu être ajoutée.");
    } finally {
      setEnCours(null);
    }
  };
  // Annuaire de l'agence : lu une seule fois, à la première ouverture d'une recherche de contact.
  const [contacts, setContacts] = useState<Contact[]>([]);
  const contactsDemandes = useRef(false);
  const chargerContacts = useCallback(() => {
    if (contactsDemandes.current) return;
    contactsDemandes.current = true;
    void loadContactsForAttendees().then(setContacts).catch(() => { contactsDemandes.current = false; });
  }, []);
  const ajouterContact = useCallback((c: Contact) => setContacts(prev => (prev.some(x => x.id === c.id) ? prev : [...prev, c])), []);

  // Les adresses se lisent sur les fiches contact : annuaire chargé à l'ouverture de la vue.
  useEffect(() => { chargerContacts(); }, [chargerContacts]);

  useEffect(() => {
    let vivant = true;
    Promise.all([
      apiFetch<MarcheLu[]>(`/api/marches-entreprises/${projectId}`).catch(() => []),
      apiFetch<SousTraitantLu[]>(`/api/projects/${projectId}/sous-traitants`).catch(() => []),
      apiFetch<any>(`/api/projects/${projectId}/act`).catch(() => null),
      apiFetch<LotIntervenant[]>(`/api/projects/${projectId}/lot-intervenants`).catch(() => []),
    ]).then(([m, st, act, iv]) => {
      if (!vivant) return;
      setMarches(Array.isArray(m) ? m : []);
      setSousTraitants(Array.isArray(st) ? st : []);
      setAttributions(Array.isArray(act?.consultation?.attributions) ? act.consultation.attributions : []);
      setEntreprisesAct(Array.isArray(act?.consultation?.entreprises) ? act.consultation.entreprises : []);
      setIntervenants(Array.isArray(iv) ? iv : []);
    });
    return () => { vivant = false; };
  }, [projectId]);

  const marchesExecutables = marches.filter(m => m.type_marche !== 'accord_cadre' && m.statut !== 'resilie');

  return (
    <div className="rounded-xl overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
      <RolesSuggestions />
      <div className="flex justify-end px-4 pt-3">
        <select value={ordre} onChange={e => setOrdre(e.target.value === 'recentes' ? 'recentes' : 'anciennes')} aria-label="Ordre des observations"
          className="px-3 py-1.5 text-sm rounded border border-[var(--tblr-border)] bg-[var(--tblr-surface)] text-[var(--tblr-text)]">
          <option value="anciennes">Observations : plus anciennes d'abord</option>
          <option value="recentes">Observations : plus récentes d'abord</option>
        </select>
      </div>
      {erreur && <p role="alert" className="px-4 py-2 text-sm text-red-600 dark:text-red-400">{erreur}</p>}
      <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)] font-bold uppercase text-[0.6875rem] tracking-wider">
          <tr>
            <th className="px-4 py-3 text-left">Lot</th>
            <th className="px-4 py-3 text-left">Entreprise</th>
            <th className="px-4 py-3 text-left">Intervenants</th>
            <th className="px-4 py-3 text-left">Sous-traitants</th>
            <th className="px-4 py-3 text-center">Observations (total)</th>
            <th className="px-4 py-3 text-center">À lever (ouvertes)</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--tblr-border)]">
          {lots_list.map(lot => {
            const lotObs = trierObservations(toutesObservations.filter(o => o.lot_id === lot.id), ordre);
            const openReserves = lotObs.filter(o => o.type === 'reserve' && o.statut !== 'Levée').length;
            const marchesLot = marchesExecutables.filter(m =>
              m.act_lot_id === lot.id
              || (!m.act_lot_id && normaliserNumeroLot(m.lot_numero) !== '' && normaliserNumeroLot(m.lot_numero) === normaliserNumeroLot(lot.lot_number)));
            const attribution = attributions.find(a => a.lot_id === lot.id);
            const nomAct = attribution ? entreprisesAct.find(e => e.id === attribution.entreprise_id)?.nom : undefined;
            const entreprises = [...new Set([
              lot.contact_name || nomAct || '',
              ...marchesLot.map(m => m.entreprise_nom || ''),
            ].map(n => n.trim()).filter(Boolean))];
            const st = sousTraitants.filter(x => marchesLot.some(m => m.id === x.marche_id));
            const intervenantsLot = intervenants.filter(i => i.lot_id === lot.id);
            // Une entreprise renommée ou retirée du lot garde ses intervenants, visibles sous leur ancien nom.
            const groupes = [...new Set([...entreprises, ...intervenantsLot.map(i => i.entreprise)])];
            const dejaSurLot = new Set(intervenantsLot.map(i => i.contact_id).filter((v): v is string => !!v));
            const ouvert = ouverts.has(lot.id);
            return (
              <Fragment key={lot.id}>
              <tr className="hover:bg-[var(--tblr-surface-2)] transition-colors align-top">
                <td className="px-4 py-3 font-semibold text-[var(--tblr-text)]">{lot.lot_number} — {lot.lot_title}</td>
                <td className="px-4 py-3 text-[var(--tblr-text)]">
                  {entreprises.length > 0 ? entreprises.map(n => {
                    const adresse = adresseEntreprise(n, contacts, n === lot.contact_name ? lot.contact_id : undefined);
                    return <div key={n} className="mb-1.5 last:mb-0"><div>{n}</div>{adresse && <div className="text-[0.75rem] text-[var(--tblr-muted)]">{adresse}</div>}</div>;
                  }) : <span className="text-[var(--tblr-muted)]">—</span>}
                </td>
                <td className="px-4 py-3 min-w-[16rem]">
                  {groupes.length > 0 ? (
                    <div className="flex flex-col gap-3">
                      {groupes.map(nom => (
                        <IntervenantsEntreprise
                          key={nom} lotId={lot.id} entreprise={nom}
                          liste={intervenantsLot.filter(i => i.entreprise === nom)}
                          dejaSurLot={dejaSurLot}
                          contacts={contacts} chargerContacts={chargerContacts} onContactCree={ajouterContact}
                          onChange={setIntervenants} onErreur={setErreur}
                        />
                      ))}
                    </div>
                  ) : <span className="text-[var(--tblr-muted)]">—</span>}
                </td>
                <td className="px-4 py-3 text-[var(--tblr-muted)]">
                  {st.length > 0
                    ? st.map(x => <div key={x.id}>{x.nom}{x.objet ? <span className="text-[0.6875rem]"> · {x.objet}</span> : null}</div>)
                    : '—'}
                </td>
                <td className="px-4 py-3 text-center">
                  <div>{lotObs.length}</div>
                  <button type="button" onClick={() => bascule(lot.id)} aria-expanded={ouvert}
                    className="mt-1 text-[0.75rem] underline text-[var(--tblr-primary)]">
                    {ouvert ? 'Masquer' : '+ Observation'}
                  </button>
                </td>
                <td className="px-4 py-3 text-center">
                  {openReserves > 0 ? <span className="text-red-600 dark:text-red-400 font-bold">{openReserves}</span> : '—'}
                </td>
              </tr>
              {ouvert && (
                <tr className="bg-[var(--tblr-surface-2)]">
                  <td colSpan={6} className="px-4 py-3">
                    <form className="flex flex-wrap items-start gap-2" onSubmit={e => { e.preventDefault(); void ajouterObservation(lot); }}>
                      <textarea rows={2} value={saisie[lot.id] || ''} onChange={e => setSaisie(prev => ({ ...prev, [lot.id]: e.target.value }))}
                        aria-label={`Nouvelle observation, lot ${lot.lot_number}`} placeholder="Nouvelle observation pour ce lot…"
                        className="tblr-input flex-1 min-w-[16rem]" />
                      <button type="submit" className="btn btn-primary" disabled={!(saisie[lot.id] || '').trim() || enCours === lot.id}>Ajouter</button>
                    </form>
                    {lotObs.length > 0 && (
                      <ul className="mt-3 divide-y divide-[var(--tblr-border)]">
                        {lotObs.map(o => (
                          <li key={o.id} className="py-1.5 flex flex-wrap gap-x-3 text-sm">
                            <span className="font-mono text-[0.75rem] text-[var(--tblr-muted)]">#{String(o.number ?? '').padStart(2, '0')}</span>
                            <span className="flex-1 min-w-[12rem]">{o.texte || <em className="text-[var(--tblr-muted)]">Sans texte</em>}</span>
                            <span className="text-[var(--tblr-muted)]">{o.statut}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              )}
              </Fragment>
            );
          })}
          {lots_list.length === 0 && (
            <tr><td colSpan={6} className="px-6 py-8 text-center text-[var(--tblr-muted)] italic">Aucun lot renseigné pour ce projet.</td></tr>
          )}
        </tbody>
      </table>
      </div>
    </div>
  );
}
