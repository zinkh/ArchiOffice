-- Répartition des honoraires par mission conservée dans le contrat MOE.
--
-- Jusqu'ici, l'acceptation d'une proposition ne recopiait dans le contrat
-- qu'une part GLOBALE par cotraitant (`cotraitants[].fee_pct`, moyenne pondérée
-- des missions). Le détail fixé par la proposition (esquisse 60/40, APS 50/50,
-- APD 35/65...) était perdu, et « Reprendre la répartition du contrat » dans une
-- note d'honoraires remettait la même part sur toutes les missions.
--
-- Le contrat porte désormais, dans ses jsonb (aucune colonne ajoutée) :
--   - `cotraitants[].parts_missions` : { <id de mission>: <part en %> } ;
--   - `missions_list[].part_agence`  : part de l'agence sur la mission.
--
-- Cette migration reprend ces parts pour les contrats déjà créés, depuis la
-- proposition d'origine de l'affaire (`projects.source_proposal_id`). Elle ne
-- touche qu'aux éléments qui n'en ont pas encore, rattache un cotraitant à la
-- proposition par son `contact_id`, et ignore une répartition illisible.
-- Rejouable sans effet.

DO $$
DECLARE
  r RECORD;
  fee jsonb;
  missions jsonb;
  new_cts jsonb;
  new_missions jsonb;
BEGIN
  FOR r IN
    SELECT c.id, c.tenant_id, c.cotraitants, c.missions_list, pp.fee_distribution
    FROM contrats_moe c
    JOIN projects p ON p.id::text = c.project_id::text AND p.tenant_id = c.tenant_id
    JOIN proposals pp ON pp.id = p.source_proposal_id AND pp.tenant_id = c.tenant_id
    WHERE pp.fee_distribution IS NOT NULL AND pp.fee_distribution <> ''
  LOOP
    BEGIN
      fee := r.fee_distribution::jsonb;
    EXCEPTION WHEN others THEN
      CONTINUE; -- répartition illisible : contrat laissé tel quel
    END;
    missions := fee -> 'missions';
    IF missions IS NULL OR jsonb_typeof(missions) <> 'array' OR jsonb_array_length(missions) = 0 THEN
      CONTINUE;
    END IF;

    -- Parts des cotraitants, mission par mission (0 quand la proposition ne
    -- lui donne rien sur la mission).
    SELECT COALESCE(jsonb_agg(
      CASE
        WHEN ct ? 'parts_missions' OR COALESCE(ct->>'contact_id', '') = '' THEN ct
        ELSE ct || jsonb_build_object('parts_missions', (
          SELECT COALESCE(jsonb_object_agg(m->>'id',
            CASE WHEN jsonb_typeof(m->'percentages'->(ct->>'contact_id')) = 'number'
              THEN m->'percentages'->(ct->>'contact_id') ELSE to_jsonb(0) END), '{}'::jsonb)
          FROM jsonb_array_elements(missions) m
          WHERE COALESCE(m->>'id', '') <> ''
        ))
      END ORDER BY ord), '[]'::jsonb)
    INTO new_cts
    FROM jsonb_array_elements(COALESCE(r.cotraitants, '[]'::jsonb)) WITH ORDINALITY AS e(ct, ord);

    -- Part de l'agence (`percentages.architect`) sur chaque mission du contrat.
    SELECT COALESCE(jsonb_agg(
      CASE
        WHEN cm ? 'part_agence' THEN cm
        ELSE COALESCE((
          SELECT cm || jsonb_build_object('part_agence', m->'percentages'->'architect')
          FROM jsonb_array_elements(missions) m
          WHERE m->>'id' = cm->>'id' AND jsonb_typeof(m->'percentages'->'architect') = 'number'
          LIMIT 1
        ), cm)
      END ORDER BY ord), '[]'::jsonb)
    INTO new_missions
    FROM jsonb_array_elements(COALESCE(r.missions_list, '[]'::jsonb)) WITH ORDINALITY AS e(cm, ord);

    IF new_cts IS DISTINCT FROM COALESCE(r.cotraitants, '[]'::jsonb)
       OR new_missions IS DISTINCT FROM COALESCE(r.missions_list, '[]'::jsonb) THEN
      UPDATE contrats_moe
      SET cotraitants = new_cts, missions_list = new_missions
      WHERE id = r.id AND tenant_id = r.tenant_id;
    END IF;
  END LOOP;
END $$;
