import { describe, expect, it } from 'vitest';
import { texteMailEnHtml } from '../mailTexteHtml';

describe('texte d\'un mail en HTML', () => {
  it('rend le lien de dépôt cliquable et garde les retours à la ligne', () => {
    const html = texteMailEnHtml('Votre espace :\nhttps://archioffice.fr/depot/abc-DEF_1\nMerci');
    expect(html).toContain('<br><a href="https://archioffice.fr/depot/abc-DEF_1" ');
    expect(html).toContain('>https://archioffice.fr/depot/abc-DEF_1</a><br>Merci</p>');
  });

  it('laisse la ponctuation hors du lien et échappe le reste', () => {
    const html = texteMailEnHtml('<b>Voir</b> https://ex.fr/a?x=1&y=2.');
    expect(html).toContain('&lt;b&gt;Voir&lt;/b&gt;');
    expect(html).toContain('href="https://ex.fr/a?x=1&amp;y=2"');
    expect(html).toMatch(/<\/a>\.<\/p>$/);
  });

  it('n\'active que http et https', () => {
    expect(texteMailEnHtml('javascript:alert(1)')).toBe('<p>javascript:alert(1)</p>');
  });
});
