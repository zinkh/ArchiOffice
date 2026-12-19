-- Annulation des factures synchronisée avec Odoo (suite de
-- migrate_invoice_cancellation.sql).
--
-- La synchro Odoo ne lisait pas `state` : une facture annulée dans Odoo
-- (`cancel`) restait due dans ArchiOffice, et une facture extournée par un
-- avoir (`payment_state = reversed`) y redevenait un brouillon. Elle pose
-- désormais 'Cancelled', avec `cancelled_source = 'odoo'` et une trace dans
-- `invoice_status_events`, dont la contrainte n'acceptait pas cette source.
--
-- Additive et rejouable.

ALTER TABLE invoice_status_events DROP CONSTRAINT IF EXISTS invoice_status_events_source_check;
ALTER TABLE invoice_status_events ADD CONSTRAINT invoice_status_events_source_check
  CHECK (source IN ('zoho_invoice', 'zoho_books', 'odoo', 'archioffice'));
