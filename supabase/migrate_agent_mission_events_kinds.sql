-- Journal des missions d'agents : types d'événement ajoutés par les corrections et
-- l'exécution des propositions (PR 826). Sans eux, « Enregistrer la correction »
-- échouait sur agent_mission_events_kind_check et l'exécution d'un mail laissait la
-- mission en « applying » après l'envoi.
ALTER TABLE public.agent_mission_events DROP CONSTRAINT IF EXISTS agent_mission_events_kind_check;
ALTER TABLE public.agent_mission_events ADD CONSTRAINT agent_mission_events_kind_check
  CHECK (kind IN ('created','claimed','planned','handoff','specialist','review','approved','completed','failed','cancelled','retry','edited','executed'));
