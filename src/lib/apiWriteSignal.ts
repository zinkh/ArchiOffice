// Signal émis après chaque écriture réussie sur l'API (authInterceptor.ts) : un compteur affiché ailleurs dans
// l'écran se relit sans que chaque formulaire ait à le prévenir.
export const API_WRITE_EVENT = 'archioffice:api-write';

export function signalApiWrite(url: string, method: string | undefined, ok: boolean): void {
  if (!ok || !url.startsWith('/api/') || !/^(POST|PUT|PATCH|DELETE)$/i.test(method ?? 'GET')) return;
  window.dispatchEvent(new CustomEvent(API_WRITE_EVENT, { detail: { url } }));
}
