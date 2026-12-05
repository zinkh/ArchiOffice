-- Les pièces des fiches de stagiaires (conventions, attestations : données personnelles) sont
-- réservées aux administrateurs, managers et au profil administratif. L'index RAG est lu par tous
-- les membres du cabinet (search_knowledge, chat des agents) : elles n'y entrent jamais.
-- Reprend rag_enqueue_document() de migrate_private_rag_hybrid.sql avec une seule condition en plus.
CREATE OR REPLACE FUNCTION public.rag_enqueue_document() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.resource_type = 'stagiaires' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' OR
     NEW.version IS DISTINCT FROM OLD.version OR
     NEW.file_url IS DISTINCT FROM OLD.file_url OR
     NEW.name IS DISTINCT FROM OLD.name OR
     NEW.project_id IS DISTINCT FROM OLD.project_id OR
     NEW.phase IS DISTINCT FROM OLD.phase OR
     NEW.resource_type IS DISTINCT FROM OLD.resource_type OR
     NEW.resource_id IS DISTINCT FROM OLD.resource_id THEN
    INSERT INTO public.rag_documents (tenant_id,document_id,source_version,status)
    VALUES (NEW.tenant_id,NEW.id,COALESCE(NEW.version,1),'queued')
    ON CONFLICT (document_id) DO UPDATE SET
      tenant_id=EXCLUDED.tenant_id,
      source_version=EXCLUDED.source_version,
      status='queued', attempts=0, next_attempt_at=now(),
      lease_until=NULL, updated_at=now();
  END IF;
  RETURN NEW;
END;
$$;

-- Ce qui a déjà été indexé est retiré (les fragments partent en cascade).
DELETE FROM public.rag_documents
WHERE document_id IN (SELECT id FROM public.documents WHERE resource_type = 'stagiaires');
