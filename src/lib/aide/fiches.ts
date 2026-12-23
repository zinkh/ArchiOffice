// Guide des écrans, affiché dans Aide (src/pages/Support.tsx).
// Un écran de src/App.tsx sans fiche est signalé, sans bloquer, par src/lib/__tests__/aideCouverture.test.ts ;
// la mise à jour groupée de l'aide (1er et 15 du mois) écrit la fiche. Règles de rédaction et de captures : .claude/rules/aide.md.

export interface VisuelAide {
  /** Chemin servi depuis public/, toujours /aide/<cle de la fiche>/<nom>.webp. */
  src: string;
  legende: string;
  /** Description lue par les lecteurs d'écran. */
  alt: string;
}

export interface FicheAide {
  cle: string;
  titre: string;
  resume: string;
  /** Routes de src/App.tsx documentées par cette fiche. */
  routes: string[];
  /** Page à ouvrir depuis la fiche. */
  lien: string;
  etapes: string[];
  visuels: VisuelAide[];
}

export const FICHES_AIDE: FicheAide[] = [
  {
    cle: 'appels-offres',
    titre: "Appels d'offres",
    resume: "Les consultations auxquelles l'agence répond : échéances à tenir, dossiers à compléter, veille des annonces et de la concurrence.",
    routes: ['/tenders'],
    lien: '/tenders',
    etapes: [
      "Cliquez sur « Créer une offre » et renseignez la date limite. Un dossier sans date limite ne peut pas être rappelé : « Renseigner les dates » liste ces dossiers.",
      "« Échéances à venir » rappelle les 30 prochains jours : remise de l'offre, retrait du dossier, visite obligatoire et jalons non terminés. À 7 jours ou moins, l'échéance est en couleur.",
      "« Consultations échues » liste les dossiers restés en brouillon après leur date limite : « Marquer déposée » si l'offre est partie, « Archiver » sinon.",
      "« Candidatures sans sollicitation » liste les dossiers en cours sans bureau d'études sollicité ni cotraitant nommé. « Solliciter un bureau d'études » ouvre l'onglet Partenaires de la fiche.",
      "L'onglet « Appels d'offres » donne la liste complète. Un dossier archivé, ou que le cabinet a décidé de ne pas présenter, n'apparaît plus dans le tableau de bord.",
      "Dans « Veille RSS », utilisez « Surveiller » pour garder une annonce : elle passe dans « Annonces sélectionnées ».",
    ],
    visuels: [
      { src: '/aide/appels-offres/tableau-de-bord.webp', legende: "Le tableau de bord des appels d'offres", alt: "Tableau de bord : échéances à venir, consultations échues et candidatures sans sollicitation" },
    ],
  },
  {
    cle: 'courrier',
    titre: 'Courrier',
    resume: "Le registre du courrier postal entrant et sortant, avec le suivi des recommandés jusqu'à l'accusé de réception.",
    routes: ['/courrier', '/courrier/:id'],
    lien: '/courrier',
    etapes: [
      "Cliquez sur « Courrier entrant » ou « Courrier sortant ». Le numéro (E-2026-001, S-2026-001) est attribué à l'enregistrement et ne change plus.",
      "Choisissez le correspondant dans vos contacts, l'affaire concernée, la personne qui suit le courrier et, si besoin, la date de réponse attendue.",
      "Pour un recommandé avec AR, saisissez la date de dépôt : le suivi démarre. Sans accusé de réception 15 jours après le dépôt, la personne qui suit le courrier reçoit un rappel.",
      "Au retour de l'avis, cliquez sur « Saisir l'AR ». Si le pli est refusé ou non réclamé, indiquez-le dans « Issue ».",
      "Une fois le courrier enregistré, ajoutez ses scans : lettre, preuve de dépôt, avis de réception ou décharge.",
      "Filtrez le registre par affaire, mode d'envoi, état ou période, puis exportez la sélection en PDF ou en Excel.",
    ],
    visuels: [
      { src: '/aide/courrier/registre.webp', legende: 'Le registre et les courriers à surveiller', alt: "Registre du courrier : tableau des courriers entrants et sortants avec leur mode d'envoi et leur état" },
      { src: '/aide/courrier/suivi-recommande.webp', legende: "Le suivi d'un recommandé, du dépôt à l'accusé de réception", alt: "Fiche d'un courrier sortant avec les étapes de suivi du recommandé" },
    ],
  },
  {
    cle: 'previsionnel-honoraires',
    titre: "Prévisionnel d'honoraires",
    resume: "Ce que l'agence doit facturer et encaisser mois par mois, calculé depuis le planning et la répartition par mission de chaque affaire.",
    routes: ['/previsionnel-honoraires'],
    lien: '/previsionnel-honoraires',
    etapes: [
      "Réglez la période avec les champs « Du » et « au ».",
      "Lisez les colonnes : encaissé, facturé et à facturer. La courbe donne le cumul sur l'axe de droite.",
      "Sous le graphique, dépliez une affaire pour voir ses missions. La barre grise indique la durée au planning, le bloc le règlement du mois.",
      "Les études, l'ACT et l'AOR sont comptés en fin de mission ; le VISA et la DET sont répartis chaque mois.",
      "Dans « Plannings à compléter », ouvrez les affaires sans planning ou sans répartition par mission : leurs montants ne sont pas comptés dans les totaux.",
      "Une échéance saisie à la main ou importée d'un classeur remplace le calcul automatique de l'affaire concernée.",
    ],
    visuels: [
      { src: '/aide/previsionnel-honoraires/par-mission.webp', legende: 'Les honoraires par mois, par affaire et par mission', alt: "Graphique des honoraires par mois, suivi d'un planning des règlements par affaire et par mission" },
    ],
  },
];
