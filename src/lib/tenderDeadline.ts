// Keep date-only entries free of an implied midnight. Display zoned imports in local time.
export function deadlineParts(value?: string | null) {
  if (!value) return { date: '', time: '' };
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return { date: value, time: '' };
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return { date: '', time: '' };
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

export function formatDeadline(value?: string | null) {
  const { date, time } = deadlineParts(value);
  return date ? [date.split('-').reverse().join('/'), time].filter(Boolean).join(' · ') : '—';
}
