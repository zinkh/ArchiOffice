// Envoi réel (nodemailer non simulé) vers un petit serveur SMTP local : nodemailer 11 refuse les
// adresses mal formées qu'il réparait auparavant. On vérifie les formes que l'application construit.
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import nodemailer from 'nodemailer';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fakeSupabaseAdmin, makeTenant } from './testServer';
import { envoyerMailCabinet } from '../server/doe/mail';

let server: net.Server;
let port: number;
let commandes: string[] = [];

function repondre(socket: net.Socket) {
  let tampon = '';
  let corps = false;
  socket.on('error', () => undefined);
  socket.write('220 test\r\n');
  socket.on('data', chunk => {
    tampon += chunk.toString('utf8');
    for (let i = tampon.indexOf('\r\n'); i >= 0; i = tampon.indexOf('\r\n')) {
      const ligne = tampon.slice(0, i);
      tampon = tampon.slice(i + 2);
      if (corps) {
        if (ligne === '.') { corps = false; socket.write('250 ok\r\n'); }
      } else if (ligne.startsWith('EHLO')) socket.write('250-test\r\n250 AUTH PLAIN\r\n');
      else if (ligne.startsWith('AUTH')) socket.write('235 ok\r\n');
      else if (ligne === 'DATA') { corps = true; socket.write('354 go\r\n'); }
      else if (ligne === 'QUIT') socket.end('221 bye\r\n');
      else {
        if (/^(MAIL|RCPT)/.test(ligne)) commandes.push(ligne.replace(/>.*/, '>'));
        socket.write('250 ok\r\n');
      }
    }
  });
}

beforeAll(async () => {
  server = net.createServer(repondre);
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  port = (server.address() as AddressInfo).port;
});
afterAll(() => { server.close(); });
beforeEach(() => { commandes = []; });

function envoyer(options: Record<string, unknown>) {
  const transporter = nodemailer.createTransport({ host: '127.0.0.1', port, secure: false, auth: { user: 'u', pass: 'p' } });
  return transporter.sendMail({ from: '"ArchiOffice" <agence@aazs.test>', subject: 's', text: 't', ...options });
}

describe('envoi SMTP réel : adresses des destinataires', () => {
  it.each([
    ['une adresse seule', 'x@y.test', ['x@y.test']],
    ['des virgules', 'x@y.test, z@y.test', ['x@y.test', 'z@y.test']],
    ['des points-virgules', 'x@y.test; z@y.test', ['x@y.test', 'z@y.test']],
    ['un nom et une adresse', 'Jean Dupont <x@y.test>', ['x@y.test']],
    ['un nom avec virgule', 'Dupont, Jean <x@y.test>', ['x@y.test']],
    ['un nom avec parenthèses', 'SARL X (lot 3) <x@y.test>', ['x@y.test']],
  ])('accepte %s', async (_cas, to, attendus) => {
    await envoyer({ to });
    expect(commandes).toEqual(['MAIL FROM:<agence@aazs.test>', ...attendus.map(a => `RCPT TO:<${a}>`)]);
  });

  it('signale un destinataire inutilisable sans bloquer les autres', async () => {
    const info = await envoyer({ to: 'jean dupont, z@y.test' });
    expect(info.rejected).toHaveLength(1);
    expect(commandes).toContain('RCPT TO:<z@y.test>');
  });

  it('échoue quand aucun destinataire n\'est valable', async () => {
    await expect(envoyer({ to: 'x@y.test Jean' })).rejects.toMatchObject({ code: 'EENVELOPE' });
    expect(commandes).toEqual([]);
  });
});

describe('envoi SMTP réel : nom du cabinet dans l\'expéditeur', () => {
  it.each(["Agence d'Architecture É & Cie", 'Atelier "Zoméno"', 'AAZS \\'])('part avec le nom %s', async agency_name => {
    const tenantId = makeTenant();
    fakeSupabaseAdmin.seed('settings', [{
      id: `smtp-${tenantId}`, tenant_id: tenantId, agency_name, email: 'agence@aazs.test',
      smtp_host: '127.0.0.1', smtp_port: port, smtp_user: 'agence@aazs.test', smtp_pass: 'p',
    }]);
    const resultat = await envoyerMailCabinet(fakeSupabaseAdmin, tenantId, { to: 'x@y.test', subject: 's', html: '<p>t</p>' });
    expect(resultat).toEqual({ ok: true });
    expect(commandes).toEqual(['MAIL FROM:<agence@aazs.test>', 'RCPT TO:<x@y.test>']);
  });
});
