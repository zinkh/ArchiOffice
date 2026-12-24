import { describe, expect, it } from 'vitest';
import { noticeLocation } from '../tenderNoticeLocation';

const CHATEAUVILLAIN = `www.francemarches.com
http://www.francemarches.com
*********************************************************
AVIS D'APPEL PUBLIC A LA CONCURRENCE
MARCHÉ DE TRAVAUX
1 - Nom et adresse de la personne publique :
Commune de CHÂTEAUVILLAIN
Place de l'Hôtel de Ville
52120 CHÂTEAUVILLAIN
Tél : 03.25.32.93.03.
Maîtrise d'oeuvre : S.A.S.H2M
10, Z.A. la Croix Sainte Barbe - 52700 RIMAUCOURT
2 - Objet du marché : PROJET DE CONSTRUCTION D'UN PÔLE SANTÉ
Rue du Collège - 52120 CHATEAUVILLAIN`;

const buyer = (description: string, ville_execution: string | null = null) => {
  const found = noticeLocation({ description, ville_execution });
  return found && { kind: found.kind, name: found.name, address: found.address };
};

describe('noticeLocation : lieu d\'exécution', () => {
  it('garde le lieu d\'exécution saisi, même si l\'adresse du maître d\'ouvrage est connue', () => {
    expect(noticeLocation({ ville_execution: 'Chaumont', description: CHATEAUVILLAIN }))
      .toEqual({ kind: 'execution', name: null, address: 'Chaumont', query: 'Chaumont' });
  });
  it('lit le lieu d\'exécution resté dans le texte', () => {
    expect(buyer("ville du moa balisée:Strasbourg\ncode postal du moa balisé:67000\nlieu d'exécution balisé:Eschau")?.address).toBe('Eschau');
    expect(buyer("Lieu d'exécution et de livraison : Ancienne fonderie - 4 rue Royale, 08230 Rocroi")?.address)
      .toBe('Ancienne fonderie - 4 rue Royale, 08230 Rocroi');
    expect(buyer("Lieu d'ex\uFFFDcution :  14  rue  Drouas, 54200  TOUL")?.address).toBe('14 rue Drouas, 54200 TOUL');
  });
  it('garde une rue au nom de département', () => {
    expect(buyer('', '51 rue de la Marne')?.address).toBe('51 rue de la Marne');
  });
  it.each(['51 Marne', 'Bas-Rhin', 'Meurthe-et-Moselle, Marne', 'Moselle (57)', 'Dépt. 54', 'NUTS FRF31', 'Diverses communes du département Haut-Rhin'])(
    'se rabat sur le maître d\'ouvrage quand le lieu est trop vague : %s', place => {
      expect(buyer(CHATEAUVILLAIN, place)?.kind).toBe('buyer');
    });
});

describe('noticeLocation : adresse du maître d\'ouvrage', () => {
  it('lit le bloc « Nom et adresse de la personne publique », jamais celui du maître d\'œuvre', () => {
    expect(noticeLocation({ ville_execution: null, description: CHATEAUVILLAIN })).toEqual({
      kind: 'buyer',
      name: 'Commune de CHÂTEAUVILLAIN',
      address: "Place de l'Hôtel de Ville, 52120 CHÂTEAUVILLAIN",
      query: "Place de l'Hôtel de Ville, 52120 CHÂTEAUVILLAIN",
    });
    expect(buyer("Acheteur : Mairie\nMaîtrise d'oeuvre : X\n1 rue A\n52700 RIMAUCOURT")).toBeNull();
  });
  it('lit les annonces balisées', () => {
    expect(buyer("code postal du moa balisé:88400\nville du moa balisée:GERARDMER\nraison sociale du moa balisée:Communauté de Communes\nligne d'adresse du moa:16 rue Charles de Gaulle"))
      .toEqual({ kind: 'buyer', name: 'Communauté de Communes', address: '16 rue Charles de Gaulle, 88400 GERARDMER' });
  });
  it('lit « Organisme (code postal - ville) »', () => {
    expect(buyer('- Objet : 26AH007 - STRASBOURG (67) - Marché\n- Organisme : Alsace Habitat (67100 - Strasbourg)'))
      .toEqual({ kind: 'buyer', name: 'Alsace Habitat', address: '67100 Strasbourg' });
  });
  it('ne reprend ni le correspondant ni la boîte postale', () => {
    expect(buyer("Nom et adresse officiels de l'organisme acheteur : Etablissement Public\nCorrespondant : Mme Une Personne, Juriste, rue Robert Blum, BP 245, 54701 Pont à Mousson, tél. : 03 83 00 00 00"))
      .toEqual({ kind: 'buyer', name: 'Etablissement Public', address: 'rue Robert Blum, 54701 Pont à Mousson' });
  });
  it('lit un en-tête postal sans libellé et n\'envoie pas le code CEDEX au géocodeur', () => {
    const found = noticeLocation({ description: 'HABITATS DE HAUTE-ALSACE\nService de la commande publique\n73 rue de Morat\nBP 10049.\n68001 Colmar - Cedex\nTél : 03 89 00 00 00' });
    expect(found).toMatchObject({ name: 'HABITATS DE HAUTE-ALSACE', address: '73 rue de Morat, 68001 Colmar CEDEX', query: '73 rue de Morat, Colmar' });
  });
  it.each([
    ["AVIS\nMATEC\nIdentité de l'organisme qui passe le marché : \nCommune de Laquenexy\n7 allée des Marronniers\n57530 LAQUENEXY\nObjet du marché : Mission",
      'Commune de Laquenexy', '7 allée des Marronniers, 57530 LAQUENEXY'],
    ["Identification de l'organisme qui passe le march\uFFFD : 3F GRAND EST - 8 rue Adolphe Seyboth 67000 Strasbourg\nObjet du march\uFFFD : R\uFFFDnovation",
      '3F GRAND EST', '8 rue Adolphe Seyboth, 67000 Strasbourg'],
    ['Collectivité lançant la consultation : Communauté de Communes du Bassin de Pompey, rue des Quatre Eléments, 54340 Pompey',
      'Communauté de Communes du Bassin de Pompey', 'rue des Quatre Eléments, 54340 Pompey'],
    ['PUBLICATION\nÉTABLISSEMENT\nHABITAT 08.\n22/24 avenue des Martyrs de la Résistance\nAVIS DE MARCHÉ SERVICES\n08000 Charleville-Mézières\nOrganisme acheteur',
      'HABITAT 08', '22/24 avenue des Martyrs de la Résistance, 08000 Charleville-Mézières'],
    ["Acheteur :\nParc naturel régional\nReprésentant : Une Personne\nAdresse : Parc naturel régional\nMaison du Parc\n1 rue du Quai\nCS 80 035.\n54702 Pont-à-Mousson\nSite internet : x",
      'Parc naturel régional', '1 rue du Quai, 54702 Pont-à-Mousson'],
    ["web.2129.5\n75490\nICF HABITAT\nPARIS - Cedex 10\nMission de maîtrise d'oeuvre\n*****************\nAVIS D'APPEL A CANDIDATURES\nICF HABITAT SOCIAL\nDirection des Achats\n24, rue de Paradis\n75490 PARIS - Cedex 10",
      'ICF HABITAT SOCIAL', '24 rue de Paradis, 75490 PARIS CEDEX'],
  ])('lit les formes rencontrées dans la veille (%#)', (description, name, address) => {
    expect(buyer(description)).toEqual({ kind: 'buyer', name, address });
  });
  it('ne prend pas l\'adresse du chantier citée dans l\'intitulé', () => {
    expect(buyer('France\nTravaux de réhabilitation de 102 logements\n24 rue des Voituriers\n67500 HAGUENAU')).toBeNull();
    expect(buyer('1.1 Acheteur\nNom officiel: X\n2.1 Procédure\nTitre: Réhabilitation\nrue des Voituriers 67500 HAGUENAU')).toBeNull();
  });
  it('n\'invente rien sans code postal ni commune', () => {
    expect(noticeLocation({ description: null })).toBeNull();
    expect(buyer('Avis de marché\nDépartement(s) de publication :54\nAnnonce n° 26-69820\nSection 1 - Acheteur\n1.1 Acheteur\nNom officiel : Ville de Toul\nSection 2 - Procédure')).toBeNull();
    expect(buyer("Mission de maîtrise d'oeuvre, rue du Général Leclerc à COUCY\n15666\nProcédure Adaptée Ouverte")).toBeNull();
  });
});
