import { describe, expect, it } from 'vitest';
import { appliquerCartouche, cartoucheAgence, cartoucheDemande, CARTOUCHE_CID } from '../server/mailCartouche';
import { copiePour, lireCopie } from '../server/mailCopie';

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const reglages = {
  agency_name: 'Atelier Test', address: '1 rue des Essais 54000 Nancy', phone: '0102030405', email: 'contact@test.fr',
  siret: '123', oa_number: 'S1', vat_number: 'FR00', logo_url: PNG_1PX,
};

describe('cartouche de l\'agence', () => {
  it('compose logo (cid) et coordonnées depuis les réglages', () => {
    const c = cartoucheAgence(reglages)!;
    expect(c.html).toContain(`src="cid:${CARTOUCHE_CID}"`);
    expect(c.html).toContain('Atelier Test');
    expect(c.html).toContain('SIRET 123 - OA : S1 - TVA : FR00');
    expect(c.text).toBe('Atelier Test\n1 rue des Essais 54000 Nancy\nTél : 0102030405 - Mail : contact@test.fr\nSIRET 123 - OA : S1 - TVA : FR00');
    expect(c.inline).toHaveLength(1);
    expect(c.inline[0]).toMatchObject({ cid: CARTOUCHE_CID, contentType: 'image/png', filename: 'logo.png' });
  });

  it('sans nom ni logo, pas de cartouche ; un champ vide n\'apparaît pas', () => {
    expect(cartoucheAgence({ address: 'x' })).toBeNull();
    const c = cartoucheAgence({ agency_name: 'A <b>', logo_url: 'pas une image' })!;
    expect(c.inline).toEqual([]);
    expect(c.html).toContain('A &lt;b&gt;');
    expect(c.html).not.toContain('<img');
  });

  it('s\'ajoute sous le texte et sous un HTML créé depuis le texte, une seule fois', () => {
    const c = cartoucheAgence(reglages);
    const m = appliquerCartouche({ text: 'Bonjour\n<test>' }, c);
    expect(m.text).toMatch(/Bonjour\n<test>\n\n--\nAtelier Test/);
    expect(m.html).toContain('<p>Bonjour<br>&lt;test&gt;</p>');
    expect(m.html).toContain('class="cartouche-agence"');
    expect(m.inline).toHaveLength(1);
    const deux = appliquerCartouche({ text: m.text, html: m.html }, c);
    expect(deux.html).toBe(m.html);
    expect(deux.inline).toEqual([]);
    expect(appliquerCartouche({ text: 'x' }, null)).toEqual({ text: 'x', inline: [] });
  });

  it('lit la demande de cartouche', () => {
    expect(cartoucheDemande('1')).toBe(true);
    expect(cartoucheDemande(true)).toBe(true);
    expect(cartoucheDemande(undefined)).toBe(false);
  });
});

describe('copie d\'un envoi groupé', () => {
  it('valide et nettoie la liste', () => {
    expect(lireCopie(' a@b.fr ; c@d.fr ')).toEqual({ cc: 'a@b.fr, c@d.fr' });
    expect(lireCopie(undefined)).toEqual({ cc: '' });
    expect(lireCopie('a@b.fr, nope')).toEqual({ erreur: 'Adresse en copie non valide : nope.' });
    expect('erreur' in lireCopie(Array.from({ length: 21 }, (_, i) => `x${i}@a.fr`).join(','))).toBe(true);
  });
  it('retire le destinataire principal de la copie', () => {
    expect(copiePour('a@b.fr, c@d.fr', 'A@b.fr')).toBe('c@d.fr');
    expect(copiePour('', 'a@b.fr')).toBeUndefined();
  });
});
