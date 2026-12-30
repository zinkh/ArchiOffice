// Contenu des éléments de mission imprimé à l'article 5 du contrat. Les missions d'une proposition sont
// renommables et parfois regroupées (« Esquisse / Diag / PC ») : chaque intitulé donne la liste des
// phases qu'il couvre, et le contrat décrit chacune d'elles.
import type { ContratMOE, ContratMOEMission } from '../types';

export type Phase = 'diag' | 'esq' | 'aps' | 'apd' | 'pc' | 'pro' | 'act' | 'visa' | 'exe' | 'det' | 'aor' | 'opc';
export type GroupePhase = 'conception' | 'selection' | 'travaux' | 'autres';

const REPERES: [Phase, RegExp][] = [
  ['diag', /\bdiag|\breleve\b|etat des lieux/],
  ['esq', /\besq\b|esquisse/],
  ['aps', /\baps\b|avant.?projet sommaire|^avant.?projet$/],
  ['apd', /\bapd\b|avant.?projet d(etaille|efinitif)|^avant.?projet$/],
  ['pc', /\b(pc|dpc|dp|pcmi)\b|permis|autorisation d.urbanisme|declaration prealable/],
  ['pro', /\bpro\b|^(etudes? de )?projet\b|conception (finale|detaillee)/],
  ['act', /\b(act|dce)\b|contrats? de travaux|marches? de travaux|consultation/],
  ['visa', /\bvisa\b/],
  ['exe', /\bexe\b|etudes? d.execution/],
  ['det', /\bdet\b|direction (de l.execution|des travaux)|suivi (de|du) chantier/],
  ['aor', /\baor\b|operations? de reception/],
  ['opc', /\bopc\b|ordonnancement/],
];

const normaliser = (s: string): string => s
  .replace(/\b(?:[A-Za-z]\.){2,}[A-Za-z]?\b\.?/g, sigle => sigle.replace(/\./g, ''))
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Phases couvertes par une mission, d'après son intitulé, à défaut son identifiant. */
export function phasesDeMission(m: Pick<ContratMOEMission, 'id' | 'name'>): Phase[] {
  const trouver = (s: string) => REPERES.filter(([, re]) => re.test(s)).map(([p]) => p);
  const parNom = trouver(normaliser(m.name || ''));
  // Une mission dupliquée sur une tranche garde l'identifiant d'origine : « esquisse__t2 ».
  return parNom.length > 0 ? parNom : trouver(normaliser((m.id || '').split('__')[0]));
}

const GROUPE: Record<Phase, GroupePhase> = {
  diag: 'conception', esq: 'conception', aps: 'conception', apd: 'conception', pc: 'conception', pro: 'conception',
  act: 'selection', visa: 'travaux', exe: 'travaux', det: 'travaux', aor: 'travaux', opc: 'travaux',
};

export const groupeDeMission = (m: Pick<ContratMOEMission, 'id' | 'name'>): GroupePhase => {
  const [premiere] = phasesDeMission(m);
  return premiere ? GROUPE[premiere] : 'autres';
};

export const TITRES_PHASES: Record<Phase, string> = {
  diag: "Diagnostic et relevé de l'existant",
  esq: 'Esquisses',
  aps: 'Avant-projet sommaire',
  apd: 'Avant-projet définitif',
  pc: "Dossier de demande d'autorisation d'urbanisme",
  pro: 'Conception finale et détaillée',
  act: 'Consultation des entreprises et passation des contrats de travaux',
  visa: "Visa des études d'exécution",
  exe: "Études d'exécution",
  det: "Direction de l'exécution des travaux",
  aor: 'Assistance aux opérations de réception',
  opc: 'Ordonnancement, pilotage et coordination',
};

export const DEVOLUTIONS = {
  lots: "par corps d'état séparés",
  generale: 'à une entreprise générale',
  groupement: "à un groupement d'entreprises",
} as const;

interface ContextePhase {
  contrat: Pick<ContratMOE, 'type_contrat' | 'type_moa'>;
  devolution: keyof typeof DEVOLUTIONS;
  /** Clause de rémunération d'une réunion supplémentaire, déjà rédigée ; absente si aucun montant n'est convenu. */
  reunionSupplementaire?: string;
}

const NON_CONSTRUCTION = 'Ces documents graphiques ne peuvent en aucun cas servir directement à la construction.';

/** Prestations de l'architecte pour une phase, un paragraphe par élément. */
export function contenuPhase(phase: Phase, ctx: ContextePhase): string[] {
  switch (phase) {
    case 'diag': return [
      "L'architecte prend connaissance de l'état du bâtiment et du terrain à partir des documents remis par le client et de ses visites. Il établit, si besoin, le relevé des existants utile à la conception, sauf si le client en fournit un dans une version exploitable.",
      "Il signale au client les investigations complémentaires nécessaires (structure, sol, amiante, plomb, réseaux), qui restent à la charge du client. L'examen de l'architecte est visuel et ne comporte aucun sondage destructif.",
    ];
    case 'esq': return [
      "Sur la base du programme du client, l'architecte propose une ou plusieurs solutions d'ensemble : implantation et adaptation au site, orientation, accès, volumes, organisation des espaces et de leurs liaisons, améliorations apportées à l'existant s'il y a lieu.",
      "Il vérifie la faisabilité de l'opération au regard des règles d'urbanisme connues et du budget, et remet un coût prévisionnel indicatif et un calendrier prévisionnel de réalisation.",
    ];
    case 'aps': return [
      "L'architecte précise la composition générale en plan et en volume, les surfaces, l'aspect de l'ouvrage et les dispositions techniques envisagées. Il remet les plans et, si nécessaire, les coupes et façades utiles à la compréhension du projet.",
      "Il établit une estimation provisoire du coût prévisionnel des travaux et vérifie sa cohérence avec le budget du client. En cas d'écart notable, les parties se rencontrent pour décider de la suite.",
    ];
    case 'apd': return [
      "L'architecte arrête les dimensions de l'ouvrage, son aspect et les surfaces de tous les éléments du programme. Il établit les plans, coupes et façades, ainsi qu'une notice descriptive précisant la nature des matériaux et les principes constructifs.",
      "Il établit l'estimation définitive du coût prévisionnel des travaux, déduction faite des travaux que le client se réserve, sur la base des prix moyens constatés.",
      `${NON_CONSTRUCTION} Toute modification du programme après approbation donne lieu à un avenant.`,
    ];
    case 'pc': return [
      "L'architecte établit et signe les documents graphiques et les pièces écrites de sa compétence nécessaires à la demande d'autorisation d'urbanisme (permis de construire, déclaration préalable). Il assiste le client pour la constitution du dossier administratif et lui en indique le contenu obligatoire.",
      "Le client signe la demande et l'ensemble des documents, puis dépose le dossier auprès du service instructeur ou donne mandat à l'architecte pour le faire en son nom.",
      "Pendant l'instruction, l'architecte assiste le client, à sa demande, dans ses rapports avec l'administration et répond aux demandes de pièces complémentaires. Le client l'informe de tout échange avec l'administration, lui transmet copie de l'arrêté dès sa réception et procède à l'affichage réglementaire sur le terrain.",
      NON_CONSTRUCTION,
    ];
    case 'pro': return [
      "Sur proposition de l'architecte, le client valide la nature et les caractéristiques des matériaux, des procédés constructifs et des équipements. L'architecte précise par des plans, coupes, élévations et détails significatifs les formes des différents éléments de la construction, aux échelles appropriées.",
      "Il établit le cahier des clauses techniques particulières (CCTP) décrivant, pour chaque corps d'état, la nature et la qualité des ouvrages ainsi que les limites de prestations entre les marchés.",
      "Il établit le coût prévisionnel des travaux par corps d'état, le calendrier prévisible de l'opération, et assiste le client dans ses arbitrages afin de respecter le budget des travaux.",
      "Sauf mission particulière mentionnée au présent contrat, cette phase ne comprend ni les études d'exécution, ni les métrés et quantitatifs détaillés, qui sont à la charge des entreprises.",
    ];
    case 'act': return [
      `Le client examine avec l'architecte les modalités de réalisation de l'ouvrage et confirme les lots qu'il se réserve. Les travaux sont confiés ${DEVOLUTIONS[ctx.devolution]}.`,
      "L'architecte rassemble les pièces nécessaires à la consultation : plans, CCTP, cahier des clauses administratives particulières (CCAP) et calendrier prévisionnel. Le client approuve le dossier de consultation.",
      ctx.contrat.type_moa === 'public'
        ? "Il assiste le maître d'ouvrage dans la procédure de passation définie par celui-ci, examine les candidatures, analyse les offres et propose un classement au vu des critères du règlement de la consultation."
        : "Le client dresse, avec l'aide de l'architecte, la liste des entreprises à consulter. L'architecte lui déclare tout lien d'intérêt avec l'une d'elles.",
      "L'architecte procède à l'analyse comparative des offres, en remet le rapport et propose les entreprises qui peuvent être retenues. Le choix des entreprises appartient au client. Si les offres dépassent le coût prévisionnel, le client accepte le nouveau coût ou se fait assister par l'architecte pour arbitrer les prestations.",
      "L'architecte met au point les contrats de travaux, que le client et les entreprises signent. Il prépare le planning général avec les entreprises et l'ordre de service d'ouverture du chantier, que le client contresigne. Le client transmet la déclaration d'ouverture de chantier à l'autorité compétente.",
    ];
    case 'visa': return [
      "Lorsque les études d'exécution sont réalisées par les entreprises, l'architecte examine leur conformité au projet qu'il a conçu et appose son visa sur les documents si les dispositions du projet sont respectées.",
      "Le visa ne comporte pas le contrôle ni la vérification intégrale des calculs et cotes des entreprises. Il ne les dégage pas de leur propre responsabilité.",
    ];
    case 'exe': return [
      "L'architecte, avec ses cotraitants ou sous-traitants, établit les plans d'exécution et les spécifications à l'usage du chantier pour les ouvrages dont les études lui sont confiées, en cohérence avec le projet approuvé.",
      "Les plans d'atelier et de chantier relatifs aux méthodes de réalisation, aux ouvrages provisoires et aux moyens de chantier restent à la charge des entreprises.",
    ];
    case 'det': return [
      "L'architecte organise la préparation du chantier avec les entreprises. Il dirige les réunions de chantier, en rédige les comptes rendus et les diffuse au client, aux entreprises et aux autres intéressés dans un délai maximal de huit jours. Il vérifie l'avancement des travaux et leur conformité aux pièces des contrats de travaux.",
      `Les réunions de chantier sont en moyenne hebdomadaires, cette fréquence étant adaptée selon l'avancement, les congés et les intempéries.${ctx.reunionSupplementaire ? ` ${ctx.reunionSupplementaire}` : ''} Les comptes rendus sont diffusés par voie numérique.`,
      "Le client formule par écrit ses observations sur les comptes rendus dans les huit jours de leur réception. Il s'interdit de donner directement des ordres aux entreprises ou de leur imposer des choix techniques : il assumerait sinon les conséquences de son immixtion. Il met en demeure l'entreprise défaillante lorsque l'architecte constate un manquement.",
      "L'architecte vérifie les demandes de paiement des entreprises dans les quinze jours de leur réception et établit les propositions de paiement. Il vérifie les décomptes finaux dans les trente jours et établit le décompte définitif de l'opération. Le client règle les entreprises selon leurs contrats et informe l'architecte des versements effectués.",
      "Les prestations nécessaires au remplacement d'une entreprise défaillante (constat, nouvelle consultation, choix d'une autre entreprise) ne sont pas comprises et font l'objet d'un avenant.",
    ];
    case 'aor': return [
      "Lorsque l'ouvrage est en état d'être reçu, l'architecte organise la visite contradictoire de réception, rédige les procès-verbaux et établit la liste des réserves formulées. La réception est prononcée par le client, avec ou sans réserves. Elle est le point de départ de la garantie de parfait achèvement, de la garantie de bon fonctionnement et de la responsabilité décennale.",
      "L'architecte suit la reprise des réserves formulées à la réception et constate leur levée à la date prévue, en présence du client et de l'entreprise concernée. À défaut de levée dans le délai, le client met l'entreprise en demeure.",
      "Après la réception sans réserve ou la levée des réserves, les entreprises deviennent les interlocuteurs directs du client au titre de la garantie de parfait achèvement.",
      "L'architecte rassemble les éléments du dossier des ouvrages exécutés remis par les entreprises. Il établit et signe la déclaration attestant l'achèvement et la conformité des travaux lorsqu'il les a dirigés ; le client la transmet à l'autorité compétente avec les attestations requises.",
    ];
    case 'opc': return [
      "L'architecte ordonne et planifie les interventions des entreprises, établit le calendrier détaillé d'exécution, coordonne les entreprises dans le temps et dans l'espace et veille au respect des délais jusqu'à la levée des réserves.",
    ];
  }
}

export interface MissionDecrite { titre: string; paragraphes: string[] }

/** Missions du contrat, chacune avec le détail des phases qu'elle couvre. Une phase n'est décrite qu'une fois. */
export function decrireMissions(missions: ContratMOEMission[], ctx: ContextePhase): Record<GroupePhase, MissionDecrite[]> {
  const out: Record<GroupePhase, MissionDecrite[]> = { conception: [], selection: [], travaux: [], autres: [] };
  const decrites = new Set<Phase>();
  for (const m of missions) {
    const phases = phasesDeMission(m);
    const nouvelles = phases.filter(p => !decrites.has(p));
    nouvelles.forEach(p => decrites.add(p));
    // Une mission répétée sur une autre tranche a le même contenu : elle n'est pas décrite deux fois.
    if (phases.length > 0 && nouvelles.length === 0) continue;
    const plusieurs = nouvelles.length > 1;
    out[groupeDeMission(m)].push({
      titre: m.name,
      paragraphes: nouvelles.length === 0
        ? ["Prestation particulière convenue entre les parties, dont le montant figure à l'article 8."]
        : nouvelles.flatMap(p => contenuPhase(p, ctx).map((t, i) => (plusieurs && i === 0 ? `${TITRES_PHASES[p]}. ${t}` : t))),
    });
  }
  return out;
}
