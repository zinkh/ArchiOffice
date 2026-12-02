// ── Date et heure limite de remise d'un appel d'offres ───────────────────────
// `tenders.submission_deadline` reste une date seule (`AAAA-MM-JJ`), lue telle quelle par les tris, les
// alertes et les exports. L'heure vit à part dans `tenders.submission_time` (`HH:mm`, facultative) :
// une fiche sans heure s'affiche comme avant. Logique pure, testée.

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Heure `HH:mm` valide (24 h), sinon `null`. Accepte « 12h00 », « 9:5 » et « 12:00:00 » en entrée. */
export function normalizeSubmissionTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = /^\s*(\d{1,2})\s*[:hH]\s*(\d{1,2})?(?::\d{2})?\s*$/.exec(value);
  if (!m) return null;
  const hh = m[1].padStart(2, '0');
  const mm = (m[2] ?? '00').padStart(2, '0');
  const time = `${hh}:${mm}`;
  return TIME_RE.test(time) ? time : null;
}

/** « 12h00 » à partir de `12:00`. */
export function formatSubmissionTime(time: string | null | undefined): string {
  const t = normalizeSubmissionTime(time);
  return t ? t.replace(':', 'h') : '';
}

/**
 * Date limite lisible : « 12/01/2027 » ou « 12/01/2027 à 12h00 ». `—` sans date.
 * `at` est le mot de liaison traduit (« à » / « at »).
 */
export function formatSubmissionDeadline(
  date: string | null | undefined,
  time: string | null | undefined,
  locale?: string,
  at = 'à',
): string {
  if (!date) return '—';
  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return '—';
  const day = parsed.toLocaleDateString(locale);
  const hour = formatSubmissionTime(time);
  return hour ? `${day} ${at} ${hour}` : day;
}
