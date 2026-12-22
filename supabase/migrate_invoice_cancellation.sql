-- Annulation des factures, synchronisée avec Zoho, et pièces de rectification.
--
-- Constat (déc. 2026) : une facture annulée (« void ») dans Zoho Invoice ne
-- l'était pas dans ArchiOffice. La synchro traduisait le statut Zoho `void`
-- en `Draft` (server/zohoSync.ts), faute de statut « annulée » côté
-- ArchiOffice : la facture redevenait un brouillon, sans date ni trace de
-- l'annulation, et rien ne proposait de la rectifier.
--
-- 1. `invoices.status` accepte désormais 'Cancelled' (colonne TEXT sans
--    contrainte : aucune modification nécessaire), posé par la synchro Zoho
--    ou par POST /api/invoices/:id/cancel. Une facture annulée n'est jamais
--    supprimée : son numéro reste dans la séquence légale.
-- 2. `cancelled_at`, `cancelled_source` ('zoho_invoice' | 'zoho_books' |
--    'archioffice'), `cancellation_reason` : quand, d'où et pourquoi.
-- 3. `corrects_invoice_id` : la pièce que corrige un avoir (`invoice_type =
--    'avoir'`) ou une facture rectificative (`invoice_type = 'rectificative'`).
--    `zoho_creditnote_id` : l'avoir poussé dans Zoho Invoice comme note de
--    crédit (colonne distincte de zoho_invoice_id, qui ne désigne que des
--    factures : la détection des factures supprimées côté Zoho la parcourt).
-- 4. `invoice_status_events` : l'historique des changements de statut
--    (synchro Zoho, annulation, avoir, rectificative), lu par les notes
--    d'honoraires et la page Factures.
--
-- Additive et rejouable. Le serveur (clé de service) lit et écrit ; la RLS
-- isole par `tenant_id`.

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cancelled_source TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS corrects_invoice_id TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS zoho_creditnote_id TEXT;
-- Préfixe des avoirs (défaut « AV »). Les avoirs partagent la séquence des
-- factures (série `invoice`) : la numérotation reste unique et continue.
ALTER TABLE settings ADD COLUMN IF NOT EXISTS num_prefix_avoir TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_corrects_invoice_tenant_fkey') THEN
    ALTER TABLE invoices ADD CONSTRAINT invoices_corrects_invoice_tenant_fkey
      FOREIGN KEY (corrects_invoice_id, tenant_id) REFERENCES invoices(id, tenant_id)
      ON DELETE SET NULL (corrects_invoice_id) DEFERRABLE;
  END IF;
END
$$;
CREATE INDEX IF NOT EXISTS idx_invoices_corrects_invoice ON invoices (tenant_id, corrects_invoice_id)
  WHERE corrects_invoice_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS invoice_status_events (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  invoice_id   TEXT NOT NULL,
  from_status  TEXT,
  to_status    TEXT NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('zoho_invoice', 'zoho_books', 'odoo', 'archioffice')),
  kind         TEXT NOT NULL DEFAULT 'status' CHECK (kind IN ('status', 'cancelled', 'restored', 'avoir', 'rectificative')),
  related_invoice_id TEXT,
  detail       TEXT,
  user_id      UUID,
  occurred_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (invoice_id, tenant_id) REFERENCES invoices(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_invoice_status_events_lookup
  ON invoice_status_events (tenant_id, invoice_id, occurred_at DESC);

ALTER TABLE invoice_status_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON invoice_status_events;
CREATE POLICY tenant_isolation ON invoice_status_events
  FOR ALL USING (tenant_id = my_tenant_id());

DO $$
BEGIN
  IF to_regprocedure('private.aal2_ok()') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS aal2_required ON public.invoice_status_events';
    EXECUTE 'CREATE POLICY aal2_required ON public.invoice_status_events AS RESTRICTIVE FOR ALL TO authenticated '
         || 'USING ((SELECT private.aal2_ok())) WITH CHECK ((SELECT private.aal2_ok()))';
  END IF;
END
$$;
