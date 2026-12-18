import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Le faux Supabase des tests n'applique pas les contraintes CHECK : ce test vérifie que
// chaque type d'événement écrit par le code est accepté par la dernière contrainte
// agent_mission_events_kind_check des migrations (incident « Enregistrer la correction »).
const root = join(__dirname, '..');

function allowedKinds(): Set<string> {
  const files = readdirSync(join(root, 'supabase')).filter((f) => f.startsWith('migrate_') && f.endsWith('.sql')).sort();
  let last = '';
  for (const f of files) {
    const sql = readFileSync(join(root, 'supabase', f), 'utf8');
    const m = sql.match(/agent_mission_events_kind_check\s*\n?\s*CHECK \(kind IN \(([^)]*)\)\)/);
    if (m) last = m[1];
  }
  if (!last) {
    const base = readFileSync(join(root, 'supabase', 'migrate_agent_missions.sql'), 'utf8');
    last = base.match(/kind TEXT NOT NULL CHECK \(kind IN \(([^)]*)\)\)/)![1];
  }
  return new Set([...last.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
}

function usedKinds(): Set<string> {
  const files = ['server/agentMissions.ts', 'server/routes/agentMissions.ts', 'server/routes/agentMissionActions.ts'];
  const kinds = new Set<string>();
  for (const f of files) {
    const src = readFileSync(join(root, f), 'utf8');
    for (const m of src.matchAll(/missionEvent(?:AfterAction)?\(\s*db,\s*\w+,\s*([^,]+),/g)) {
      for (const k of m[1].matchAll(/'([a-z_]+)'/g)) kinds.add(k[1]);
    }
  }
  return kinds;
}

describe('journal des missions : types d\'événement', () => {
  it('chaque type écrit par le code est autorisé par la contrainte en base', () => {
    const allowed = allowedKinds();
    const used = usedKinds();
    expect(used.size).toBeGreaterThan(5);
    expect([...used].filter((k) => !allowed.has(k))).toEqual([]);
  });
});
