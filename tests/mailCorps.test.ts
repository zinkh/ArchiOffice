import { describe, expect, it } from 'vitest';
import { corpsMail, reponseAvecCitation } from '../server/mailCorps';
import { applyMailSignature } from '../server/mailSignature';

describe('corps des messages sortants', () => {
  it('compose le HTML quand il manque, le texte quand il manque', () => {
    expect(corpsMail({ text: 'Bonjour\n- a' }).html).toMatch(/^<div class="mail-corps".*<ul/);
    expect(corpsMail({ html: '<p>Bonjour</p>' })).toEqual({ html: '<p>Bonjour</p>', text: 'Bonjour' });
  });

  it("remet l'adresse des images masquées à la lecture", () => {
    expect(corpsMail({ html: '<p>x</p><img src="data:image/gif;base64,AA" data-blocked-src="https://ex.fr/logo.png" />' }).html)
      .toContain('<img src="https://ex.fr/logo.png" />');
  });

  it('garde la citation, en HTML comme en texte', () => {
    expect(reponseAvecCitation('<p>R</p>', { contentType: 'html', content: '<html><body lang="fr">Q</body></html>' })).toBe('<html><body lang="fr"><p>R</p>Q</body></html>');
    expect(reponseAvecCitation('<p>R</p>', { contentType: 'text', content: 'a < b' })).toContain('a &lt; b');
  });

  it('ne double pas une signature déjà présente, quelle que soit la mise en page', () => {
    const html = '<p>Bonjour</p><p>Khaldoun</p><p>AAZS</p>';
    expect(applyMailSignature({ html }, 'Khaldoun\nAAZS').html).toBe(html);
  });
});
