// Consignation, dans l'historique de diffusion des documents (le même que celui du bouton « Diffuser »),
// d'un envoi par mail de plusieurs documents depuis la GED.
import { apiFetch } from './api';
import { parseMailRecipients } from './mailRecipients';

/** Une diffusion par document et par destinataire. Une écriture refusée n'empêche pas les suivantes. */
export async function recordMailDiffusions(documentIds: string[], envoi: { to: string; cc: string }, notes: string): Promise<number> {
  const recipients = parseMailRecipients(envoi.to, envoi.cc);
  let ok = 0;
  for (const id of documentIds) {
    for (const r of recipients) {
      try {
        await apiFetch(`/api/documents/${encodeURIComponent(id)}/diffusions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contact_name: r.name, contact_email: r.email, notes }),
        });
        ok += 1;
      } catch { /* le mail est parti : une trace manquante ne doit pas le faire passer pour un échec */ }
    }
  }
  return ok;
}
