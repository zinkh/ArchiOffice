// Alerte « authentifications à refaire » du client Electron (electron/authNotice.cjs) et retrait des secrets de
// settings de la synchronisation (server/settingsSecrets.ts), issue #768.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { SETTINGS_SECRET_COLUMNS, fetchSettingsForSync, stripSettingsSecrets } from '../server/settingsSecrets';

const require = createRequire(import.meta.url);
const notice = require('../electron/authNotice.cjs');

describe('alerte « authentifications à refaire » (electron/authNotice.cjs)', () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auth-notice-')); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const makeDialog = () => ({ showMessageBox: vi.fn().mockResolvedValue({ response: 0 }) });

  it('s\'affiche au premier lancement (installation ou mise à jour), puis plus jamais', async () => {
    const dialog = makeDialog();
    expect(await notice.showAuthNoticeOnce({ dialog, win: null, userDataDir: dir })).toBe(true);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    const opts = dialog.showMessageBox.mock.calls[0][0];
    expect(opts.title).toBe('Authentifications à refaire');
    expect(opts.detail).toMatch(/SMTP/);
    expect(opts.detail).toMatch(/Zoho/);

    expect(await notice.showAuthNoticeOnce({ dialog, win: null, userDataDir: dir })).toBe(false);
    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
  });

  it('se rattache à la fenêtre principale quand elle existe', async () => {
    const dialog = makeDialog();
    const win = { isDestroyed: () => false };
    await notice.showAuthNoticeOnce({ dialog, win, userDataDir: dir });
    expect(dialog.showMessageBox.mock.calls[0][0]).toBe(win);
  });

  it('se réaffiche pour un nouvel identifiant d\'alerte, sans effacer les précédents', () => {
    notice.markAuthNoticeSeen(dir, 'ancienne-alerte');
    notice.markAuthNoticeSeen(dir);
    expect(notice.hasSeenAuthNotice(dir, 'ancienne-alerte')).toBe(true);
    expect(notice.hasSeenAuthNotice(dir)).toBe(true);
    expect(notice.hasSeenAuthNotice(dir, 'nouvelle-alerte')).toBe(false);
  });

  it('ne lève jamais : un fichier d\'état illisible ou une boîte de dialogue en échec ne bloquent pas le démarrage', async () => {
    fs.writeFileSync(path.join(dir, 'auth-notice.json'), '{pas du json');
    const dialog = { showMessageBox: vi.fn().mockRejectedValue(new Error('boom')) };
    const log = vi.fn();
    await expect(notice.showAuthNoticeOnce({ dialog, win: null, userDataDir: dir, log })).resolves.toBe(false);
    expect(log).toHaveBeenCalled();
  });

  it('ajoute l\'avertissement à la boîte de dialogue de mise à jour', () => {
    expect(notice.AUTH_NOTICE_UPDATE_SUFFIX).toMatch(/refaire vos authentifications/);
  });

  it('electron/main.cjs branche bien l\'alerte (mise à jour et premier affichage de la fenêtre)', () => {
    const main = fs.readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8');
    expect(main).toContain("require('./authNotice.cjs')");
    expect(main).toContain('+ AUTH_NOTICE_UPDATE_SUFFIX');
    expect(main).toMatch(/showAuthNoticeOnce\(\{ dialog, win: mainWindow/);
  });
});

describe('secrets de settings hors de la synchronisation (server/settingsSecrets.ts)', () => {
  const row = { id: 's1', tenant_id: 't1', agency_name: 'Cabinet', smtp_host: 'smtp.exemple.fr', smtp_pass: 'x', ragic_api_key: 'y' };

  it('retire les secrets de settings et laisse les autres tables intactes', () => {
    const stripped = stripSettingsSecrets('settings', row);
    expect(stripped).toEqual({ id: 's1', tenant_id: 't1', agency_name: 'Cabinet', smtp_host: 'smtp.exemple.fr' });
    expect(row.smtp_pass).toBe('x'); // pas de mutation
    expect(stripSettingsSecrets('contacts', row)).toBe(row);
  });

  it('retire les 12 colonnes de secrets', () => {
    const full = Object.fromEntries(SETTINGS_SECRET_COLUMNS.map((c) => [c, 'v']));
    expect(SETTINGS_SECRET_COLUMNS).toHaveLength(12);
    expect(stripSettingsSecrets('settings', { id: 's1', ...full })).toEqual({ id: 's1' });
  });

  it('utilise la fonction du cloud quand elle existe, sans jamais renvoyer de secret', async () => {
    const select = vi.fn();
    const client: any = { rpc: vi.fn().mockResolvedValue({ data: [{ ...row }], error: null }), from: select };
    const rows = await fetchSettingsForSync(client, 't1');
    expect(rows).toHaveLength(1);
    expect(rows[0]).not.toHaveProperty('smtp_pass');
    expect(select).not.toHaveBeenCalled();
  });

  it('retombe sur la lecture directe, dépouillée, tant que la fonction du cloud n\'existe pas', async () => {
    const eq = vi.fn().mockResolvedValue({ data: [{ ...row }], error: null });
    const client: any = {
      rpc: vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'introuvable' } }),
      from: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ eq }) }),
    };
    const rows = await fetchSettingsForSync(client, 't1');
    expect(rows[0]).not.toHaveProperty('ragic_api_key');
    expect(rows[0].agency_name).toBe('Cabinet');
  });

  it('la liste TypeScript, SECRET_COLS du serveur et la migration du journal restent identiques', () => {
    const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrate_zz_sync_log_strip_settings_secrets.sql'), 'utf8');
    for (const col of SETTINGS_SECRET_COLUMNS) expect(migration).toContain(`'${col}'`);
    const route = fs.readFileSync(path.join(__dirname, '../server/routes/settings.ts'), 'utf8');
    expect(route).toContain('const SECRET_COLS = SETTINGS_SECRET_COLUMN_SET;');
  });
});
