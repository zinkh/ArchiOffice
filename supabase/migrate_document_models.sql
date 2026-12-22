-- Modèles de documents par cabinet (Paramètres > Modèles), à la manière des « Modèles » de Zoho Invoice.
--
-- Un cabinet garde plusieurs modèles par type de document (facture d'abord ; CR de chantier et de réunion ensuite).
-- Chaque modèle part d'une base de la galerie (classique, moderne, compact) et porte une configuration déclarative
-- (`config`, jsonb) : titre, colonnes du tableau, blocs affichés, textes, accent. Le serveur n'enregistre que la
-- sortie de la normalisation (src/lib/documentModels.ts) ; le rendu reste celui des générateurs jsPDF du cabinet
-- (en-tête, pied de page, pagination P1|2 jamais réglables).
--
-- Un seul modèle par défaut par cabinet et par type (index unique partiel). Aucun modèle par défaut : le modèle
-- standard intégré au code s'applique.
--
-- `invoices.document_model_id` retient le modèle d'une facture : réexportée plus tard, elle garde son apparence.
-- Supprimer un modèle ne supprime aucune facture (ON DELETE SET NULL : elle repasse au modèle par défaut).
--
-- Idempotente : rejouable sans erreur (le client Electron applique les migrate_*.sql à chaque démarrage).

CREATE TABLE IF NOT EXISTS document_models (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,
  nom         TEXT NOT NULL,
  base        TEXT NOT NULL DEFAULT 'classique',
  config      JSONB NOT NULL DEFAULT '{}'::jsonb,
  est_defaut  BOOLEAN NOT NULL DEFAULT false,
  -- Concurrence optimiste : une écriture qui ne cite pas la révision lue est refusée (409 DOC_STALE).
  revision    INT NOT NULL DEFAULT 1,
  created_by  UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_document_models_tenant_type ON document_models(tenant_id, type);
CREATE UNIQUE INDEX IF NOT EXISTS document_models_defaut_idx ON document_models(tenant_id, type) WHERE est_defaut;

ALTER TABLE document_models ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON document_models;
CREATE POLICY tenant_isolation ON document_models USING (tenant_id = my_tenant_id());

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS document_model_id UUID REFERENCES document_models(id) ON DELETE SET NULL;
