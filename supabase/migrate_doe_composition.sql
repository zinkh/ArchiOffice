-- ============================================================
-- MIGRATION : composition d'un document du DOE
-- Un même fichier peut réunir plusieurs fiches techniques, notices ou plans. Chaque composante porte
-- son propre avis ; l'avis du document (validation_status) en est déduit par le serveur.
-- Forme : [{ id, type: fiche|plan|notice|autre, designation, reference, pages, avis, commentaire }]
-- ============================================================
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS doe_composition JSONB;
