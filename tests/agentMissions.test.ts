import { describe, it, expect, vi, beforeEach } from 'vitest';
import { FakeSupabaseAdmin } from './fakeSupabaseAdmin';

// No external model invocation during these tests.
const mockChat = vi.fn();
vi.mock('@zinkh/archioffice-agents/server/llm', () => ({
  resolveLlmProvider: () => ({ id: 'mock', model: 'mock-model', chat: mockChat }),
  getTenantAiConfig: async () => ({}),
}));

import { checkMissionEvidence, MissionEvidenceError, missionExcerpt, parseMissionPlan, runAgentMission } from '../server/agentMissions';

const SOURCE = 'La maîtrise d\'ouvrage demande un compte-rendu avant vendredi 16 octobre 2026.';

const withTask = (overrides: Record<string, unknown> = {}) => JSON.stringify({
  actionable: true,
  summary: 'Un compte-rendu est attendu.',
  task: {
    title: 'Préparer le compte-rendu',
    description: 'Préparer le document demandé.',
    priority: 'high',
    due_date: '2026-10-16',
    evidence: 'La maîtrise d\'ouvrage demande un compte-rendu',
    ...overrides,
  },
  delegate_agent_id: 'specialist-1',
  handoff_question: 'Vérifier le point DET.',
});

describe('missions agentiques — fidélité à la source', () => {
  it('conserve les citations exactes et la date explicitement fournie', () => {
    const plan = parseMissionPlan(withTask(), SOURCE, ['specialist-1']);
    expect(plan.actionable).toBe(true);
    expect(plan.task?.evidence).toBe('La maîtrise d\'ouvrage demande un compte-rendu');
    expect(plan.task?.due_date).toBe('2026-10-16');
    expect(plan.delegate_agent_id).toBe('specialist-1');
  });

  it('refuse une citation inventée même si le titre semble raisonnable', () => {
    expect(() => parseMissionPlan(withTask({ evidence: 'Le compte-rendu est urgent et validé' }), SOURCE, []))
      .toThrow(/citation exacte/);
  });

  it('refuse une citation trop courte pour justifier une écriture', () => {
    expect(() => parseMissionPlan(withTask({ evidence: 'avant' }), SOURCE, []))
      .toThrow(/citation exacte/);
  });

  it('tolère la typographie : apostrophe courbe, espace insécable, casse, accents', () => {
    const source = 'Message : La maîtrise d’ouvrage demande\u00a0un compte-rendu avant vendredi.';
    expect(checkMissionEvidence(source, 'la maitrise d\'ouvrage demande un compte-rendu', 'T')).toBeNull();
    const plan = parseMissionPlan(withTask({ evidence: 'La maîtrise d\'ouvrage demande un compte-rendu' }), source, []);
    expect(plan.task?.evidence).toBe('La maîtrise d\'ouvrage demande un compte-rendu');
  });

  it('tolère une citation recopiée sur une seule ligne alors que la source la coupe', () => {
    const source = 'Bonjour,\r\nla maîtrise d\'ouvrage demande\n  un compte-rendu\navant vendredi.';
    expect(checkMissionEvidence(source, 'la maîtrise d\'ouvrage demande un compte-rendu', 'T')).toBeNull();
  });

  it('distingue titre vide, citation courte et citation absente', () => {
    expect(checkMissionEvidence(SOURCE, 'La maîtrise d\'ouvrage demande un compte-rendu', '')).toBe('titre_vide');
    expect(checkMissionEvidence(SOURCE, 'avant', 'T')).toBe('citation_courte');
    expect(checkMissionEvidence(SOURCE, '!!! ??? ...', 'T')).toBe('citation_courte');
    expect(checkMissionEvidence(SOURCE, 'Le compte-rendu est urgent et validé', 'T')).toBe('citation_absente');
  });

  it('ne valide pas une citation reformulée, même proche de la source', () => {
    expect(checkMissionEvidence(SOURCE, 'La maîtrise d\'ouvrage exige un compte-rendu', 'T')).toBe('citation_absente');
  });

  it('porte la raison dans l\'erreur levée', () => {
    try {
      parseMissionPlan(withTask({ evidence: 'Le compte-rendu est urgent et validé' }), SOURCE, []);
      throw new Error('aurait dû lever');
    } catch (e) {
      expect(e).toBeInstanceOf(MissionEvidenceError);
      expect((e as MissionEvidenceError).reason).toBe('citation_absente');
      expect((e as MissionEvidenceError).final).toBe(false);
    }
  });

  it('n\'autorise pas un passage de relais vers un agent hors du cabinet', () => {
    const plan = parseMissionPlan(withTask(), SOURCE, ['autre-agent']);
    expect(plan.delegate_agent_id).toBeNull();
  });

  it('neutralise une date non conforme et une priorité inconnue', () => {
    const plan = parseMissionPlan(withTask({ due_date: 'vendredi', priority: 'catastrophique' }), SOURCE, []);
    expect(plan.task?.due_date).toBeNull();
    expect(plan.task?.priority).toBe('normal');
  });

  it('respecte une source sans action claire', () => {
    const plan = parseMissionPlan('Voici : ' + JSON.stringify({
      actionable: false, summary: 'Simple information', task: null,
      delegate_agent_id: 'specialist-1', handoff_question: '',
    }), SOURCE, ['specialist-1']);
    expect(plan.actionable).toBe(false);
    expect(plan.task).toBeNull();
    expect(plan.delegate_agent_id).toBeNull();
  });

  it('rejette une sortie non structurée, sans tentative de deviner', () => {
    expect(() => parseMissionPlan('Je vais créer la tâche.', SOURCE, []))
      .toThrow(/JSON/);
  });

  it('borne le texte source avant son enregistrement', () => {
    expect(missionExcerpt('a'.repeat(13000))).toHaveLength(12000);
    expect(missionExcerpt(' texte ')).toBe('texte');
  });
});

describe('mission runner — persistence and agent handoff', () => {
  let db: FakeSupabaseAdmin;
  const deps = {
    reserveAiCredit: async () => true,
    estimateReserveCents: async () => 5,
    settleAiCredit: async () => ({ costCents: 2, newBalance: 98 }),
    refundAiCredit: async () => {},
  };
  beforeEach(() => {
    db = new FakeSupabaseAdmin();
    mockChat.mockReset();
    db.seed('profiles', [{ id: 'user-1', tenant_id: 'tenant-1' }]);
    db.seed('tenants', [{ id: 'tenant-1', agent_billing_mode: 'prepaid', ai_credit_balance_eur_cents: 100, agent_missions_enabled: true, agent_missions_capture_mail: false, agent_missions_capture_mail_review: false }]);
    db.seed('agents', [
      { id: 'agent-1', tenant_id: 'tenant-1', name: 'Sophie', role_title: 'Coordinatrice', delegate_enabled: true, is_active: true },
      { id: 'specialist-1', tenant_id: 'tenant-1', name: 'Karim', role_title: 'DET', is_active: true },
      { id: 'outsider', tenant_id: 'tenant-2', name: 'Externe', role_title: 'Inconnu', is_active: true },
    ]);
    db.seed('agent_missions', [{
      id: 'mission-1', tenant_id: 'tenant-1', created_by: 'user-1',
      coordinator_agent_id: 'agent-1', source_type: 'manual', source_ref: null,
      source_excerpt: SOURCE, instruction: 'Préparer les suites à donner',
      status: 'queued', plan: null, attempts: 0, lease_until: null, created_at: new Date().toISOString(),
    }]);
  });

  it('enregistre une proposition puis un avis spécialisé en deux exécutions sans créer de tâche', async () => {
    mockChat.mockResolvedValueOnce({
      text: withTask(), usage: { inputTokens: 120, outputTokens: 60 }, toolCalls: [],
    }).mockResolvedValueOnce({
      text: 'Le compte-rendu doit préciser les réserves.', usage: { inputTokens: 75, outputTokens: 30 }, toolCalls: [],
    });
    const first = db.getTable('agent_missions')[0];
    expect(await runAgentMission(db as any, first, deps)).toBe(true);
    const delegated = db.getTable('agent_missions')[0];
    expect(delegated.status).toBe('delegated');
    expect(delegated.delegate_agent_id).toBe('specialist-1');
    expect(delegated.task_proposal.title).toBe('Préparer le compte-rendu');
    expect(db.getTable('tasks')).toHaveLength(0);
    expect(await runAgentMission(db as any, { ...delegated }, deps)).toBe(true);
    const ready = db.getTable('agent_missions')[0];
    expect(ready.status).toBe('review');
    expect(ready.specialist_report).toContain('réserves');
    expect(db.getTable('tasks')).toHaveLength(0);
    expect(db.getTable('agent_mission_events').map(e => e.kind)).toEqual(['handoff', 'specialist']);
    expect(mockChat).toHaveBeenCalledTimes(2);
    expect(mockChat.mock.calls.every(call => call[0].tools?.length === 0)).toBe(true);
  });

  it('coordination et spécialiste consultent uniquement leurs passages autorisés, puis gardent leurs références', async () => {
    db.getTable('agents').find(x=>x.id==='agent-1')!.docs_read_enabled=true;
    db.getTable('agents').find(x=>x.id==='specialist-1')!.docs_read_enabled=true;
    const calls:string[]=[];
    const rpc=db.rpc;
    db.rpc=async (name:string, params:any) => {
      if(name==='rag_search_private_v2') {
        calls.push(params.p_agent_id);
        return {data:[{
          document_id:'cctp-1',document_name:'CCTP',document_version:2,
          project_id:null,phase:'DET',chunk_id:'123e4567-e89b-12d3-a456-426614174000',
          ordinal:0,page_number:null,section_title:'Couverture',
          content:'Un support de couverture doit être confirmé avant exécution.',
          score:0.15,
        }],error:null};
      }
      return rpc.call(db,name,params);
    };
    mockChat.mockResolvedValueOnce({
      text:withTask(),usage:{inputTokens:120,outputTokens:60},toolCalls:[],
    }).mockResolvedValueOnce({
      text:'Avis spécialisé sous réserve de vérification.',usage:{inputTokens:75,outputTokens:30},toolCalls:[],
    });
    try {
      expect(await runAgentMission(db as any,{...db.getTable('agent_missions')[0]},deps)).toBe(true);
      const delegated=db.getTable('agent_missions')[0];
      expect(delegated.task_proposal.evidence).toContain('maîtrise d');
      expect(delegated.rag_references).toHaveLength(1);
      expect(delegated.rag_references[0].version).toBe(2);
      expect(mockChat.mock.calls[0][0].messages[0].content).toContain('CCTP');
      expect(await runAgentMission(db as any,{...delegated},deps)).toBe(true);
      expect(db.getTable('agent_missions')[0].specialist_rag_references).toHaveLength(1);
      expect(calls).toEqual(['agent-1','specialist-1']);
      expect(db.getTable('tasks')).toHaveLength(0);
    }finally{db.rpc=rpc;}
  });

  it('reconnaît le dossier cité, propose une réponse par mail et attribue la tâche à un membre', async () => {
    const job = db.getTable('agent_missions')[0];
    job.source_excerpt = 'De : Jean <jean@entreprise.fr>\nAffaire 2412 Maison Martin : ' + SOURCE;
    db.seed('projects', [{ id: 'p-2412', tenant_id: 'tenant-1', name: 'Maison Martin', project_code: '2412' }]);
    db.seed('documents', [{ id: 'doc-cr', tenant_id: 'tenant-1', project_id: 'p-2412', name: 'CR 12.pdf', resource_type: 'projects', uploaded_at: '2026-10-01' }]);
    db.seed('profiles', [{ id: 'user-2', tenant_id: 'tenant-1', name: 'Claire Petit', email: 'claire@cabinet.fr' }]);
    db.seed('tenant_memberships', [
      { id: 'm1', user_id: 'user-1', tenant_id: 'tenant-1', is_default: true },
      { id: 'm2', user_id: 'user-2', tenant_id: 'tenant-1', is_default: true },
    ]);
    const output = JSON.parse(withTask({ assignee_id: 'user-2' }));
    output.delegate_agent_id = null;
    output.dossier = { type: 'project', id: 'p-2412' };
    output.action = { kind: 'reply_email', to: 'jean@entreprise.fr', subject: 'CR', body: 'Ci-joint.', document_ids: ['doc-cr', 'doc-inconnu'] };
    mockChat.mockResolvedValueOnce({ text: JSON.stringify(output), usage: { inputTokens: 10, outputTokens: 10 }, toolCalls: [] });

    expect(await runAgentMission(db as any, { ...job }, deps)).toBe(true);
    const prompt = mockChat.mock.calls[0][0].messages[0].content as string;
    expect(prompt).toContain('2412 Maison Martin');
    expect(prompt).toContain('Claire Petit');
    const saved = db.getTable('agent_missions')[0];
    expect(saved.status).toBe('review');
    expect(saved.project_id).toBe('p-2412');
    expect(saved.plan.dossier).toMatchObject({ type: 'project', id: 'p-2412' });
    expect(saved.plan.action).toMatchObject({ kind: 'reply_email', to: 'jean@entreprise.fr', documents: [{ id: 'doc-cr', name: 'CR 12.pdf' }] });
    expect(saved.task_proposal).toMatchObject({ assignee_id: 'user-2', assignee_name: 'Claire Petit' });
  });

  it('une mission sans affaire ne consulte pas les documents des autres affaires', async () => {
    db.getTable('agents').find(x=>x.id==='agent-1')!.docs_read_enabled=true;
    const rpc=db.rpc;
    const row=(id:string,project_id:string|null,name:string)=>({
      document_id:id,document_name:name,document_version:1,project_id,phase:null,
      chunk_id:'123e4567-e89b-12d3-a456-42661417400'+id.length,ordinal:0,page_number:null,section_title:null,
      content:'Passage du document '+name+'.',score:0.1,
    });
    let limit=0;
    db.rpc=async (name:string, params:any) => {
      if(name==='rag_search_private_v2') {
        limit=params.p_limit;
        return {data:[row('galle','p-galle','RC MOE NANCY GALLE.pdf'),row('dp','p-jpm','DP 54 395.pdf'),row('modele','',' Modèle')].map(r=>({...r,project_id:r.project_id||null})),error:null};
      }
      return rpc.call(db,name,params);
    };
    mockChat.mockResolvedValueOnce({text:withTask(),usage:{inputTokens:10,outputTokens:10},toolCalls:[]});
    try {
      expect(await runAgentMission(db as any,{...db.getTable('agent_missions')[0]},deps)).toBe(true);
      const saved=db.getTable('agent_missions')[0];
      expect(saved.rag_references.map((r:any)=>r.document_name)).toEqual([' Modèle']);
      expect(mockChat.mock.calls[0][0].messages[0].content).not.toContain('NANCY GALLE');
      expect(limit).toBeGreaterThan(4);
    }finally{db.rpc=rpc;}
  });

  it('sans droit de lecture documentaire, aucun passage RAG ne quitte le moteur vers le modèle', async () => {
    mockChat.mockResolvedValue({
      text:withTask(),usage:{inputTokens:120,outputTokens:60},toolCalls:[],
    });
    expect(await runAgentMission(db as any,{...db.getTable('agent_missions')[0]},deps)).toBe(true);
    expect(mockChat.mock.calls[0][0].messages[0].content).not.toContain('EXTRAITS DOCUMENTAIRES');
    expect(db.getTable('agent_missions')[0].rag_references).toEqual([]);
  });

  const goodPlan = () => ({ text: withTask(), usage: { inputTokens: 100, outputTokens: 50 }, toolCalls: [] });
  const badPlan = (evidence = 'Le compte-rendu est urgent et validé') => ({
    text: withTask({ evidence }), usage: { inputTokens: 100, outputTokens: 50 }, toolCalls: [],
  });

  it('relance une fois le modèle avec la raison du refus, puis enregistre la proposition', async () => {
    mockChat.mockResolvedValueOnce(badPlan()).mockResolvedValueOnce(goodPlan());
    const job = db.getTable('agent_missions')[0];
    expect(await runAgentMission(db as any, job, deps)).toBe(true);
    expect(mockChat).toHaveBeenCalledTimes(2);
    const retryPrompt = mockChat.mock.calls[1][0].messages[0].content as string;
    expect(retryPrompt).toContain('CORRECTION');
    expect(retryPrompt).toContain('ne figure pas dans la source');
    expect(retryPrompt).not.toContain('Le compte-rendu est urgent et validé');
    expect(db.getTable('agent_missions')[0].status).toBe('delegated');
    const events = db.getTable('agent_mission_events');
    expect(events.map(e => e.kind)).toEqual(['retry', 'handoff']);
    expect(events[0].detail).toContain('citation_absente');
    expect(events[0].detail).toContain('Le compte-rendu est urgent et validé');
  });

  it('échoue définitivement après la relance, sans les tentatives aveugles de l\'ancien comportement', async () => {
    mockChat.mockResolvedValue(badPlan());
    const job = db.getTable('agent_missions')[0];
    expect(await runAgentMission(db as any, job, deps)).toBe(false);
    expect(mockChat).toHaveBeenCalledTimes(2);
    const mission = db.getTable('agent_missions')[0];
    expect(mission.status).toBe('failed');
    expect(mission.attempts).toBe(1);
    expect(mission.error_message).toContain('citation exacte');
    expect(mission.error_message).toContain('citation_absente');
    const events = db.getTable('agent_mission_events');
    expect(events.map(e => e.kind)).toEqual(['retry', 'failed']);
    expect(events[1].detail).toContain('Citation proposée');
    expect(events[1].detail).toContain('Le compte-rendu est urgent et validé');
  });

  it('accepte du premier coup une citation qui ne diffère que par la typographie', async () => {
    db.getTable('agent_missions')[0].source_excerpt = 'La maîtrise d’ouvrage demande\u00a0un compte-rendu avant vendredi.';
    mockChat.mockResolvedValueOnce(goodPlan());
    const job = db.getTable('agent_missions')[0];
    expect(await runAgentMission(db as any, job, deps)).toBe(true);
    expect(mockChat).toHaveBeenCalledTimes(1);
    expect(db.getTable('agent_mission_events').map(e => e.kind)).toEqual(['handoff']);
  });

  it('ne relance pas pour une erreur sans lien avec la citation', async () => {
    mockChat.mockResolvedValue({ text: 'Je vais créer la tâche.', usage: { inputTokens: 10, outputTokens: 5 }, toolCalls: [] });
    const job = db.getTable('agent_missions')[0];
    expect(await runAgentMission(db as any, job, deps)).toBe(false);
    expect(mockChat).toHaveBeenCalledTimes(1);
    const mission = db.getTable('agent_missions')[0];
    expect(mission.status).toBe('queued');
    expect(mission.attempts).toBe(1);
  });

  it('une mission en attente ne consomme aucun crédit quand le cabinet désactive l’autonomie', async () => {
    db.getTable('tenants')[0].agent_missions_enabled = false;
    const first = { ...db.getTable('agent_missions')[0] };
    expect(await runAgentMission(db as any, first, deps)).toBe(false);
    expect(db.getTable('agent_missions')[0].status).toBe('queued');
    expect(mockChat).not.toHaveBeenCalled();
  });

  it('une mission déjà revendiquée ne se traite pas deux fois', async () => {
    mockChat.mockResolvedValue({
      text: withTask(), usage: { inputTokens: 1, outputTokens: 1 }, toolCalls: [],
    });
    const job = { ...db.getTable('agent_missions')[0] };
    expect(await runAgentMission(db as any, job, deps)).toBe(true);
    // Simule un second worker qui conserve l'état queued obsolète.
    // La transition CAS doit refuser cette seconde revendication.
    expect(await runAgentMission(db as any, job, deps)).toBe(false);
    expect(mockChat).toHaveBeenCalledTimes(1);
  });

  it('une erreur incrémente les tentatives mais conserve la mission', async () => {
    mockChat.mockRejectedValue(new Error('Fournisseur temporairement indisponible'));
    const job = db.getTable('agent_missions')[0];
    expect(await runAgentMission(db as any, job, deps)).toBe(false);
    const updated = db.getTable('agent_missions')[0];
    expect(updated.status).toBe('queued');
    expect(updated.attempts).toBe(1);
    expect(updated.next_attempt_at).toBeTruthy();
    expect(updated.error_message).toContain('temporairement');
  });
});
