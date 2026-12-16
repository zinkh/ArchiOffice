// Place de la boîte du cabinet dans un mail et règle « à qui s'adresse la demande »,
// partagées par la revue matinale (agentMailReview.ts) et les missions (agentMissions.ts).
// Module sans dépendance : les deux le chargent sans cycle.

/** Adresses d'un en-tête `To`/`Cc` (« Nom <a@b> », « a@b », séparées par virgules ou points-virgules), en minuscules. */
export function headerAddresses(header: string | null | undefined): string[] {
  if (!header) return [];
  const found = String(header).match(/[^\s<>,;"']+@[^\s<>,;"']+/g) || [];
  return [...new Set(found.map(a => a.toLowerCase()))];
}

export type MailboxRole = 'destinataire' | 'copie' | 'absente' | 'inconnue';

/**
 * Où se trouve la boîte du cabinet dans le message : destinataire direct (À),
 * seulement en copie (Cc), ou absente (transfert, alias, liste, copie cachée).
 * « inconnue » quand les en-têtes manquent : aucune conclusion à en tirer.
 */
export function mailboxRole(accountEmail: string | null | undefined, to: string | null | undefined, cc: string | null | undefined): MailboxRole {
  const box = (accountEmail || '').trim().toLowerCase();
  const toList = headerAddresses(to);
  const ccList = headerAddresses(cc);
  if (!box || (toList.length === 0 && ccList.length === 0)) return 'inconnue';
  if (toList.includes(box)) return 'destinataire';
  if (ccList.includes(box)) return 'copie';
  return 'absente';
}

const ROLE_LABEL: Record<MailboxRole, string> = {
  destinataire: 'la boîte du cabinet est destinataire directe (À)',
  copie: 'la boîte du cabinet est seulement EN COPIE : la demande s\'adresse a priori aux destinataires « À »',
  absente: 'la boîte du cabinet ne figure ni en « À » ni en « Cc » (transfert, alias ou copie cachée)',
  inconnue: 'destinataires inconnus',
};

/** Lignes d'en-tête lisibles par le modèle : à qui le message est adressé, et la place du cabinet. */
export function addresseeLines(m: { accountEmail?: string | null; to?: string | null; cc?: string | null }): string[] {
  const lines: string[] = [];
  if (m.to) lines.push(`À : ${m.to}`);
  if (m.cc) lines.push(`Cc : ${m.cc}`);
  lines.push(`Place du cabinet : ${ROLE_LABEL[mailboxRole(m.accountEmail, m.to, m.cc)]}`);
  return lines;
}

/** Règle commune à la revue et aux missions : à qui la demande est-elle réellement adressée ? */
export const ADDRESSEE_RULE =
  "Avant tout, identifie QUI fait la demande et À QUI elle est adressée, d'après les en-têtes De / À / Cc, la formule d'appel (« Bonjour Monsieur X », « Madame Y ») et le corps cité. " +
  "Le cabinet (l'agence d'architecture, propriétaire de la boîte) n'est concerné que si la demande lui est adressée à lui. " +
  "Quand un client, une entreprise ou un bureau d'études écrit à un TIERS (fournisseur, magasin, autre entreprise) pour lui demander quelque chose, et que le cabinet est seulement en copie ou destinataire d'un transfert, " +
  "la demande n'est PAS pour le cabinet : ne propose jamais au cabinet de faire ce qui est demandé au tiers, et ne propose jamais de répondre à la place du tiers. " +
  "Exemple : M. X écrit à METRO « pouvez-vous m'envoyer le plan technique de la cuisine », le cabinet en copie : rien à faire pour le cabinet, au mieux une information de suivi.";
