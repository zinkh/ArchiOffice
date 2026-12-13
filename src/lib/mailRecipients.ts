// Lecture des destinataires d'un mail envoyé (champs À et Cc), sans dépendance réseau.

export interface MailRecipient { name: string; email: string }

/**
 * Destinataires d'un envoi (À puis Cc), dédoublonnés sur l'adresse.
 * Accepte « Nom <adresse> » comme une adresse seule ; le nom vaut alors l'adresse.
 */
export function parseMailRecipients(...lists: string[]): MailRecipient[] {
  const seen = new Set<string>();
  const out: MailRecipient[] = [];
  for (const list of lists) {
    for (const raw of (list || '').split(/[,;]/)) {
      const part = raw.trim();
      if (!part) continue;
      const m = part.match(/^(.*?)<([^>]+)>\s*$/);
      const email = (m ? m[2] : part).trim();
      const name = (m ? m[1] : '').trim().replace(/^"(.*)"$/, '$1').trim();
      const key = email.toLowerCase();
      if (!email || seen.has(key)) continue;
      seen.add(key);
      out.push({ name: name || email, email });
    }
  }
  return out;
}
