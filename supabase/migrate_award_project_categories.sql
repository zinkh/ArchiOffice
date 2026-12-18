-- NULL conserve le classement automatique à partir de l'objet.
ALTER TABLE tenant_award_notices ADD COLUMN IF NOT EXISTS project_category text;
ALTER TABLE tenders ADD COLUMN IF NOT EXISTS project_category text;
