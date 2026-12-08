-- Une même adresse Google peut être reliée dans plusieurs cabinets.
-- L'index (user_id, provider, external_account_email) ignorait le cabinet :
-- relier le même compte Google dans un second cabinet violait l'unicité, et
-- l'échec de l'insertion passait inaperçu (« connecté » sans connexion).
DROP INDEX IF EXISTS calendar_connections_user_account_idx;
CREATE UNIQUE INDEX IF NOT EXISTS calendar_connections_tenant_user_account_idx
  ON calendar_connections(tenant_id, user_id, provider, external_account_email);
