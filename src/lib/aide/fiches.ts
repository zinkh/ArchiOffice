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
    routes: ['/tenders', '/tenders/:id'],
    lien: '/tenders',
    etapes: [
      "Cliquez sur « Créer une offre » et renseignez la date limite. Un dossier sans date limite ne peut pas être rappelé : « Renseigner les dates » liste ces dossiers.",
      "« Échéances à venir » rappelle les 30 prochains jours : remise de l'offre, retrait du dossier, visite obligatoire et jalons non terminés. À 7 jours ou moins, l'échéance est en couleur.",
      "« Consultations échues » liste les dossiers restés en brouillon après leur date limite : « Marquer déposée » si l'offre est partie, « Archiver » sinon.",
      "« Candidatures sans sollicitation » liste les dossiers en cours sans bureau d'études sollicité ni cotraitant nommé. « Solliciter un bureau d'études » ouvre l'onglet Partenaires de la fiche.",
      "L'onglet « Appels d'offres » donne la liste complète. Un dossier archivé, ou que le cabinet a décidé de ne pas présenter, n'apparaît plus dans le tableau de bord.",
      "Dans « Veille RSS », utilisez « Surveiller » pour garder une annonce : elle passe dans « Annonces sélectionnées ».",
      "Dans un dossier, « Ouvrir le DCE » mène à la page de la consultation. Si l'avis ne donne pas l'adresse, saisissez-la avec « Ajouter le lien du DCE ».",
      "Dans l'onglet Partenaires d'un dossier, cochez les pièces du DCE à joindre (« Tout le DCE » ou « RC seul »), ajoutez des personnes en copie, puis envoyez la demande à chaque bureau d'études.",
    ],
    visuels: [
      { src: '/aide/appels-offres/tableau-de-bord.webp', legende: "Le tableau de bord des appels d'offres", alt: "Tableau de bord : échéances à venir, consultations échues et candidatures sans sollicitation" },
      { src: '/aide/appels-offres/ouvrir-dce.webp', legende: "L'accès au DCE depuis un dossier", alt: "En-tête d'un appel d'offres avec le bouton Ouvrir le DCE, la date limite et les onglets du dossier" },
      { src: '/aide/appels-offres/sollicitations.webp', legende: "Une demande de collaboration avec les pièces du DCE", alt: "Suivi des sollicitations : pièces du DCE cochées, adresses en copie et bureau d'études à solliciter" },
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
  {
    cle: 'propositions',
    titre: 'Propositions',
    resume: "Les propositions d'honoraires, du brouillon à l'acceptation, qui crée l'affaire et prépare son contrat.",
    routes: ['/proposals'],
    lien: '/proposals',
    etapes: [
      "Cliquez sur « Créer une proposition » et complétez les sections : client, projet, montant des travaux, honoraires.",
      "Chaque ligne de la liste porte ses actions, une couleur par fonction : suivi client, modifier, export XML, envoyer au client, accepter, archiver, rejeter.",
      "À l'acceptation, le type de maître d'ouvrage est demandé s'il n'est pas renseigné dans la proposition.",
      "Pour un maître d'ouvrage privé ou une copropriété, l'affaire et un contrat brouillon sont créés. Relisez le contrat avant de l'envoyer.",
      "Pour un maître d'ouvrage public, l'affaire est créée sans contrat automatique : importez les pièces signées, tout de suite ou plus tard depuis la page Contrats.",
    ],
    visuels: [
      { src: '/aide/propositions/liste.webp', legende: 'La liste des propositions et ses actions', alt: "Liste des propositions avec le client, le montant, le statut et les icônes d'actions en couleur" },
      { src: '/aide/propositions/acceptation.webp', legende: "Le choix du type de maître d'ouvrage à l'acceptation", alt: 'Fenêtre Accepter la proposition : privé, copropriété ou public' },
    ],
  },
  {
    cle: 'tva-mensuelle',
    titre: 'TVA à verser',
    resume: "La TVA de chaque mois, prête à reporter sur la déclaration CA3 : TVA collectée sur les honoraires, moins TVA déductible sur les achats.",
    routes: ['/invoices/tva'],
    lien: '/invoices/tva',
    etapes: [
      "Ouvrez l'écran depuis Factures avec « TVA à verser ». Le mois écoulé s'affiche d'abord ; choisissez-en un autre dans le tableau.",
      "Commencez par « Factures à compléter » : une facture payée sans date d'encaissement, ou sans TVA, fausse le total.",
      "Saisissez vos achats avec « Ajouter un achat ». Un administrateur peut aussi connecter Zoho Expense pour les lire. La part déductible proposée selon la catégorie reste modifiable.",
      "Reportez les lignes du bloc « À reporter sur la déclaration » dans votre CA3. Un crédit de TVA passe au mois suivant.",
      "Cliquez sur « Marquer comme déclarée » pour figer le mois. ArchiOffice ne transmet rien aux impôts : la déclaration reste à faire auprès d'eux.",
      "Si une pièce est ajoutée après coup, le mois passe « À revoir ». « Rouvrir le mois » permet de le corriger.",
      "Un administrateur choisit dans « Réglages » si la TVA est due à l'encaissement ou à la facturation. En cas de doute, demandez à votre comptable.",
    ],
    visuels: [
      { src: '/aide/tva-mensuelle/mois.webp', legende: "Le détail d'un mois et les lignes à reporter", alt: 'Écran TVA à verser : totaux du mois, factures à compléter, tableau des mois et lignes de la déclaration' },
      { src: '/aide/tva-mensuelle/achat.webp', legende: "La saisie d'un achat et de sa part déductible", alt: 'Fenêtre Ajouter un achat : fournisseur, catégorie, montants, dates et part déductible' },
    ],
  },
  {
    cle: 'pieces-entreprises',
    titre: 'Pièces des entreprises',
    resume: "Les pièces administratives des entreprises, sous-traitants et cotraitants : demande, dépôt en ligne, vérification, échéances et relances.",
    routes: ['/documents-entreprises'],
    lien: '/documents-entreprises',
    etapes: [
      "Cliquez sur « Ajouter une société » pour en choisir une dans vos contacts, ou sur « Reprendre une affaire » pour suivre les titulaires des lots, cotraitants et sous-traitants d'une affaire.",
      "Dépliez une société : les pièces exigées dépendent de son rôle. « Pièces exigées de cette société » permet d'en ajouter ou d'en retirer.",
      "« Demander les pièces » envoie un e-mail avec un lien de dépôt. Un nouvel envoi remplace le lien précédent.",
      "Une pièce reçue est « À vérifier » : ouvrez-la, indiquez sa date d'émission ou d'expiration, puis cliquez sur « Valider » ou « Refuser » avec un motif.",
      "Sans date d'expiration, l'échéance est calculée depuis la date d'émission : 6 mois pour l'attestation de vigilance URSSAF, 12 mois pour l'assurance décennale.",
      "Réglez dans « Relances » le délai entre deux relances, leur nombre et l'alerte avant échéance.",
    ],
    visuels: [
      { src: '/aide/pieces-entreprises/suivi.webp', legende: "Le suivi des sociétés et le dossier d'une entreprise", alt: "Liste des sociétés suivies, avec le détail des pièces d'une entreprise : à jour, à vérifier et à fournir" },
    ],
  },
  {
    cle: 'documents',
    titre: 'Documents',
    resume: "Tous les documents du cabinet, classés par affaire, phase, type, émetteur et statut.",
    routes: ['/documents'],
    lien: '/documents',
    etapes: [
      "Utilisez le volet de gauche pour filtrer, ou la recherche par document, projet ou type. « À classer » regroupe les documents sans affaire.",
      "Pour classer un document, glissez-le sur une affaire ou une phase du volet : l'affaire survolée s'ouvre pour montrer ses phases.",
      "Pour en classer plusieurs, cochez-les puis cliquez sur « Déplacer » : choisissez l'affaire, la phase et, s'il y en a, le dossier.",
      "Si un document ne peut pas être déplacé, il reste coché : corrigez la cause, puis réessayez.",
      "Sélectionnez un document pour voir ses propriétés, ses versions et son activité. Une sélection s'envoie aussi par mail.",
    ],
    visuels: [
      { src: '/aide/documents/deplacer.webp', legende: 'Le classement de plusieurs documents à la fois', alt: 'Fenêtre Déplacer vers une affaire et une phase, ouverte sur trois documents sélectionnés' },
    ],
  },
  {
    cle: 'inspirations',
    titre: 'Inspirations',
    resume: "Le catalogue d'images de référence du cabinet, toutes affaires confondues, à reprendre dans vos affaires.",
    routes: ['/inspirations'],
    lien: '/inspirations',
    etapes: [
      "Cliquez sur « Ajouter » pour importer des images ou saisir l'adresse d'une image ou d'une page web.",
      "Renseignez la catégorie et les tags d'une référence : ils servent à filtrer le catalogue et à proposer des images proches.",
      "Ouvrez une référence, puis choisissez une affaire dans « Ajouter à une affaire » : une copie y est créée, indépendante de l'original.",
      "Une référence est privée par défaut. « Référence publique » la montre à tous les utilisateurs d'ArchiOffice, sans le nom du cabinet ni celui de l'affaire.",
      "« Afficher les références publiques des autres cabinets » ajoute au catalogue celles que les autres ont partagées. Ce choix ne concerne que vous.",
    ],
    visuels: [
      { src: '/aide/inspirations/catalogue.webp', legende: 'Le catalogue avec les références partagées', alt: "Catalogue d'inspirations : images en mosaïque, filtres par catégorie et références d'autres cabinets" },
    ],
  },
  {
    cle: 'notifications',
    titre: "Notifications et flux d'activité",
    resume: "Ce qui s'est passé dans le cabinet, avec les messages de l'équipe et les mentions qui vous concernent.",
    routes: ['/notifications'],
    lien: '/notifications',
    etapes: [
      "Filtrez par projets, factures, appels d'offres, messages ou non lus.",
      "Les actions semblables et rapprochées d'une même personne sont réunies sur une ligne. « Voir le détail » affiche chacune d'elles.",
      "Publiez un message à l'équipe en haut de la page ; écrivez @ pour mentionner quelqu'un.",
      "« Tout marquer comme lu » remet le compteur à zéro. « Voir les archives » donne accès aux activités archivées.",
    ],
    visuels: [
      { src: '/aide/notifications/activites-groupees.webp', legende: "Une ligne regroupée et son détail", alt: "Flux d'activité : cinq documents ajoutés par la même personne, réunis sur une ligne dépliée" },
    ],
  },
];
