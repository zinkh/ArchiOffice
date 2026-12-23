-- QR code des plans : lien public par plan et par indice, révocable.
--
-- Une ligne = un QR code imprimé. L'indice imprimé est figé ici : la page publique le compare à l'indice en vigueur,
-- y compris quand le plan imprimé a été supprimé depuis. `plan_id` ne change jamais et n'a donc pas de clé étrangère ;
-- `anchor_plan_id` désigne un plan encore présent de la même suite d'indices (déplacé à la suppression d'un plan).
-- Additive et rejouable. Une instance non migrée refuse l'écriture en 503 (server/planQr/store.ts).

CREATE TABLE IF NOT EXISTS plan_qr_links (
  token          TEXT PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  plan_id        TEXT NOT NULL,
  anchor_plan_id TEXT NOT NULL,
  plan_name      TEXT NOT NULL,
  plan_index     TEXT NOT NULL,
  plan_version   INTEGER NOT NULL DEFAULT 1,
  plan_date      TEXT,
  created_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at     TIMESTAMPTZ
);

-- Un seul lien actif par plan : deux impressions du même indice portent le même QR code.
CREATE UNIQUE INDEX IF NOT EXISTS plan_qr_links_actif_idx ON plan_qr_links (tenant_id, plan_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_plan_qr_links_anchor ON plan_qr_links (tenant_id, anchor_plan_id);
CREATE INDEX IF NOT EXISTS idx_plan_qr_links_project ON plan_qr_links (project_id);

ALTER TABLE plan_qr_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON plan_qr_links;
CREATE POLICY tenant_isolation ON plan_qr_links
  FOR ALL USING (tenant_id = my_tenant_id());

DO $$
BEGIN
  IF to_regprocedure('private.aal2_ok()') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aal2_required ON public.plan_qr_links';
    EXECUTE 'CREATE POLICY aal2_required ON public.plan_qr_links AS RESTRICTIVE FOR ALL TO authenticated '
         || 'USING ((SELECT private.aal2_ok())) WITH CHECK ((SELECT private.aal2_ok()))';
  END IF;
END
$$;
