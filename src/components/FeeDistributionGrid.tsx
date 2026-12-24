// Grille de répartition des honoraires par mission et par cotraitant —
// extraite de src/pages/Proposals.tsx pour être partagée avec l'onglet
// Honoraires d'un appel d'offres MAPA (src/pages/TenderDetail.tsx via
// src/components/HonorairesSection.tsx). `doc`/`milestoneEntityField`
// généralisent ce qui était `proposal`/`proposal_id` : un devis et un appel
// d'offres portent chacun leurs jalons sous une clé étrangère différente
// (Milestone.proposal_id / Milestone.tender_id), le reste est identique.
import * as React from 'react';
import { useTranslation } from 'react-i18next';
import { IconArrowDown, IconArrowUp, IconDots, IconTrash } from '@tabler/icons-react';
import { ToolbarMenu } from './pro/toolbar/ToolbarMenu';
import type { ToolbarMenuEntry } from './pro/toolbar/toolbarState';
import type { Contact, Milestone } from '../types';
import { totalHonoraires } from '../lib/totalHonoraires';
import { DEFAULT_MISSIONS, applyDefaultCotraitantShares } from '../lib/feeDistribution';
import {
  tranchesActives, listeTranches, trancheDeMission, missionsDeTranche, totauxParTranche,
  modifierTranche, supprimerTranche, deplacerTranche, affecterMission, dupliquerMissionSurTranche,
  type Tranche,
} from '../lib/tranches';

/**
 * Champ numérique contrôlé : affiche toujours la valeur calculée (un `defaultValue`
 * restait figé après un recalcul, d'où des montants à 0 et des Rel % périmés), et
 * garde le texte en cours de frappe tant que le champ a le focus. La valeur est
 * remontée à chaque modification, y compris aux flèches du champ.
 */
function NumCell({ value, onCommit, style, label }: { value: number; onCommit: (v: number) => void; style: React.CSSProperties; label: string }) {
  const [draft, setDraft] = React.useState<string | null>(null);
  return (
    <input
      style={style}
      type="number"
      aria-label={label}
      step="any"
      value={draft ?? String(value)}
      onFocus={() => setDraft(String(value))}
      onChange={e => { setDraft(e.target.value); onCommit(parseFloat(e.target.value) || 0); }}
      onBlur={() => setDraft(null)}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
    />
  );
}

export interface FeeDistributionDoc {
  id?: string;
  /** Base au pourcentage, avant remise et hors forfaits. */
  fee_gross?: number | null;
  fee_distribution?: string;
  specialties_list?: { id?: string; specialty_name?: string; contact_id?: string }[];
  decimal_precision?: number;
  vat_rate?: number;
  fee_rounding?: string | null;
  discount_mode?: string | null;
  discount_value?: number | null;
}

export interface FeeDistributionGridProps {
  doc: FeeDistributionDoc;
  contacts: Contact[];
  onChange: (data: any) => void;
  milestones: Milestone[];
  onMilestonesChange: (milestones: Milestone[]) => void;
  /** Quelle clé étrangère de Milestone rattache un jalon à ce document. */
  milestoneEntityField: 'proposal_id' | 'tender_id';
}

export function FeeDistributionGrid({ doc, contacts, onChange, milestones, onMilestonesChange, milestoneEntityField }: FeeDistributionGridProps) {
  const { t } = useTranslation();
  const totalLabels: Record<string, string> = {
    'Sous-total Base': t('fee_grid_subtotal_base'),
    'Sous-total Exécution': t('fee_grid_subtotal_exe'),
    'Total Base + Exé': t('fee_grid_total_base_exe'),
    'Sous-total Complémentaire': t('fee_grid_subtotal_comp'),
    'TOTAL GENERAL HT': t('fee_grid_total_ht'),
  };
  const data = React.useMemo(() => {
    if (doc.fee_distribution) {
      try {
        return JSON.parse(doc.fee_distribution);
      } catch (e) {}
    }
    return { missions: DEFAULT_MISSIONS.map(m => ({ ...m, percentages: { architect: 100 } })) };
  }, [doc.fee_distribution]);

  React.useEffect(() => {
    if (!doc.id) return;
    const currentMissions = data.missions;
    const currentMilestones = milestones.filter(m => m[milestoneEntityField] === doc.id);
    let hasChanges = false;
    const updatedMilestones = [...currentMilestones];
    currentMissions.forEach((mission: any) => {
      if (!currentMilestones.find(m => m.title === mission.name)) {
        updatedMilestones.push({
          id: `ms-${Date.now()}-${Math.random()}`,
          [milestoneEntityField]: doc.id,
          title: mission.name,
          due_date: new Date().toISOString(),
          completed: false,
          duration_days: 30,
        } as Milestone);
        hasChanges = true;
      }
    });
    const finalMilestones = updatedMilestones.filter(m =>
      currentMissions.find((mission: any) => mission.name === m.title)
    );
    if (finalMilestones.length !== currentMilestones.length || hasChanges) {
      onMilestonesChange(finalMilestones);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.missions, doc.id]);

  const selectedContacts = React.useMemo(() => {
    const list = doc.specialties_list || [];
    return list.map((s: any) => {
      const contact = contacts.find(c => c.id === s.contact_id);
      return {
        id: s.contact_id || s.id,
        name: contact ? `${contact.first_name} ${contact.last_name}` : s.specialty_name,
        role: s.specialty_name,
      };
    }).filter((c: any) => c.id);
  }, [doc.specialties_list, contacts]);

  const precision = (typeof doc.decimal_precision === 'number' && !isNaN(doc.decimal_precision)) ? doc.decimal_precision : 2;
  const safeNum = (val: number) => isNaN(val) ? 0 : Number(val.toFixed(precision));

  const totalBaseAmount = React.useMemo(() => {
    return data.missions
      .filter((m: any) => m.category === 'Mission base')
      .reduce((acc: number, m: any) => acc + (m.amount || 0), 0);
  }, [data.missions]);

  const updateMission = (missionId: string, field: string, value: any) => {
    const newData = { ...data, missions: data.missions.map((m: any) => m.id === missionId ? { ...m, [field]: value } : m) };
    onChange(newData);
  };

  const updateMissionPct = (missionId: string, key: string, value: number) => {
    const newData = {
      ...data,
      missions: data.missions.map((m: any) =>
        m.id === missionId ? { ...m, percentages: { ...m.percentages, [key]: value } } : m
      ),
    };
    onChange(newData);
  };

  // Les Rel % se lisent par rapport aux honoraires de base du document (doc.fee_gross, jamais
  // le total, qui contient aussi les forfaits) ; à défaut, par rapport au sous-total de base. Avec le sous-total
  // comme référence, le total de base valait toujours 100 % quoi qu'on saisisse.
  const refAmount = (doc.fee_gross && doc.fee_gross > 0) ? doc.fee_gross : totalBaseAmount;

  // Saisir un Rel % fixe le montant HT de la seule mission concernée : les autres ne
  // bougent pas, et le sous-total de base montre l'écart avec 100 %.
  const handleRelPct = (missionId: string, newRelPct: number) => {
    updateMission(missionId, 'amount', (newRelPct * refAmount) / 100);
  };

  // Compléter uniquement les parts absentes, sans modifier les saisies manuelles.
  const contactIdsKey = selectedContacts.map((c: any) => c.id).join('|');
  React.useEffect(() => {
    const ids = contactIdsKey ? contactIdsKey.split('|') : [];
    const next = applyDefaultCotraitantShares(data.missions, ids);
    if (next) onChange({ ...data, missions: next });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactIdsKey, doc.fee_distribution]);

  // Tranches fermes et conditionnelles (voir src/lib/tranches.ts) : sans liste de
  // tranches enregistrée, la grille s'affiche exactement comme avant.
  const tranchesOn = tranchesActives(data);
  const tranches: Tranche[] = listeTranches(data);

  const deleteMission = (missionId: string) => {
    const newData = { ...data, missions: data.missions.filter((m: any) => m.id !== missionId) };
    onChange(newData);
  };

  // Jetons de DESIGN.md (var(--tblr-*)) : en-têtes en petites capitales atténuées sur
  // surface en retrait, traits d'un pixel, chiffres alignés, comme le DPGF.
  const line = '1px solid var(--tblr-border)';
  const thStyle: React.CSSProperties = { padding: '8px 10px', border: line, background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', fontSize: '0.6875rem', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em', textAlign: 'center', whiteSpace: 'nowrap' };
  const tdStyle: React.CSSProperties = { padding: '4px 8px', border: line, fontSize: '0.8125rem', color: 'var(--tblr-text)', fontVariantNumeric: 'tabular-nums' };
  const inputStyle: React.CSSProperties = { width: '100%', border: 'none', background: 'transparent', color: 'inherit', fontSize: '0.8125rem', padding: '2px', outline: 'none', textAlign: 'right', fontVariantNumeric: 'tabular-nums' };
  const catStyle: React.CSSProperties = { padding: '6px 10px', border: line, background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', fontWeight: 600, fontSize: '0.6875rem', textTransform: 'uppercase', letterSpacing: '0.04em' };
  const trancheStyle: React.CSSProperties = { padding: '6px 10px', border: line, borderLeft: '3px solid var(--tblr-primary)', background: 'var(--tblr-primary-lt)', fontWeight: 600, fontSize: '0.8125rem', color: 'var(--tblr-text)' };
  const totalStyle: React.CSSProperties = { padding: '6px 10px', border: line, background: 'var(--tblr-surface-2)', fontWeight: 600, fontSize: '0.8125rem', textAlign: 'right', color: 'var(--tblr-text)', fontVariantNumeric: 'tabular-nums' };
  const fieldStyle: React.CSSProperties = { height: 28, padding: '0 8px', fontSize: '0.8125rem', fontWeight: 600, color: 'var(--tblr-text)', background: 'var(--tblr-surface)', border: line, borderRadius: 'var(--tblr-radius)', outline: 'none' };
  const iconBtn = 'inline-flex items-center justify-center w-7 h-7 pointer-coarse:w-11 pointer-coarse:h-11 rounded-[var(--tblr-radius)] text-[var(--tblr-muted)] hover:bg-[var(--tblr-surface-2)] hover:text-[var(--tblr-text)] disabled:opacity-40 disabled:cursor-not-allowed outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]';

  const colCount = 6 + selectedContacts.length * 2 + 1;

  // Actions d'une ligne regroupées dans un menu « ⋯ » (déplacer, répartir, supprimer),
  // comme le menu de ligne du DPGF, au lieu de deux listes et d'une corbeille.
  const menuLigne = (m: any, isBase: boolean, autresTranches: Tranche[]): ToolbarMenuEntry[] => {
    const entries: ToolbarMenuEntry[] = [];
    if (tranchesOn && autresTranches.length > 0) {
      entries.push({ id: 'h-move', heading: t('fee_tranches_move') });
      autresTranches.forEach(x => entries.push({ id: `move-${x.id}`, label: x.label, onClick: () => onChange(affecterMission(data, m.id, x.id)) }));
      entries.push({ id: 'h-split', heading: t('fee_tranches_split') });
      autresTranches.forEach(x => entries.push({ id: `split-${x.id}`, label: x.label, onClick: () => onChange(dupliquerMissionSurTranche(data, m.id, x.id)) }));
    }
    if (!isBase) {
      if (entries.length) entries.push({ id: 'sep-del', separator: true });
      entries.push({ id: 'delete', label: t('fee_grid_delete_mission'), icon: <IconTrash size={16} />, danger: true, onClick: () => deleteMission(m.id) });
    }
    return entries;
  };

  const renderMissionRow = (m: any) => {
    const isBase = m.category === 'Mission base' && !String(m.id).includes('__');
    const trancheCourante = trancheDeMission(m, tranches);
    const autresTranches = tranches.filter(x => x.id !== trancheCourante.id);
    const missionLabel = [String(m.name || m.id), tranchesOn ? trancheCourante.label : null].filter(Boolean).join(" — ");
    const cellLabel = (column: string) => `${column} — ${missionLabel}`;
    const amt = m.amount || 0;
    const relPct = refAmount > 0 ? (amt / refAmount) * 100 : 0;
    const archPct = m.percentages?.['architect'] ?? 100;
    const archAmt = amt * (archPct / 100);
    let sumPct = archPct;
    selectedContacts.forEach((c: any) => { sumPct += (m.percentages[c.id] || 0); });
    const soldeAmt = amt * ((100 - sumPct) / 100);
    return (
      <tr key={m.id}>
        <td style={tdStyle}>
          <input style={{ ...inputStyle, textAlign: 'left' }} defaultValue={m.name} aria-label={cellLabel(t('fee_grid_designation'))}
            onBlur={e => updateMission(m.id, 'name', e.target.value)} />
        </td>
        <td style={tdStyle}>
          <NumCell style={inputStyle} label={cellLabel(t('fee_grid_amount_ht'))} value={safeNum(amt)} onCommit={v => updateMission(m.id, 'amount', v)} />
        </td>
        <td style={tdStyle}>
          <NumCell style={inputStyle} label={cellLabel(t('fee_grid_rel_pct'))} value={safeNum(relPct)} onCommit={v => handleRelPct(m.id, v)} />
        </td>
        <td style={{ ...tdStyle, textAlign: 'right' }}>{safeNum(soldeAmt).toLocaleString('fr-FR')}</td>
        <td style={tdStyle}>
          <NumCell style={inputStyle} label={cellLabel(`${t('fee_grid_architect')} (%)`)} value={safeNum(archPct)} onCommit={v => updateMissionPct(m.id, 'architect', v)} />
        </td>
        <td style={{ ...tdStyle, textAlign: 'right' }}>{safeNum(archAmt).toLocaleString('fr-FR')}</td>
        {selectedContacts.map((c: any) => {
          const pct = m.percentages[c.id] || 0;
          const cAmt = amt * (pct / 100);
          return (
            <React.Fragment key={c.id}>
              <td style={tdStyle}>
                <NumCell style={inputStyle} label={cellLabel(`${c.name || c.role || c.id} (%)`)} value={safeNum(pct)} onCommit={v => updateMissionPct(m.id, c.id, v)} />
              </td>
              <td style={{ ...tdStyle, textAlign: 'right' }}>{safeNum(cAmt).toLocaleString('fr-FR')}</td>
            </React.Fragment>
          );
        })}
        <td style={{ ...tdStyle, textAlign: 'center', width: 40, padding: '2px 4px' }}>
          {(menuLigne(m, isBase, autresTranches).length > 0) && (
            <ToolbarMenu
              entries={() => menuLigne(m, isBase, autresTranches)}
              onSelect={entry => entry.onClick()}
              align="end"
              ariaLabel={t('fee_grid_row_actions', { name: m.name })}
              title={t('fee_grid_row_actions', { name: m.name })}
              triggerClassName={iconBtn}
              trigger={<IconDots size={16} aria-hidden />}
            />
          )}
        </td>
      </tr>
    );
  };

  const renderTotalRow = (label: string, missions: any[], opts: { key?: string; display?: string } = {}) => {
    const totalAmt = missions.reduce((acc: number, m: any) => acc + (m.amount || 0), 0);
    const relPct = refAmount > 0 ? (totalAmt / refAmount) * 100 : 0;
    // Le sous-total de base doit faire 100 % des honoraires de base : on signale tout écart.
    const relEcart = !tranchesOn && label === 'Sous-total Base' && refAmount > 0 && Math.abs(relPct - 100) > 0.005;
    const totalSolde = missions.reduce((acc: number, m: any) => {
      const mAmt = m.amount || 0;
      const archPct = m.percentages?.['architect'] ?? 100;
      let sumPct = archPct;
      selectedContacts.forEach((c: any) => { sumPct += (m.percentages[c.id] || 0); });
      return acc + mAmt * ((100 - sumPct) / 100);
    }, 0);
    const totalArchAmt = missions.reduce((acc: number, m: any) => acc + (m.amount || 0) * ((m.percentages?.['architect'] ?? 100) / 100), 0);
    return (
      <tr key={opts.key ?? label}>
        <td style={totalStyle}>{opts.display ?? totalLabels[label] ?? label}</td>
        <td style={totalStyle}>{safeNum(totalAmt).toLocaleString('fr-FR')}</td>
        <td
          style={relEcart ? { ...totalStyle, color: 'var(--tblr-danger)' } : totalStyle}
          title={relEcart ? t('fee_grid_base_not_100') : undefined}
        >{safeNum(relPct).toLocaleString('fr-FR')}</td>
        <td style={totalStyle}>{safeNum(totalSolde).toLocaleString('fr-FR')}</td>
        <td style={totalStyle}>—</td>
        <td style={totalStyle}>{safeNum(totalArchAmt).toLocaleString('fr-FR')}</td>
        {selectedContacts.map((c: any) => {
          const cAmt = missions.reduce((acc: number, m: any) => acc + (m.amount || 0) * ((m.percentages[c.id] || 0) / 100), 0);
          return (
            <React.Fragment key={c.id}>
              <td style={totalStyle}>—</td>
              <td style={totalStyle}>{safeNum(cAmt).toLocaleString('fr-FR')}</td>
            </React.Fragment>
          );
        })}
        <td style={totalStyle} />
      </tr>
    );
  };

  const baseMissions = data.missions.filter((m: any) => m.category === 'Mission base');
  const exeMissions = data.missions.filter((m: any) => m.category === 'Mission Exécution');
  const compMissions = data.missions.filter((m: any) => m.category === 'Missions complémentaires');
  const allMissions = [...baseMissions, ...exeMissions, ...compMissions];

  // Remise, arrondi, TVA et TTC : les mêmes que le détail du calcul et le PDF.
  const total = totalHonoraires(doc);
  const lignesNet: Array<[string, number]> = total.netHT === total.brut ? [] : [
    total.remise > 0 ? [t('proposals_fee_discount'), -total.remise] : [t('proposals_fee_rounding'), total.arrondi],
    [t('proposals_fee_net_ht'), total.netHT],
  ];

  return (
    <div className="fee-grid" style={{ overflowX: 'auto' }}>
      <table style={{ borderCollapse: 'collapse', fontSize: '0.8125rem', width: '100%', minWidth: 720 }}>
        <thead>
          <tr>
            <th style={{ ...thStyle, textAlign: 'left', width: '34%', minWidth: 240 }} rowSpan={2}>{t('fee_grid_designation')}</th>
            <th style={{ ...thStyle, width: 110 }} rowSpan={2}>{t('fee_grid_amount_ht')}</th>
            <th style={{ ...thStyle, width: 110 }} rowSpan={2}>{t('fee_grid_rel_pct')}</th>
            <th style={{ ...thStyle, width: 110 }} rowSpan={2}>{t('fee_grid_balance')}</th>
            <th style={{ ...thStyle, textAlign: 'center' }} colSpan={2}>{t('fee_grid_architect')}</th>
            {selectedContacts.map((c: any) => (
              <th key={c.id} style={{ ...thStyle, textAlign: 'center' }} colSpan={2}>{c.name}</th>
            ))}
            <th style={{ ...thStyle, width: 40 }} rowSpan={2} />
          </tr>
          <tr>
            <th style={{ ...thStyle, width: 80 }}>%</th>
            <th style={{ ...thStyle, width: 110 }}>€</th>
            {selectedContacts.map((c: any) => (
              <React.Fragment key={c.id}>
                <th style={{ ...thStyle, width: 80 }}>%</th>
                <th style={{ ...thStyle, width: 110 }}>€</th>
              </React.Fragment>
            ))}
          </tr>
        </thead>
        <tbody>
          {tranchesOn ? (
            <>
              {tranches.map((tr, idx) => {
                const missionsTr = missionsDeTranche(data.missions, tr, tranches);
                const parCategorie = [
                  { cat: 'Mission base', label: t('fee_grid_cat_base') },
                  { cat: 'Mission Exécution', label: t('fee_grid_cat_exe') },
                  { cat: 'Missions complémentaires', label: t('fee_grid_cat_comp') },
                ];
                return (
                  <React.Fragment key={tr.id}>
                    <tr>
                      <td style={trancheStyle} colSpan={colCount}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <input
                            key={`${tr.id}-${tr.label}`} defaultValue={tr.label} aria-label={t('fee_tranches_name')}
                            style={{ ...fieldStyle, width: 280 }}
                            onBlur={e => { if (e.target.value.trim() && e.target.value !== tr.label) onChange(modifierTranche(data, tr.id, { label: e.target.value.trim() })); }}
                          />
                          <select
                            value={tr.type} aria-label={t('fee_tranches_type')} style={{ ...fieldStyle, fontWeight: 500 }}
                            onChange={e => onChange(modifierTranche(data, tr.id, { type: e.target.value as Tranche['type'] }))}
                          >
                            <option value="ferme">{t('fee_tranches_type_firm')}</option>
                            <option value="conditionnelle">{t('fee_tranches_type_cond')}</option>
                          </select>
                          {tr.type === 'conditionnelle' ? (
                            <input
                              key={`${tr.id}-cond`} defaultValue={tr.condition ?? ''} placeholder={t('fee_tranches_condition_ph')}
                              aria-label={t('fee_tranches_condition_ph')}
                              style={{ ...fieldStyle, flex: 1, minWidth: 240, fontWeight: 400 }}
                              onBlur={e => { if (e.target.value !== (tr.condition ?? '')) onChange(modifierTranche(data, tr.id, { condition: e.target.value })); }}
                            />
                          ) : <span style={{ flex: 1 }} />}
                          <button type="button" className={iconBtn} title={t('fee_tranches_up')} aria-label={t('fee_tranches_up')} disabled={idx === 0} onClick={() => onChange(deplacerTranche(data, tr.id, -1))}><IconArrowUp size={16} /></button>
                          <button type="button" className={iconBtn} title={t('fee_tranches_down')} aria-label={t('fee_tranches_down')} disabled={idx === tranches.length - 1} onClick={() => onChange(deplacerTranche(data, tr.id, 1))}><IconArrowDown size={16} /></button>
                          {tranches.length > 1 && (
                            <button type="button" className={`${iconBtn} hover:!text-[var(--tblr-danger)]`} title={t('fee_tranches_remove')} aria-label={t('fee_tranches_remove')} onClick={() => onChange(supprimerTranche(data, tr.id))}><IconTrash size={16} /></button>
                          )}
                        </div>
                      </td>
                    </tr>
                    {parCategorie.map(({ cat, label }) => {
                      const lignes = missionsTr.filter((m: any) => m.category === cat);
                      if (lignes.length === 0) return null;
                      return (
                        <React.Fragment key={cat}>
                          <tr><td style={catStyle} colSpan={colCount}>{label}</td></tr>
                          {lignes.map(renderMissionRow)}
                        </React.Fragment>
                      );
                    })}
                    {missionsTr.length === 0 && (
                      <tr><td style={{ ...tdStyle, fontStyle: 'italic', color: 'var(--tblr-muted)' }} colSpan={colCount}>{t('fee_tranches_empty')}</td></tr>
                    )}
                    {renderTotalRow(tr.label, missionsTr, { key: `total-${tr.id}`, display: t('fee_tranches_total', { label: tr.label }) })}
                  </React.Fragment>
                );
              })}
              {renderTotalRow('TOTAL FERME', tranches.filter(x => x.type === 'ferme').flatMap(x => missionsDeTranche(data.missions, x, tranches)), { key: 'total-ferme', display: t('fee_tranches_total_firm') })}
              {tranches.some(x => x.type === 'conditionnelle') && renderTotalRow('TOTAL CONDITIONNEL', tranches.filter(x => x.type === 'conditionnelle').flatMap(x => missionsDeTranche(data.missions, x, tranches)), { key: 'total-cond', display: t('fee_tranches_total_cond') })}
              {renderTotalRow('TOTAL GENERAL HT', data.missions)}
            </>
          ) : (
            <>
          <tr><td style={catStyle} colSpan={colCount}>{t('fee_grid_cat_base')}</td></tr>
          {baseMissions.map(renderMissionRow)}
          {renderTotalRow('Sous-total Base', baseMissions)}

          <tr><td style={catStyle} colSpan={colCount}>{t('fee_grid_cat_exe')}</td></tr>
          {exeMissions.map(renderMissionRow)}
          {renderTotalRow('Sous-total Exécution', exeMissions)}
          {renderTotalRow('Total Base + Exé', [...baseMissions, ...exeMissions])}

          <tr><td style={catStyle} colSpan={colCount}>{t('fee_grid_cat_comp')}</td></tr>
          {compMissions.map(renderMissionRow)}
          {renderTotalRow('Sous-total Complémentaire', compMissions)}
          {renderTotalRow('TOTAL GENERAL HT', allMissions)}

            </>
          )}

          {lignesNet.map(([libelle, montant]) => (
            <tr key={libelle}>
              <td style={{ ...tdStyle, textAlign: 'right' }}>{libelle}</td>
              <td style={{ ...tdStyle, textAlign: 'right' }}>{montant.toLocaleString('fr-FR')}</td>
              {Array.from({ length: colCount - 2 }).map((_, i) => <td key={i} style={tdStyle} />)}
            </tr>
          ))}
          <tr>
            <td style={{ ...tdStyle, color: 'var(--tblr-muted)', textAlign: 'right' }}>{t('fee_grid_vat', { rate: total.tauxTVA })}</td>
            <td style={{ ...tdStyle, color: 'var(--tblr-muted)', textAlign: 'right' }}>{total.tva.toLocaleString('fr-FR')}</td>
            {Array.from({ length: colCount - 2 }).map((_, i) => <td key={i} style={tdStyle} />)}
          </tr>
          <tr>
            <td style={{ ...tdStyle, fontWeight: 700, textAlign: 'right' }}>{t('fee_grid_total_ttc')}</td>
            <td style={{ ...tdStyle, fontWeight: 700, textAlign: 'right' }}>{total.ttc.toLocaleString('fr-FR')}</td>
            {Array.from({ length: colCount - 2 }).map((_, i) => <td key={i} style={tdStyle} />)}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
