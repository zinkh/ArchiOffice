import { execFileSync } from 'node:child_process';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import * as absent from '../packages/agents-absent/server';
import * as absentClient from '../packages/agents-absent/client';

describe("ArchiOffice sans le module d'agents", () => {
  it('rend une liste d’agents vide et aucune autre route', async () => {
    const app = express();
    absent.registerAgentRoutes(app, {}, {});
    absent.registerMcpEndpoint(app, {}, '', '');
    expect((await request(app).get('/api/agents').expect(200)).body).toEqual([]);
    await request(app).post('/mcp').expect(404);
  });
  it('n’accepte aucun jeton MCP', async () => {
    expect(await absent.resolveMcpAccessToken({}, 'mcp_at_x', {})).toBeNull();
  });
  it('refuse de faire travailler un agent plutôt que de rendre un résultat vide', async () => {
    await expect(absent.buildAgentContext()).rejects.toThrow('pas installé');
  });
  it('laisse passer un changement de phase sans revue de projet', async () => {
    await expect(absent.onProjectPhaseChanged({}, {})).resolves.toBeUndefined();
    await expect(absent.projectReviewBrief({}, 't', 'p')).resolves.toBeNull();
    expect(absentClient.ProjectReviewDialog({ projectId: 'p', phase: 'APS', canEdit: true, onClose: () => {} })).toBeNull();
  });
  it('annonce l’absence aux écrans', () => {
    expect(absentClient.agentsAvailable).toBe(false);
  });
  it('aucun fichier du module n’est suivi par le dépôt public', () => {
    const tracked = execFileSync('git', ['ls-files', 'packages/archioffice-agents'], { encoding: 'utf8' });
    expect(tracked.trim()).toBe('');
  });
});
