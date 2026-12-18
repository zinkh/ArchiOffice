ALTER TABLE tenders ADD COLUMN IF NOT EXISTS consultation_summary text;

CREATE INDEX IF NOT EXISTS tender_watch_history_idx
  ON tender_rss_matches (tenant_id, (coalesce(pub_date, created_at)) DESC, id);

CREATE OR REPLACE VIEW tender_watch_history WITH (security_invoker = true) AS
SELECT m.*, s.name AS source_name, coalesce(m.pub_date, m.created_at) AS listed_at,
       concat_ws(' ', m.title, s.name, m.ville_execution, m.pouvoir_adjudicateur, m.description) AS search_text
FROM tender_rss_matches m
JOIN tender_rss_sources s ON s.id = m.source_id AND s.tenant_id = m.tenant_id
WHERE coalesce(m.pub_date, m.created_at) >= current_date - interval '6 months';

GRANT SELECT ON tender_watch_history TO service_role;
