-- ============================================================
-- MIGRATION : l'organisme d'un contact est la fiche à laquelle il est rattaché
-- ============================================================
--
-- « Organisme » (texte, contacts.company_name) et « Société de rattachement »
-- (lien, contacts.company_contact_id) ne font plus qu'un champ. Reprise :
--   1. personne déjà rattachée dont le texte diffère : elle reprend le nom de la
--      fiche, et l'ancien texte est conservé dans ses notes ;
--   2. personne non rattachée dont le texte désigne UNE seule fiche d'organisme
--      du même cabinet : elle y est rattachée.
-- Un texte sans fiche correspondante, ou qui en désigne plusieurs, reste inchangé.
-- Après migrate_contact_relations.sql. Peut être rejouée. Mêmes règles que
-- src/lib/organismes.ts (l'application aligne ensuite à chaque écriture).

CREATE TEMP TABLE tmp_organismes AS
SELECT id, tenant_id, company_name, company_contact_id, coalesce(is_personal, false) AS perso, cle,
       (cle <> '' AND (personne = '' OR personne = cle)) AS est_organisme
FROM (
  SELECT c.*,
    btrim(regexp_replace(translate(lower(coalesce(company_name, '')),
      'àâäáãçéèêëîïíìôöóòõùûüúÿñ', 'aaaaaceeeeiiiiooooouuuuyn'), '[^a-z0-9]+', ' ', 'g')) AS cle,
    btrim(regexp_replace(translate(lower(concat_ws(' ', first_name, last_name)),
      'àâäáãçéèêëîïíìôöóòõùûüúÿñ', 'aaaaaceeeeiiiiooooouuuuyn'), '[^a-z0-9]+', ' ', 'g')) AS personne
  FROM contacts c
) n;

-- 1. Déjà rattachées, texte différent.
UPDATE contacts p
SET company_name = o.company_name,
    notes = CASE
      WHEN tp.cle <> '' AND tp.cle <> o.cle
        THEN concat_ws(E'\n\n', nullif(btrim(p.notes), ''), 'Ancien organisme saisi : ' || btrim(p.company_name))
      ELSE p.notes END
FROM tmp_organismes tp, tmp_organismes o
WHERE tp.id = p.id AND o.id = p.company_contact_id AND o.tenant_id = p.tenant_id
  AND NOT tp.est_organisme AND o.est_organisme
  AND p.company_name IS DISTINCT FROM o.company_name;

-- 2. Non rattachées, une seule fiche du même nom.
UPDATE contacts p
SET company_contact_id = o.id, company_name = o.company_name
FROM tmp_organismes tp
JOIN (
  SELECT tenant_id, cle, min(id) AS id, min(company_name) AS company_name
  FROM tmp_organismes
  WHERE est_organisme AND NOT perso AND company_contact_id IS NULL
  GROUP BY tenant_id, cle HAVING count(*) = 1
) o ON o.tenant_id = tp.tenant_id AND o.cle = tp.cle
WHERE tp.id = p.id AND p.company_contact_id IS NULL AND NOT tp.est_organisme;

DROP TABLE tmp_organismes;
