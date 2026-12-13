// Alerte « authentifications à refaire » (issue #768) : depuis la fermeture des secrets de `settings`, le cloud
// ne transmet plus au poste le mot de passe SMTP, les jetons et secrets Zoho, les clés Ragic, Odoo, Chorus Pro,
// etc. (server/settingsSecrets.ts). Un poste qui les recevait jusque-là garde ses copies locales, mais plus
// aucune mise à jour du cloud ne les rafraîchit ; un poste neuf ne les reçoit jamais. Dans les deux cas
// l'utilisateur doit ressaisir ses authentifications dans les Réglages du poste.
//
// L'alerte s'affiche UNE fois par poste : à l'installation (premier lancement) comme après une mise à jour
// (premier lancement de la nouvelle version). La mémoire de ce qui a été montré vit dans le dossier utilisateur
// d'Electron (auth-notice.json), indépendamment de la base locale. Un nouvel identifiant d'alerte la réaffiche.
const fs = require('fs');
const path = require('path');

const AUTH_NOTICE_ID = 'secrets-hors-synchronisation-2026-12';
const AUTH_NOTICE_TITLE = 'Authentifications à refaire';
const AUTH_NOTICE_MESSAGE = 'Les identifiants des services connectés ne sont plus synchronisés depuis le cloud.';
const AUTH_NOTICE_DETAIL = [
  'Par sécurité, le cloud ne transmet plus à ce poste le mot de passe de messagerie (SMTP), les connexions',
  'Zoho, Ragic, Odoo, Chorus Pro ni les autres clés d’API.',
  '',
  'Après l’installation ou la mise à jour, ressaisissez-les dans Réglages, rubrique Intégrations et',
  'messagerie, pour envoyer des e-mails et synchroniser vos services depuis ce poste.',
  '',
  'Vos données (affaires, factures, documents) ne sont pas concernées.',
].join('\n');

/** Phrase ajoutée à la boîte de dialogue « Mise à jour disponible », avant le redémarrage. */
const AUTH_NOTICE_UPDATE_SUFFIX =
  '\n\nAttention : après cette mise à jour, vous devrez refaire vos authentifications (messagerie, Zoho, Ragic, Odoo, Chorus Pro) dans les Réglages.';

function stateFile(userDataDir) {
  return path.join(userDataDir, 'auth-notice.json');
}

function readShown(userDataDir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFile(userDataDir), 'utf8'));
    return Array.isArray(parsed?.shown) ? parsed.shown.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function hasSeenAuthNotice(userDataDir, id = AUTH_NOTICE_ID) {
  return readShown(userDataDir).includes(id);
}

function markAuthNoticeSeen(userDataDir, id = AUTH_NOTICE_ID) {
  const shown = readShown(userDataDir);
  if (shown.includes(id)) return;
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(stateFile(userDataDir), JSON.stringify({ shown: [...shown, id] }), 'utf8');
}

/**
 * Montre l'alerte si ce poste ne l'a pas encore vue, puis la mémorise. Ne lève jamais : une alerte
 * qui échoue ne doit pas empêcher l'application de démarrer.
 * @returns {Promise<boolean>} true si l'alerte a été affichée
 */
async function showAuthNoticeOnce({ dialog, win, userDataDir, log = () => {} }) {
  try {
    if (hasSeenAuthNotice(userDataDir)) return false;
    const options = {
      type: 'warning',
      title: AUTH_NOTICE_TITLE,
      message: AUTH_NOTICE_MESSAGE,
      detail: AUTH_NOTICE_DETAIL,
      buttons: ['J’ai compris'],
      defaultId: 0,
    };
    // Marquée avant l'affichage : un plantage pendant la boîte de dialogue ne doit pas la répéter à l'infini.
    markAuthNoticeSeen(userDataDir);
    if (win && !win.isDestroyed()) await dialog.showMessageBox(win, options);
    else await dialog.showMessageBox(options);
    return true;
  } catch (err) {
    log('[authNotice] alerte impossible :', err?.message || err);
    return false;
  }
}

module.exports = {
  AUTH_NOTICE_ID,
  AUTH_NOTICE_TITLE,
  AUTH_NOTICE_MESSAGE,
  AUTH_NOTICE_DETAIL,
  AUTH_NOTICE_UPDATE_SUFFIX,
  hasSeenAuthNotice,
  markAuthNoticeSeen,
  showAuthNoticeOnce,
};
