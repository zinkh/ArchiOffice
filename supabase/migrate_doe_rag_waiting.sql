-- ============================================================
-- MIGRATION : les DOE n'entrent dans la base de connaissances (RAG) qu'après le visa
-- Nouveau statut `waiting` de rag_documents : document connu mais volontairement non indexé
-- (DOE dont le dossier n'est pas encore visé). L'indexeur le pose, le visa le remet en file.
-- ============================================================
DO $$
DECLARE c text;
BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.rag_documents'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%status%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.rag_documents DROP CONSTRAINT %I', c);
  END IF;
  ALTER TABLE public.rag_documents ADD CONSTRAINT rag_documents_status_check
    CHECK (status IN ('queued','processing','indexed','failed','waiting'));
END $$;

-- Les DOE déjà indexés repassent par l'indexeur, qui les met en attente tant que le dossier
-- n'est pas visé (leurs passages sont alors retirés de la recherche).
UPDATE public.rag_documents SET status = 'queued', attempts = 0, lease_until = NULL,
  next_attempt_at = now(), updated_at = now()
WHERE document_id IN (SELECT id FROM public.documents WHERE doc_type = 'DOE');
