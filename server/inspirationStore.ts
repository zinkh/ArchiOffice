// Lectures et écritures partagées par les planches d'une affaire (server/routes/inspirations.ts) et le
// catalogue du cabinet (server/routes/inspirationCatalogue.ts).

const PHASES = new Set(['ESQ', 'APS', 'APD', 'PC', 'PRO', 'DCE']);

export function phaseOf(value: unknown): string {
  const phase = String(value || 'ESQ').toUpperCase();
  return PHASES.has(phase) ? phase : 'ESQ';
}

export function cleanText(value: unknown, max = 1000): string | null {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
}

/** Colonne ou contrainte d'avant supabase/migrate_inspiration_catalogue.sql. */
export function isCatalogueNotMigrated(error: any): boolean {
  const text = `${error?.code ?? ''} ${error?.message ?? ''}`;
  return (/42703|PGRST204/.test(text) && /origin_item_id/.test(text)) || (/23502/.test(text) && /project_id/.test(text));
}

export const CATALOGUE_NOT_MIGRATED = {
  error: 'Le catalogue du cabinet n’est pas encore activé sur cette installation.',
  code: 'INSPIRATION_CATALOGUE_NOT_MIGRATED',
};

/** Colonne d'avant supabase/migrate_inspiration_visibility.sql. */
export function isVisibilityNotMigrated(error: any): boolean {
  const text = `${error?.code ?? ''} ${error?.message ?? ''}`;
  return /42703|PGRST204/.test(text) && /visibility|show_public_inspirations/.test(text);
}

export const VISIBILITY_NOT_MIGRATED = {
  error: 'Le partage des références n’est pas encore activé sur cette installation.',
  code: 'INSPIRATION_VISIBILITY_NOT_MIGRATED',
};

/** Colonne d'avant supabase/migrate_inspiration_tags.sql. */
export function isTagsNotMigrated(error: any): boolean {
  const text = `${error?.code ?? ''} ${error?.message ?? ''}`;
  return /42703|PGRST204/.test(text) && /\btags\b/.test(text);
}

export const TAGS_NOT_MIGRATED = {
  error: 'Les tags des références ne sont pas encore activés sur cette installation.',
  code: 'INSPIRATION_TAGS_NOT_MIGRATED',
};

/** Lien d'une référence : http(s) seulement. Il est montré aux autres cabinets quand elle est publique. */
export function httpUrlOf(value: unknown): string | null {
  const text = cleanText(value, 3000);
  if (!text) return null;
  try {
    const url = new URL(text);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export function createInspirationStore(supabaseAdmin: any) {
  const loadProject = async (projectId: string, tenantId: string) => {
    const { data } = await supabaseAdmin.from('projects')
      .select('project_code, name')
      .eq('id', projectId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    return data as any;
  };

  const loadBoard = async (boardId: string, tenantId: string) => {
    const { data } = await supabaseAdmin.from('inspiration_boards')
      .select('*')
      .eq('id', boardId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    return data as any;
  };

  const loadItem = async (itemId: string, tenantId: string) => {
    const { data } = await supabaseAdmin.from('inspiration_items')
      .select('*')
      .eq('id', itemId)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    return data as any;
  };

  /** Référence publique, quel que soit son cabinet. À ne rendre au client qu'à travers `publicView`. */
  const loadPublicItem = async (itemId: string) => {
    const { data, error } = await supabaseAdmin.from('inspiration_items')
      .select('*')
      .eq('id', itemId)
      .eq('visibility', 'public')
      .maybeSingle();
    if (error && !isVisibilityNotMigrated(error)) throw error;
    return (data ?? null) as any;
  };

  const ensurePlacement = async (
    tenantId: string,
    projectId: string,
    boardId: string,
    itemId: string,
    requestedId?: string | null,
    zIndex = 0,
  ) => {
    const { data: existing } = await supabaseAdmin.from('inspiration_board_items')
      .select('*')
      .eq('tenant_id', tenantId)
      .eq('board_id', boardId)
      .eq('item_id', itemId)
      .maybeSingle();
    if (existing) return existing;

    const now = new Date().toISOString();
    const { data, error } = await supabaseAdmin.from('inspiration_board_items')
      .insert({
        id: requestedId || crypto.randomUUID(),
        tenant_id: tenantId,
        project_id: projectId,
        board_id: boardId,
        item_id: itemId,
        z_index: zIndex,
        created_at: now,
        updated_at: now,
      })
      .select().single();
    if (error) throw error;
    return data;
  };

  return { loadProject, loadBoard, loadItem, loadPublicItem, ensurePlacement };
}
