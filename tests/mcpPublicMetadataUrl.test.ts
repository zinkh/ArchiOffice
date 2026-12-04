// Le 401 de POST /mcp publie, dans WWW-Authenticate, l'adresse que le client MCP suit
// pour lancer l'autorisation (resource_metadata). Elle doit être l'adresse PUBLIQUE de
// l'instance, jamais la boucle locale que les outils utilisent pour rappeler l'API.
//
// Aucune donnée réelle : faux Express, aucun jeton, aucune base.
import { describe, expect, it } from 'vitest';
import { registerMcpEndpoint } from '../packages/archioffice-agents/src/server/mcp/httpServer';

/** Appelle le gestionnaire POST /mcp sans jeton et rend l'en-tête WWW-Authenticate et le statut. */
async function unauthorizedCall(register: (app: any) => void) {
  const handlers: Record<string, (req: any, res: any) => Promise<unknown> | unknown> = {};
  const app = {
    post: (path: string, h: any) => { handlers[`POST ${path}`] = h; },
    get: (path: string, h: any) => { handlers[`GET ${path}`] = h; },
    delete: (path: string, h: any) => { handlers[`DELETE ${path}`] = h; },
  };
  register(app);

  const headers: Record<string, string> = {};
  let status = 0;
  const res: any = {
    set: (k: string, v: string) => { headers[k.toLowerCase()] = v; return res; },
    setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; return res; },
    status: (s: number) => { status = s; return res; },
    json: () => res,
  };
  await handlers['POST /mcp']({ headers: {}, body: {} }, res);
  return { status, wwwAuthenticate: headers['www-authenticate'] };
}

describe('POST /mcp sans jeton : adresse publiée dans WWW-Authenticate', () => {
  it("renvoie l'adresse publique, pas la boucle locale, quand elle est fournie", async () => {
    const { status, wwwAuthenticate } = await unauthorizedCall(app =>
      registerMcpEndpoint(app, {}, 'http://127.0.0.1:8080', 'https://www.archioffice.fr'));
    expect(status).toBe(401);
    expect(wwwAuthenticate).toBe('Bearer resource_metadata="https://www.archioffice.fr/.well-known/oauth-protected-resource"');
    expect(wwwAuthenticate).not.toContain('127.0.0.1');
  });

  it("ignore une barre oblique finale sur l'adresse publique", async () => {
    const { wwwAuthenticate } = await unauthorizedCall(app =>
      registerMcpEndpoint(app, {}, 'http://127.0.0.1:8080', 'https://www.archioffice.fr/'));
    expect(wwwAuthenticate).toBe('Bearer resource_metadata="https://www.archioffice.fr/.well-known/oauth-protected-resource"');
  });

  it("retombe sur l'adresse de base quand aucune adresse publique n'est donnée", async () => {
    const { wwwAuthenticate } = await unauthorizedCall(app =>
      registerMcpEndpoint(app, {}, 'http://127.0.0.1:8080'));
    expect(wwwAuthenticate).toBe('Bearer resource_metadata="http://127.0.0.1:8080/.well-known/oauth-protected-resource"');
  });
});
