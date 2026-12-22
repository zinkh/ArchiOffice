-- Résultat d'une consultation perdue, lu dans le courrier de non-retenue :
-- rang, notes par critère (les nôtres et celles de l'attributaire), formule de
-- notation du prix retenue et honoraires des concurrents estimés.
-- Écrit par PUT /api/tenders/:id/rejection-letter (server/routes/tenderRejectionLetter.ts),
-- calcul pur dans shared/rejectionLetter.ts et shared/competitorFees.ts.
-- RLS : celle de tenders (tenant_isolation), rien à ajouter.
ALTER TABLE tenders ADD COLUMN IF NOT EXISTS resultat_consultation jsonb;
