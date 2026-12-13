import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DUREE_MISSION_PAR_DEFAUT_JOURS, planifierProposition } from '../lib/proposalExport';
import type { Tranche } from '../lib/tranches';
import {
  ajouterPersonnalise, libelleJour, modifierPersonnalise, parsePlanning, reperePeriode, retirerPersonnalise,
  serializePlanning, toIsoDate, withOverride, type ProposalPlanning,
} from '../lib/proposalPlanning';

interface Mission { id: string; name: string; category?: string; tranche_id?: string }

interface ProposalGanttProps {
  missions: Mission[];
  /** Tranches fermes et conditionnelles : chaque tranche démarre à la fin de la précédente. */
  tranches?: Tranche[];
  /** JSON enregistré dans `proposals.planning`. */
  planning: string | null | undefined;
  onChange: (planning: string | null) => void;
}

const ROW_H = 36;
const DAYS_PER_MONTH = 30;
const inputCls = 'w-full px-1.5 py-1 rounded border border-[var(--tblr-border)] bg-[var(--tblr-surface)] text-xs';

/**
 * Planning prévisionnel d'une proposition : le même calcul que l'export PDF
 * (`planifierProposition`), avec des réglages manuels (durée, jour de début) enregistrés dans la
 * proposition, des tâches et jalons ajoutés hors honoraires (durée d'instruction...) et le choix
 * de l'axe (M1, M2... ou dates réelles). Les barres se déplacent (début) et s'étirent (durée) à la souris.
 */
export default function ProposalGantt({ missions, tranches, planning, onChange }: ProposalGanttProps) {
  const { t } = useTranslation();
  const settings = useMemo(() => parsePlanning(planning), [planning]);
  const items = useMemo(
    () => planifierProposition(
      missions.map(m => ({ id: m.id, designation: m.name, trancheId: m.tranche_id })),
      tranches ?? [],
      settings,
      DUREE_MISSION_PAR_DEFAUT_JOURS,
    ),
    [missions, tranches, settings],
  );
  const chartRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<null | { id: string; kind: 'move' | 'resize'; startX: number; debut: number; duree: number }>(null);

  useLayoutEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [items.length]);

  const totalDays = Math.max(DAYS_PER_MONTH, ...items.map(i => i.debutJours + i.dureeJours));
  const months = Math.min(36, Math.ceil(totalDays / DAYS_PER_MONTH) + 1);
  const axisDays = months * DAYS_PER_MONTH;
  const px = (days: number) => (width > 0 ? (days / axisDays) * width : 0);
  // « c_<mission> » pour une mission des honoraires, « x_<id> » pour une tâche ou un jalon ajouté.
  const idOf = (itemId: string) => itemId.replace(/^[cx]_/, '');

  const update = (next: ProposalPlanning) => onChange(serializePlanning(next));
  const setDuree = (itemId: string, custom: boolean, value: number) => {
    const days = Number.isFinite(value) && value > 0 ? Math.round(value) : undefined;
    if (custom) update(modifierPersonnalise(settings, idOf(itemId), { duree: days ?? 1 }));
    else update(withOverride(settings, idOf(itemId), { duree: days }));
  };
  const setDebut = (itemId: string, custom: boolean, value: number | undefined) => {
    const day = value === undefined || !Number.isFinite(value) || value < 0 ? undefined : Math.round(value);
    if (custom) update(modifierPersonnalise(settings, idOf(itemId), { debut: day ?? 0 }));
    else update(withOverride(settings, idOf(itemId), { debut: day }));
  };
  const itemById = new Map(items.map(i => [i.id, i]));

  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag || width <= 0) return;
    const custom = !!itemById.get(drag.id)?.personnalise;
    const deltaDays = Math.round(((e.clientX - drag.startX) / width) * axisDays);
    if (drag.kind === 'move') setDebut(drag.id, custom, Math.max(0, drag.debut + deltaDays));
    else if (!itemById.get(drag.id)?.jalon) setDuree(drag.id, custom, Math.max(1, drag.duree + deltaDays));
  };
  const endDrag = () => setDrag(null);

  const setAffichage = (affichage: 'mois' | 'dates') =>
    update({ ...settings, affichage, dateDebut: settings.dateDebut ?? (affichage === 'dates' ? toIsoDate(new Date()) : undefined) });

  const rowOf = new Map(items.map((i, idx) => [i.id, idx]));
  const arrows = settings.showDependencies
    ? items.flatMap(i => {
        const from = i.apres ? items[rowOf.get(i.apres) ?? -1] : undefined;
        if (!from) return [];
        const y1 = (rowOf.get(from.id)! + 0.5) * ROW_H;
        const y2 = (rowOf.get(i.id)! + 0.5) * ROW_H;
        const x1 = px(from.debutJours + from.dureeJours);
        const x2 = px(i.debutJours);
        const mid = Math.max(x1 + 6, Math.min(x2 - 6, (x1 + x2) / 2));
        return [{ key: i.id, d: `M${x1},${y1} H${mid} V${y2} H${x2}`, x2, y2 }];
      })
    : [];

  return (
    <div className="rounded-lg border border-[var(--tblr-border)] bg-[var(--tblr-surface)] p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs text-[var(--tblr-text)]">
          <input
            type="checkbox"
            checked={settings.showDependencies}
            onChange={e => update({ ...settings, showDependencies: e.target.checked })}
          />
          {t('proposals_gantt_arrows')}
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-[var(--tblr-text)]">
            {t('proposals_gantt_axis')}
            <select
              className={`${inputCls} w-auto`}
              value={settings.affichage}
              onChange={e => setAffichage(e.target.value === 'dates' ? 'dates' : 'mois')}
            >
              <option value="mois">{t('proposals_gantt_axis_months')}</option>
              <option value="dates">{t('proposals_gantt_axis_dates')}</option>
            </select>
          </label>
          {settings.affichage === 'dates' && (
            <label className="flex items-center gap-2 text-xs text-[var(--tblr-text)]">
              {t('proposals_gantt_start_date')}
              <input
                type="date"
                className={`${inputCls} w-auto`}
                value={settings.dateDebut ?? ''}
                onChange={e => update({ ...settings, dateDebut: e.target.value || undefined })}
              />
            </label>
          )}
          <button
            type="button"
            disabled={Object.keys(settings.items).length === 0}
            onClick={() => update({ ...settings, items: {} })}
            className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-primary)] disabled:opacity-40"
          >
            {t('proposals_gantt_reset')}
          </button>
        </div>
      </div>
      <p className="text-[0.6875rem] text-[var(--tblr-muted)]">{t('proposals_gantt_hint')}</p>

      {items.length === 0 && <p className="text-xs text-[var(--tblr-muted)]">{t('proposals_gantt_empty')}</p>}

      {items.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-[340px_1fr] gap-4">
          <div>
            <div className="grid grid-cols-[1fr_64px_64px] gap-2 text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)] pb-1" style={{ height: 24 }}>
              <span>{t('proposals_gantt_mission')}</span><span>{t('proposals_gantt_duration')}</span><span>{t('proposals_gantt_start')}</span>
            </div>
            {items.map(i => {
              const mid = idOf(i.id);
              const custom = !!i.personnalise;
              const manualStart = custom || settings.items[mid]?.debut !== undefined;
              return (
                <div key={i.id} className="grid grid-cols-[1fr_64px_64px] gap-2 items-center" style={{ height: ROW_H }}>
                  {custom ? (
                    <span className="flex items-center gap-1 min-w-0">
                      <input
                        type="text" maxLength={120} aria-label={t('proposals_gantt_custom_name')}
                        placeholder={i.jalon ? t('proposals_gantt_milestone') : t('proposals_gantt_task')}
                        className={inputCls}
                        value={settings.custom.find(c => c.id === mid)?.nom ?? ''}
                        onChange={e => update(modifierPersonnalise(settings, mid, { nom: e.target.value }))}
                      />
                      <button
                        type="button" aria-label={`${t('proposals_gantt_remove')} ${i.mission}`} title={t('proposals_gantt_remove')}
                        className="shrink-0 px-1.5 text-sm leading-none text-[var(--tblr-muted)] hover:text-[var(--tblr-danger)]"
                        onClick={() => update(retirerPersonnalise(settings, mid))}
                      >×</button>
                    </span>
                  ) : (
                    <span className="truncate text-xs text-[var(--tblr-text)]" title={i.mission}>{i.mission}</span>
                  )}
                  {i.jalon ? (
                    <span className="text-[0.6875rem] text-[var(--tblr-muted)]">{t('proposals_gantt_milestone')}</span>
                  ) : (
                    <input
                      type="number" min={1} aria-label={`${t('proposals_gantt_duration')} ${i.mission}`}
                      className={inputCls}
                      value={i.dureeJours}
                      onChange={e => setDuree(i.id, custom, Number(e.target.value))}
                    />
                  )}
                  <input
                    type="number" min={0} aria-label={`${t('proposals_gantt_start')} ${i.mission}`}
                    title={manualStart ? t('proposals_gantt_start_manual') : t('proposals_gantt_start_auto')}
                    className={`w-full px-1.5 py-1 rounded border bg-[var(--tblr-surface)] text-xs ${manualStart ? 'border-[var(--tblr-primary)]' : 'border-[var(--tblr-border)]'}`}
                    value={i.debutJours}
                    onChange={e => setDebut(i.id, custom, e.target.value === '' ? undefined : Number(e.target.value))}
                  />
                </div>
              );
            })}
          </div>

          <div className="overflow-x-auto">
            <div ref={chartRef} className="relative min-w-[420px]" onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerLeave={endDrag}>
              <div className="relative border-b border-[var(--tblr-border)]" style={{ height: 24 }}>
                {Array.from({ length: months }, (_, m) => (
                  <span key={m} className="absolute text-[0.6875rem] text-[var(--tblr-muted)] whitespace-nowrap" style={{ left: px(m * DAYS_PER_MONTH) + 2 }}>
                    {reperePeriode(settings, m)}
                  </span>
                ))}
              </div>
              <div className="relative" style={{ height: items.length * ROW_H }}>
                {Array.from({ length: months + 1 }, (_, m) => (
                  <div key={m} className="absolute top-0 bottom-0 border-l border-[var(--tblr-border)] opacity-60" style={{ left: px(m * DAYS_PER_MONTH) }} />
                ))}
                {items.map((i, idx) => {
                  const custom = !!i.personnalise;
                  const grab = drag?.id === i.id ? 'grabbing' : 'grab';
                  const start = (e: React.PointerEvent, kind: 'move' | 'resize') => {
                    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
                    setDrag({ id: i.id, kind, startX: e.clientX, debut: i.debutJours, duree: i.dureeJours });
                  };
                  const label = t('proposals_gantt_bar_label', { mission: i.mission, start: libelleJour(settings, i.debutJours), days: i.dureeJours });
                  if (i.jalon) {
                    // Un jalon n'a pas de durée : un losange posé sur sa date.
                    return (
                      <div
                        key={i.id} role="img" aria-label={label} title={`${i.mission} (${libelleJour(settings, i.debutJours)})`}
                        className="absolute bg-[var(--tblr-text)] select-none touch-none"
                        style={{ left: px(i.debutJours) - 7, top: idx * ROW_H + ROW_H / 2 - 7, width: 14, height: 14, transform: 'rotate(45deg)', cursor: grab }}
                        onPointerDown={e => start(e, 'move')}
                      />
                    );
                  }
                  return (
                    <div
                      key={i.id}
                      role="img"
                      aria-label={label}
                      className={`absolute rounded text-white text-[0.6875rem] font-bold flex items-center overflow-hidden select-none touch-none ${custom ? 'bg-[var(--tblr-muted)]' : 'bg-[var(--tblr-primary)]'}`}
                      style={{ left: px(i.debutJours), width: Math.max(px(i.dureeJours), 6), top: idx * ROW_H + 6, height: ROW_H - 12, cursor: grab }}
                      onPointerDown={e => start(e, 'move')}
                    >
                      <span className="truncate px-1.5 pointer-events-none">{i.mission}</span>
                      <span
                        className="absolute right-0 top-0 bottom-0 w-2 bg-black/20"
                        style={{ cursor: 'ew-resize' }}
                        onPointerDown={e => { e.stopPropagation(); start(e, 'resize'); }}
                      />
                    </div>
                  );
                })}
                {arrows.length > 0 && width > 0 && (
                  <svg className="absolute inset-0 pointer-events-none" width={width} height={items.length * ROW_H} aria-hidden="true">
                    {arrows.map(a => (
                      <g key={a.key} stroke="var(--tblr-text)" fill="none" strokeWidth={1.2}>
                        <path d={a.d} />
                        <path d={`M${a.x2 - 5},${a.y2 - 3.5} L${a.x2},${a.y2} L${a.x2 - 5},${a.y2 + 3.5} Z`} fill="var(--tblr-text)" />
                      </g>
                    ))}
                  </svg>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" className="btn btn-secondary" onClick={() => update(ajouterPersonnalise(settings, 'tache', '', 0))}>
          {t('proposals_gantt_add_task')}
        </button>
        <button type="button" className="btn btn-secondary" onClick={() => update(ajouterPersonnalise(settings, 'jalon', '', 0))}>
          {t('proposals_gantt_add_milestone')}
        </button>
        <span className="text-[0.6875rem] text-[var(--tblr-muted)]">{t('proposals_gantt_custom_hint')}</span>
      </div>
    </div>
  );
}
