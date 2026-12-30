-- Contrat de maîtrise d'œuvre complet : informations reprises de la proposition (maître d'ouvrage,
-- programme, terrain, surfaces, ERP, remise, jalons) et conditions du contrat (TVA, délais de paiement
-- et d'approbation, taux horaire...). Forme : `ContratDetails` (src/types.ts).
-- Additive et rejouable : une ligne existante reçoit un objet vide, complété depuis la proposition à l'écran.
ALTER TABLE contrats_moe ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb;
