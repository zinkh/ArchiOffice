import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchLinkPreview, readPreviewMeta } from '../server/linkPreviewImage';

const fetchBinary = vi.hoisted(() => vi.fn());
vi.mock('@zinkh/archioffice-agents/server', () => ({ fetchBinaryUrlSafely: fetchBinary }));
afterEach(() => { fetchBinary.mockReset(); });

const file = (body: string, contentType: string, url = 'https://exemple.fr/page') => ({ url, buffer: Buffer.from(body), contentType, fileName: '' });

describe('Aperçu d’un lien partagé', () => {
  it('lit le titre et l’image, quel que soit l’ordre des attributs, en adresse absolue', () => {
    const html = `<title>Repli</title><meta content='Pavillon &amp; bois' property='og:title'><meta property="og:image" content="/img/a.jpg?w=1&amp;h=2">`;
    expect(readPreviewMeta(html, 'https://exemple.fr/page')).toEqual({ title: 'Pavillon & bois', imageUrl: 'https://exemple.fr/img/a.jpg?w=1&h=2' });
  });

  it('se passe d’image quand il n’y en a pas ou que son adresse n’est pas http', () => {
    expect(readPreviewMeta('<title>Page</title>', 'https://exemple.fr')).toEqual({ title: 'Page', imageUrl: null });
    expect(readPreviewMeta('<meta property="og:image" content="data:image/png;base64,AA">', 'https://exemple.fr').imageUrl).toBeNull();
  });

  it('télécharge l’image de la page', async () => {
    fetchBinary.mockResolvedValueOnce(file('<meta property="og:image" content="https://cdn.exemple.fr/a.webp">', 'text/html'))
      .mockResolvedValueOnce(file('octets', 'image/webp'));
    const preview = await fetchLinkPreview('https://exemple.fr/page');
    expect(preview.image).toMatchObject({ contentType: 'image/webp', fileName: 'apercu.webp' });
  });

  it('refuse un SVG et ne lève jamais d’erreur', async () => {
    fetchBinary.mockResolvedValueOnce(file('<svg/>', 'image/svg+xml'));
    expect((await fetchLinkPreview('https://exemple.fr/a.svg')).image).toBeNull();
    fetchBinary.mockRejectedValueOnce(new Error('Adresse IP non autorisée'));
    expect(await fetchLinkPreview('http://127.0.0.1/')).toEqual({ title: null, image: null });
  });
});
