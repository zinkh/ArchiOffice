import { describe, it, expect } from 'vitest';
import { FakeSupabaseAdmin } from './fakeSupabaseAdmin';
import { filterStoredReferences, keepMissionScope, mailBelongsToOtherCabinet, missionSourceLabel } from '../server/missionScope';

describe('périmètre documentaire d\'une mission', () => {
  const refs = [
    { source: 'cabinet', document_id: 'd-gogi', project_id: 'p-gogi', document_name: 'Devis' },
    { source: 'cabinet', document_id: 'd-galle', project_id: 'p-galle', document_name: 'RC Nancy Gallé' },
    { source: 'cabinet', document_id: 'd-modele', project_id: null, document_name: 'Modèle du cabinet' },
    { source: 'mutualized', document_name: 'Référentiel technique mutualisé' },
  ];

  it('une mission d\'affaire ne garde que les documents de cette affaire', () => {
    expect(keepMissionScope(refs, 'p-gogi').map(r => r.document_name))
      .toEqual(['Devis', 'Référentiel technique mutualisé']);
  });

  it('une mission sans affaire écarte les documents de toutes les affaires', () => {
    expect(keepMissionScope(refs, null).map(r => r.document_name))
      .toEqual(['Modèle du cabinet', 'Référentiel technique mutualisé']);
  });

  it('filtre les références déjà enregistrées d\'après l\'affaire réelle du document', async () => {
    const db = new FakeSupabaseAdmin();
    db.seed('documents', [
      { id: 'd-gogi', tenant_id: 't1', project_id: 'p-gogi' },
      { id: 'd-galle', tenant_id: 't1', project_id: 'p-galle' },
      { id: 'd-modele', tenant_id: 't1', project_id: null },
      { id: 'd-autre', tenant_id: 't2', project_id: null },
    ]);
    // Les anciennes références ne portaient pas l'affaire : elle est relue en base.
    const stored = [
      { source: 'cabinet', document_id: 'd-galle', document_name: 'RC Nancy Gallé' },
      { source: 'cabinet', document_id: 'd-modele', document_name: 'Modèle du cabinet' },
      { source: 'cabinet', document_id: 'd-autre', document_name: 'Autre cabinet' },
    ];
    expect((await filterStoredReferences(db as any, 't1', null, stored)).map(r => r.document_name))
      .toEqual(['Modèle du cabinet']);
    expect((await filterStoredReferences(db as any, 't1', 'p-galle', stored)).map(r => r.document_name))
      .toEqual(['RC Nancy Gallé']);
    expect(await filterStoredReferences(db as any, 't1', null, null)).toEqual([]);
  });

  it('lit l\'objet et l\'expéditeur d\'un mail', () => {
    expect(missionSourceLabel('De : "MH Maître" <mh@example.fr>\nObjet : Re: Devis signé\nContenu : ...'))
      .toEqual({ subject: 'Re: Devis signé', sender: 'MH Maître' });
    expect(missionSourceLabel('Email transféré, objet : Plans APD\nDe : archi@example.fr'))
      .toEqual({ subject: 'Plans APD', sender: 'archi@example.fr' });
    expect(missionSourceLabel('Texte libre sans en-tête')).toEqual({ subject: null, sender: null });
  });

  it('repère un mail déjà classé dans un autre cabinet de la personne', async () => {
    const db = new FakeSupabaseAdmin();
    db.seed('profiles', [{ id: 'u1', tenant_id: 'aazs' }]);
    db.seed('tenant_memberships', [
      { user_id: 'u1', tenant_id: 'aazs', is_default: true },
      { user_id: 'u1', tenant_id: 'aacz', is_default: false },
    ]);
    db.seed('email_links', [
      { id: 'l1', tenant_id: 'aacz', external_message_id: 'msg-devis', local_type: 'project', local_id: 'p1' },
      { id: 'l2', tenant_id: 'aazs', external_message_id: 'msg-galle', local_type: 'project', local_id: 'p2' },
    ]);
    expect(await mailBelongsToOtherCabinet(db as any, 'u1', 'aazs', 'msg-devis')).toBe(true);
    expect(await mailBelongsToOtherCabinet(db as any, 'u1', 'aazs', 'msg-galle')).toBe(false);
    expect(await mailBelongsToOtherCabinet(db as any, 'u1', 'aazs', '')).toBe(false);
  });
});
