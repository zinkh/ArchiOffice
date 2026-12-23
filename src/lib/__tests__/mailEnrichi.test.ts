// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { mailHtmlEnTexte, stylerMailHtml, texteMailEnHtml } from '../mailTexteHtml';
import { ENTETE_DOSSIER_PARTAGE as ENTETE, ajouterAuCorpsHtml, retirerDuCorpsHtml } from '../dossierPartageMail';

const TEXTE = 'Bonjour,\n\nVoici les pièces :\n- Plan RDC\n- Notice\n\n3. Suite\n4. Fin\n\nCordialement,\nKhaldoun\n\nLe 12/12, Paul a écrit :\n> Bonjour\n> Merci';

describe('mail en HTML enrichi', () => {
  it('compose paragraphes, listes, titres, gras, italique et citation', () => {
    const html = texteMailEnHtml(`## Objet\n${TEXTE}\n**Important** et *urgent*`);
    expect(html).toContain('<h2>Objet</h2>');
    expect(html).toContain('<ul><li><p>Plan RDC</p></li><li><p>Notice</p></li></ul>');
    expect(html).toContain('<ol start="3"><li><p>Suite</p></li>');
    expect(html).toContain('<p>Cordialement,<br>Khaldoun</p>');
    expect(html).toContain('<blockquote><p>Bonjour<br>Merci</p></blockquote>');
    expect(html).toContain('<strong>Important</strong> et <em>urgent</em>');
  });

  it('ne prend pas un calcul ou une référence pour de la mise en forme', () => {
    expect(texteMailEnHtml('5*3*2 et a_b_c, -10 %')).toBe('<p>5*3*2 et a_b_c, -10 %</p>');
    expect(texteMailEnHtml('---------- Message transféré ----------')).toContain('<p>----------');
  });

  it("n'ouvre ni script ni adresse autre que http(s)", () => {
    expect(texteMailEnHtml('[x](javascript:alert(1)) <img src=x onerror=1>')).not.toMatch(/<a|<img/);
    expect(texteMailEnHtml('**[Le dépôt](https://ex.fr/a_b*c)**')).toMatch(/^<p><strong><a href="https:\/\/ex\.fr\/a_b\*c"[^>]*>Le dépôt<\/a><\/strong><\/p>$/);
  });

  it('redonne le texte de départ', () => {
    expect(mailHtmlEnTexte(texteMailEnHtml(TEXTE))).toBe(TEXTE);
    expect(mailHtmlEnTexte(stylerMailHtml(texteMailEnHtml(TEXTE)))).toBe(TEXTE);
    expect(mailHtmlEnTexte('<style>p{}</style><p>a &amp; b&#39;s <a href="https://x.fr/z">ici</a></p>')).toBe("a & b's ici (https://x.fr/z)");
  });

  it('pose les styles en ligne une seule fois', () => {
    const html = stylerMailHtml('<p>a</p><p></p><p style="color:red">b</p>');
    expect(html).toContain('<p style="margin:0">a</p><p style="margin:0"><br></p><p style="color:red">b</p>');
    expect(stylerMailHtml(html)).toBe(html);
  });
});

describe('dossier partagé dans un corps HTML', () => {
  const zip = { id: '1', libelle: 'DCE.zip' };
  const lien = { id: '2', libelle: 'Maquette', url: 'https://ex.fr/m' };
  const corps = texteMailEnHtml('Bonjour,\n\nNous restons à votre disposition.');

  it("ajoute avant l'ancre, complète la liste, sans doublon", () => {
    const deux = ajouterAuCorpsHtml(ajouterAuCorpsHtml(corps, ENTETE, zip, 'Nous restons'), ENTETE, lien, 'Nous restons');
    expect(mailHtmlEnTexte(deux)).toBe(`Bonjour,\n\n${ENTETE}\n- DCE.zip\n- Maquette : https://ex.fr/m\n\nNous restons à votre disposition.`);
    expect(ajouterAuCorpsHtml(deux, ENTETE, lien, 'Nous restons')).toBe(deux);
  });

  it("retire les éléments puis l'en-tête", () => {
    const deux = ajouterAuCorpsHtml(ajouterAuCorpsHtml(corps, ENTETE, zip, 'Nous restons'), ENTETE, lien, 'Nous restons');
    expect(retirerDuCorpsHtml(retirerDuCorpsHtml(deux, ENTETE, zip), ENTETE, lien)).toBe(corps);
    expect(retirerDuCorpsHtml(corps, ENTETE, zip)).toBe(corps);
  });
});
