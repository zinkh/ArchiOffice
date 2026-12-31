-- Fonctions expérimentales activées cabinet par cabinet par le superadmin.
--
-- Vide = tout est coupé, y compris pour un nouveau cabinet. Les clés reconnues
-- sont dans server/experimentalFeatures.ts (aujourd'hui : project_review).
-- Le navigateur n'a que la lecture de `tenants` : seul le serveur écrit ici.
--
-- À appliquer AVANT de déployer le code qui la lit, puis activer les cabinets
-- voulus depuis le back-office, sinon la revue de projet disparaît pour tous.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS experimental_features TEXT[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN tenants.experimental_features IS
  'Fonctions expérimentales activées par le superadmin pour ce cabinet (server/experimentalFeatures.ts).';
