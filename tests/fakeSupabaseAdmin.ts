// A minimal in-memory stand-in for the Supabase JS client, used to drive
// Supertest integration tests against createApp() (see testServer.ts).
//
// The originally-planned approach (Phase 2 of the engineering-maturity plan)
// was to run these tests against a real embedded-postgres instance fronted by
// a real PostgREST binary — mirroring electron/pgBootstrap.cjs, which already
// does exactly that for the offline desktop build. That's not viable in this
// sandbox: PostgREST has no npm-packaged binary, pgBootstrap.cjs downloads it
// from GitHub Releases at build time, and this environment's network policy
// blocks github.com (confirmed: `curl https://github.com/...` → 403). Rather
// than skip Phase 2's regression tests entirely, this fake reimplements just
// enough of the PostgREST-flavored query-builder surface (`.from().select()
// .eq().single()` etc.) that server.ts's route handlers actually use, backed
// by plain in-memory tables. It intentionally does NOT implement embedded
// relations (`select('*, table(*)')` joins resolve to the flat row only,
// missing the joined sub-object) — the tenant-isolation tests here only
// assert on top-level fields and HTTP status, which this covers correctly.
//
// Swap-in path for a real CI environment with network access: vendor the
// PostgREST binary per electron/pgBootstrap.cjs's own TODO, then replace this
// fake with electron/pgBootstrap.cjs's startOfflineDataStack() and point
// SUPABASE_URL at its postgrestUrl — no changes needed on the server.ts side,
// since both speak the same createClient(url, key) interface.

type Row = Record<string, any>;

// Shallow-clones what execute() hands back to callers — see the "select"
// comment below for why this matters. Rows in this fake are flat DB records
// (no nested objects of our own besides embedded-relation stand-ins, which
// this fake doesn't populate anyway — see the file-level comment), so a
// shallow clone is enough to break aliasing with the stored row.
function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(v => ({ ...v })) as any;
  if (value && typeof value === 'object') return { ...value } as any;
  return value;
}

interface FakeUser {
  id: string;
  email: string;
}

const FAKE_MAX_ROWS = 1000;

export class FakeSupabaseAdmin {
  private tables = new Map<string, Row[]>();
  private tokenToUser = new Map<string, FakeUser>();

  private adminUsers = new Map<string, { id: string; email: string }>();
  // Séquences de next_document_number : (cabinet|série) -> dernière valeur émise.
  private docSequences = new Map<string, number>();
  /** Quand vrai, rpc('next_document_number') répond comme une base sans la migration (PGRST202). */
  public documentSequencesUnavailable = false;
  /** Octets hébergés par cabinet, tels que les mesurerait tenant_storage_bytes ; absent = fonction non migrée. */
  public hostedStorageBytes = new Map<string, number>();
  /** Quand vrai, rpc('tenant_storage_by_uploader') répond comme une base sans la migration (PGRST202). */
  public storageBreakdownUnavailable = false;
  /** Latence (ms) avant chaque insertion : ouvre la fenêtre de course entre « lire » et « écrire » d'une base réelle. */
  public writeLatencyMs = 0;

  auth = {
    getUser: async (token: string) => {
      const user = this.tokenToUser.get(token);
      if (!user) return { data: { user: null }, error: { message: 'invalid token' } };
      return { data: { user }, error: null };
    },
    // Minimal stand-in for the Supabase Auth admin API, used by
    // server/routes/superAdmin.ts to provision/deprovision tenant owner
    // accounts. Real supabase-js also lets any caller with a service-role
    // key manage auth.users this way — this fake just tracks ids in memory.
    admin: {
      createUser: async (attrs: { email: string; password?: string; user_metadata?: Record<string, any>; email_confirm?: boolean }) => {
        const id = crypto.randomUUID();
        const user = { id, email: attrs.email };
        this.adminUsers.set(id, user);
        return { data: { user }, error: null };
      },
      deleteUser: async (id: string) => {
        this.adminUsers.delete(id);
        return { data: {}, error: null };
      },
      // Used by server/routes/agencySetup.ts to pull the auth user's
      // display name (falls back to the email's local part when absent, so
      // an empty user_metadata here is a valid, commonly-exercised case).
      getUserById: async (id: string) => {
        return { data: { user: this.adminUsers.get(id) ?? { id, user_metadata: {} } }, error: null };
      },
      generateLink: async (attrs: { type: string; email: string; password?: string; options?: Record<string, any> }) => {
        const id = crypto.randomUUID();
        const user = { id, email: attrs.email };
        this.adminUsers.set(id, user);
        return { data: { user, properties: { action_link: `https://fake.supabase.test/verify?type=${attrs.type}&email=${encodeURIComponent(attrs.email)}` } }, error: null };
      },
    },
  };

  // Minimal stand-in for supabaseAdmin.rpc(fnName, params) — the AI-credit
  // functions are the only ones this codebase calls. reserve_ai_credit and
  // refresh_monthly_ai_credits mirror the real migration's single-statement
  // check-and-write: both read and write the row synchronously here, same
  // as Postgres would under a row lock, so the atomicity these functions
  // exist for isn't something this in-memory fake can fail to reproduce.
  private documentSequenceSeed(tenantId: string, series: string, year: number): number {
    const suffix = (value: unknown) => {
      const m = new RegExp(`-${year}-(\\d{1,9})\\s*$`).exec(String(value ?? ''));
      return m ? parseInt(m[1], 10) : 0;
    };
    const rows = (table: string) => this.getTable(table).filter(r => r.tenant_id === tenantId);
    const fromColumn = (table: string, column: string) => {
      const list = rows(table);
      return Math.max(...list.map(r => suffix(r[column])), 0);
    };
    if (series === 'invoice') return fromColumn('invoices', 'invoice_number');
    if (series === 'proposal') return fromColumn('proposals', 'reference');
    if (series === 'note_honoraires') return fromColumn('notes_honoraires', 'numero');
    if (series.startsWith('acompte:')) {
      const projectId = series.slice('acompte:'.length);
      return rows('invoices').filter(r => r.project_id === projectId && r.invoice_type === 'acompte').length;
    }
    throw new Error(`Série de numérotation inconnue : ${series}`);
  }

  async rpc(fnName: string, params: Record<string, any>) {
    // Rétention de sync_log (supabase/migrate_zz_sync_log_retention.sql).
    if (fnName === 'purge_sync_log') {
      const limit = Date.now() - Number(params.p_days) * 86_400_000;
      const rows = this.tables.get('sync_log') ?? [];
      const kept = rows.filter(r => new Date(r.logged_at).getTime() >= limit);
      this.tables.set('sync_log', kept);
      return { data: rows.length - kept.length, error: null };
    }
    if (fnName === 'compact_sync_log_row') {
      const rows = this.tables.get('sync_log') ?? [];
      const same = (r: any) => r.tenant_id === params.p_tenant_id && r.table_name === params.p_table_name && r.row_id === params.p_row_id;
      const last = Math.max(-Infinity, ...rows.filter(same).map(r => Number(r.id)));
      const kept = rows.filter(r => !same(r) || Number(r.id) === last);
      this.tables.set('sync_log', kept);
      return { data: rows.length - kept.length, error: null };
    }
    if (fnName === 'commit_phase_transition') {
      const p = params;
      const project = this.getTable('projects').find(r => r.id === p.p_project_id && r.tenant_id === p.p_tenant_id);
      const history = this.getTable('project_phase_history');
      const current = history.find(r => r.project_id === p.p_project_id && r.tenant_id === p.p_tenant_id && !r.exited_at);
      if (!project || (current?.id ?? null) !== p.p_expected_id || JSON.stringify(project.phase_control_config ?? null) !== JSON.stringify(p.p_expected_config)) {
        return { data: null, error: { code: '40001', message: 'Project changed' } };
      }
      const now = new Date().toISOString();
      if (current) current.exited_at = now;
      const created = { id: p.p_id, tenant_id: p.p_tenant_id, project_id: p.p_project_id, phase: p.p_phase,
        entered_at: now, exited_at: null, control_audit: { ...p.p_audit, task_ids: p.p_tasks.map((t: any) => t.id) } };
      this.seed('project_phase_history', [created]);
      this.seed('tasks', p.p_tasks.map((task: any) => ({ ...task, tenant_id: p.p_tenant_id, phase_transition_id: p.p_id })));
      return { data: structuredClone(created), error: null };
    }
    const tenants = this.tables.get('tenants') || [];
    const tenant = tenants.find(t => t.id === params.p_tenant_id);
    if (fnName === 'increment_ai_credits' || fnName === 'deduct_ai_credits') {
      const sign = fnName === 'increment_ai_credits' ? 1 : -1;
      if (tenant) tenant.ai_credit_balance_eur_cents = (tenant.ai_credit_balance_eur_cents || 0) + sign * params.p_amount_cents;
      return { data: null, error: null };
    }
    if (fnName === 'reserve_ai_credit') {
      if (!tenant) return { data: false, error: null };
      const balance = tenant.ai_credit_balance_eur_cents || 0;
      if (balance < params.p_amount_cents) return { data: false, error: null };
      tenant.ai_credit_balance_eur_cents = balance - params.p_amount_cents;
      return { data: true, error: null };
    }
    if (fnName === 'settle_ai_credit') {
      if (tenant) tenant.ai_credit_balance_eur_cents = Math.max(0, (tenant.ai_credit_balance_eur_cents || 0) + params.p_delta_cents);
      return { data: null, error: null };
    }
    if (fnName === 'refresh_monthly_ai_credits') {
      if (!tenant) return { data: false, error: null };
      const lastRefresh = tenant.ai_credit_last_refresh;
      const firstOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
      if (lastRefresh && lastRefresh >= firstOfMonth) return { data: false, error: null };
      tenant.ai_credit_balance_eur_cents = (tenant.ai_credit_balance_eur_cents || 0) + params.p_amount_cents;
      tenant.ai_credit_last_refresh = new Date().toISOString();
      return { data: true, error: null };
    }
    if (fnName === 'next_document_number') {
      if (this.documentSequencesUnavailable) {
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.next_document_number in the schema cache' } };
      }
      // Même logique que migrate_atomic_document_numbering.sql : amorçage sur le plus
      // grand suffixe « -AAAA-NNN » de l'année demandée, puis
      // incrément. Synchrone, donc atomique ici comme le verrou de ligne l'est en SQL.
      const year = String(params.p_series).startsWith('acompte:') ? 0 : Number(params.p_year);
      const key = `${params.p_tenant_id}|${params.p_series}|${year}`;
      if (!this.docSequences.has(key)) this.docSequences.set(key, this.documentSequenceSeed(params.p_tenant_id, params.p_series, year));
      const next = (this.docSequences.get(key) as number) + 1;
      this.docSequences.set(key, next);
      return { data: next, error: null };
    }
    if (fnName === 'enregistrer_marche_subsequent') {
      // Miroir de supabase/migrate_marches_subsequents.sql : synchrone, donc atomique
      // comme le verrou de ligne sur l'accord-cadre l'est en SQL.
      const fail = (message: string) => ({ data: null, error: { code: 'P0001', message } });
      const marches = this.getTable('marches_entreprises');
      const parent = marches.find(r => r.id === params.p_parent_id && r.tenant_id === params.p_tenant_id);
      if (!parent) return fail('ACCORD_CADRE_INTROUVABLE');
      if (parent.type_marche !== 'accord_cadre') return fail('ACCORD_CADRE_INVALIDE');
      if (parent.statut_signature !== 'signe') return fail('ACCORD_CADRE_NON_SIGNE');
      const row = params.p_row ?? {};
      const montant = Number(row.montant_ht ?? 0);
      if (!(montant >= 0)) return fail('MONTANT_INVALIDE');
      const date = row.date_notification || new Date().toISOString().slice(0, 10);
      let current: Row | undefined;
      if (params.p_id) {
        current = marches.find(r => r.id === params.p_id && r.tenant_id === params.p_tenant_id && r.parent_marche_id === params.p_parent_id);
        if (!current) return fail('SUBSEQUENT_INTROUVABLE');
        if (current.statut_signature === 'signe') return fail('SUBSEQUENT_SIGNE');
      }
      // Groupe de titulaires : les conditions et le cumul sont ceux de la tête (accord_cadre_groupe_id).
      const tete = parent.accord_cadre_groupe_id
        ? marches.find(r => r.id === parent.accord_cadre_groupe_id && r.tenant_id === params.p_tenant_id)
        : parent;
      if (!tete || tete.type_marche !== 'accord_cadre') return fail('ACCORD_CADRE_INTROUVABLE');
      const groupe = marches.filter(r => r.tenant_id === params.p_tenant_id && (r.id === tete.id || r.accord_cadre_groupe_id === tete.id)).map(r => r.id);
      if (tete.date_fin_accord_cadre && date > tete.date_fin_accord_cadre) return fail('ACCORD_CADRE_ECHU');
      const enfants = marches.filter(r => r.tenant_id === params.p_tenant_id && r.type_marche === 'subsequent' && groupe.includes(r.parent_marche_id));
      const cumul = enfants
        .filter(r => (r.statut ?? 'en_cours') !== 'resilie' && (!params.p_id || r.id !== params.p_id))
        .reduce((s, r) => s + Number(r.montant_ht || 0), 0);
      if (tete.montant_maxi_ht != null && cumul + montant > Number(tete.montant_maxi_ht)) {
        return fail(`PLAFOND_DEPASSE:${Math.max(Number(tete.montant_maxi_ht) - cumul, 0)}`);
      }
      const contenu = {
        montant_ht: montant,
        tva_rate: row.tva_rate ?? parent.tva_rate,
        objet: row.objet || null,
        lignes_commande: row.lignes_commande ?? null,
        date_notification: row.date_notification || null,
        duree_mois: row.duree_mois ?? null,
        notes: row.notes || null,
      };
      if (current) {
        Object.assign(current, contenu, { updated_at: new Date().toISOString() });
        return { data: structuredClone(current), error: null };
      }
      const created: Row = {
        id: crypto.randomUUID(), tenant_id: params.p_tenant_id, project_id: parent.project_id,
        type_marche: 'subsequent', parent_marche_id: params.p_parent_id,
        numero_subsequent: Math.max(0, ...enfants.map(r => Number(r.numero_subsequent || 0))) + 1,
        entreprise_nom: parent.entreprise_nom, contact_id: parent.contact_id ?? null,
        act_entreprise_id: parent.act_entreprise_id ?? null, lot_numero: parent.lot_numero, lot_titre: parent.lot_titre,
        statut_signature: 'a_signer', statut: 'en_cours', offre_snapshot: null,
        created_at: new Date().toISOString(), ...contenu,
      };
      this.seed('marches_entreprises', [created]);
      return { data: structuredClone(created), error: null };
    }
    // Stockage d'un cabinet (supabase/migrate_tenant_storage_bytes.sql et
    // migrate_tenant_storage_by_uploader.sql). Absentes par défaut pour `bytes` :
    // l'appelant retombe alors sur document_versions, comme une instance non migrée.
    if (fnName === 'tenant_storage_bytes') {
      const hosted = this.hostedStorageBytes.get(params.p_tenant_id);
      if (hosted === undefined) return { data: null, error: { code: 'PGRST202', message: 'function not found' } };
      return { data: hosted, error: null };
    }
    if (fnName === 'tenant_storage_by_uploader') {
      if (this.storageBreakdownUnavailable) return { data: null, error: { code: 'PGRST202', message: 'function not found' } };
      const groups = new Map<string, { uploaded_by: string; bytes: number; files: number }>();
      for (const r of this.getTable('document_versions')) {
        if (r.tenant_id !== params.p_tenant_id || r.storage_backend !== 'supabase') continue;
        const name = String(r.uploaded_by ?? '').trim();
        const group = groups.get(name) ?? { uploaded_by: name, bytes: 0, files: 0 };
        group.bytes += Number(r.size_bytes) || 0;
        group.files += 1;
        groups.set(name, group);
      }
      return { data: [...groups.values()].sort((a, b) => b.bytes - a.bytes), error: null };
    }
    return { data: null, error: { message: `Unknown RPC function in FakeSupabaseAdmin: ${fnName}` } };
  }

  // createApp() eagerly calls ensureStorageBuckets() at startup (unrelated to
  // the tenant-isolation routes under test) — a no-op stub is enough for it
  // to complete without touching real Supabase Storage.
  private buckets = new Set<string>();
  // In-memory object store backing `.storage.from(bucket)`, used by
  // server.ts's uploadToStorage/deleteFromStorage (documents.ts, plans.ts,
  // visas.ts, meetings.ts, ...) and server/routes/storageAccess.ts's signed-URL
  // exchange. Objects aren't retained for assertions — routes only ever pass
  // the returned public URL back around — so a Set of "uploaded" paths per
  // bucket is enough to make delete/remove/list/download meaningful.
  private storageObjects = new Map<string, Set<string>>();
  // Octets réellement déposés (clé `bucket\0chemin`), pour les tests qui relisent
  // ce qu'ils ont écrit — sauvegarde et restauration d'un cabinet. Un objet sans
  // entrée ici (déposé avant ce suivi, ou seedé) garde l'ancien contenu factice.
  private storageBytes = new Map<string, Buffer>();
  private bytesKey(bucket: string, path: string) { return `${bucket}\0${path}`; }
  /** Test setup : dépose un objet avec un contenu précis. */
  putObject(bucket: string, path: string, content: string | Buffer) {
    if (!this.storageObjects.has(bucket)) this.storageObjects.set(bucket, new Set());
    this.storageObjects.get(bucket)!.add(path);
    this.storageBytes.set(this.bytesKey(bucket, path), Buffer.from(content));
  }
  /** Test assertions : l'objet existe-t-il ? */
  hasObject(bucket: string, path: string): boolean {
    return !!this.storageObjects.get(bucket)?.has(path);
  }
  readObject(bucket: string, path: string): Buffer | undefined {
    return this.storageBytes.get(this.bytesKey(bucket, path));
  }
  storage = {
    getBucket: async (name: string) => ({ data: this.buckets.has(name) ? { name } : null, error: null }),
    createBucket: async (name: string, _opts?: any) => { this.buckets.add(name); return { data: { name }, error: null }; },
    updateBucket: async (name: string, _opts?: any) => ({ data: { name }, error: null }),
    from: (bucket: string) => ({
      upload: async (path: string, buffer: Buffer, _opts?: any) => {
        // Comme le vrai Supabase Storage : une clé hors ASCII est refusée
        // (« Invalid key »), voir server/storageKey.ts.
        if (/[^\x20-\x7e]/.test(path)) return { data: null, error: { message: `Invalid key: ${path}` } };
        if (!this.storageObjects.has(bucket)) this.storageObjects.set(bucket, new Set());
        this.storageObjects.get(bucket)!.add(path);
        if (Buffer.isBuffer(buffer)) this.storageBytes.set(this.bytesKey(bucket, path), buffer);
        return { data: { path }, error: null };
      },
      // Copie côté « serveur », éventuellement vers un autre bucket, comme
      // l'API réelle (options.destinationBucket).
      copy: async (from: string, to: string, opts?: { destinationBucket?: string }) => {
        if (!this.storageObjects.get(bucket)?.has(from)) return { data: null, error: { message: 'Object not found' } };
        const dest = opts?.destinationBucket ?? bucket;
        if (!this.storageObjects.has(dest)) this.storageObjects.set(dest, new Set());
        this.storageObjects.get(dest)!.add(to);
        const bytes = this.storageBytes.get(this.bytesKey(bucket, from));
        if (bytes) this.storageBytes.set(this.bytesKey(dest, to), bytes);
        return { data: { path: to }, error: null };
      },
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://fake.supabase.test/storage/v1/object/public/${bucket}/${path}` } }),
      // Mirrors the real API closely enough for server/routes/storageAccess.ts's
      // tests: only "succeeds" for a path this fake actually has on record as
      // uploaded (matching real Storage returning an error for an unknown object).
      createSignedUrl: async (path: string, _expiresIn: number) => {
        const set = this.storageObjects.get(bucket);
        if (!set || !set.has(path)) return { data: null, error: { message: 'Object not found' } };
        return { data: { signedUrl: `https://fake.supabase.test/storage/v1/object/sign/${bucket}/${path}?token=fake-token` }, error: null };
      },
      // Minimal stand-in for Storage's list()/download(), used by
      // server/tenantExport.ts's addStorageFolder to walk a tenant's files.
      // Only ever needs to reflect what upload() above actually recorded —
      // one level of "directory" per path segment, files at the leaf.
      list: async (prefix: string, _opts?: any) => {
        const set = this.storageObjects.get(bucket) || new Set<string>();
        const seen = new Map<string, boolean>(); // name -> isFolder
        for (const path of set) {
          if (!path.startsWith(`${prefix}/`)) continue;
          const rest = path.slice(prefix.length + 1);
          const [first, ...more] = rest.split('/');
          if (!first) continue;
          seen.set(first, seen.get(first) || more.length > 0);
        }
        const entries = [...seen.entries()].map(([name, isFolder]) => ({
          name,
          id: isFolder ? null : 'fake-object-id',
          metadata: isFolder ? null : { size: this.storageBytes.get(this.bytesKey(bucket, `${prefix}/${name}`))?.length ?? 0 },
        }));
        return { data: entries, error: null };
      },
      download: async (path: string) => {
        const set = this.storageObjects.get(bucket);
        if (!set?.has(path)) return { data: null, error: { message: 'Object not found' } };
        const bytes = this.storageBytes.get(this.bytesKey(bucket, path));
        const content = bytes ? new Uint8Array(bytes) : new TextEncoder().encode('fake-file-content');
        return { data: { arrayBuffer: async () => content.buffer.slice(content.byteOffset, content.byteOffset + content.byteLength) }, error: null };
      },
      remove: async (paths: string[]) => {
        const set = this.storageObjects.get(bucket);
        if (set) paths.forEach(p => { set.delete(p); this.storageBytes.delete(this.bytesKey(bucket, p)); });
        return { data: null, error: null };
      },
    }),
  };

  /** Test setup: makes `Authorization: Bearer <token>` resolve to this user in the auth middleware. */
  registerUser(token: string, user: FakeUser) {
    this.tokenToUser.set(token, user);
  }

  /** Test setup: seeds rows directly, bypassing the query builder. */
  seed(table: string, rows: Row[]) {
    // dpgfs.revision vaut 0 par défaut en base (supabase/migrate_dpgfs_revision.sql).
    const withDefaults = (r: Row): Row => (table === 'dpgfs' ? { revision: 0, ...r } : { ...r });
    this.tables.set(table, [...(this.tables.get(table) || []), ...rows.map(withDefaults)]);
  }

  /** Test assertions: reads the current state of a table directly. */
  getTable(table: string): Row[] {
    return this.tables.get(table) || [];
  }

  private brokenTables = new Set<string>();

  /**
   * Test setup: makes every query against `table` resolve to a PostgREST-style
   * error instead of touching the in-memory rows — this fake has no schema, so
   * it otherwise cannot reproduce a real "column doesn't exist" 400 (that
   * silently passed as an empty result and let a broken sync report success;
   * see server/zohoSync.ts's localInvoicesByZohoId and the Zoho sync routes'
   * push queries for the fix this exercises).
   */
  breakTable(table: string) {
    this.brokenTables.add(table);
  }

  /** Test cleanup: undoes breakTable(). */
  unbreakTable(table: string) {
    this.brokenTables.delete(table);
  }

  private missingColumns = new Map<string, Set<string>>();

  /**
   * Test setup: simule une instance dont la base n'a pas encore la colonne `column` de `table`
   * (migration non jouée). Une écriture (insert, update, upsert) dont le corps la nomme répond comme
   * PostgREST (`PGRST204`) ; le reste de la table continue de fonctionner, contrairement à breakTable().
   */
  dropColumn(table: string, column: string) {
    if (!this.missingColumns.has(table)) this.missingColumns.set(table, new Set());
    this.missingColumns.get(table)!.add(column);
  }

  /** Test cleanup: undoes dropColumn(). */
  restoreColumn(table: string, column: string) {
    this.missingColumns.get(table)?.delete(column);
  }

  from(table: string) {
    return new FakeQueryBuilder(this.tables, table, this.brokenTables, () => this.writeLatencyMs, this.missingColumns.get(table));
  }
}

type Op = 'select' | 'insert' | 'update' | 'delete' | 'upsert';

class FakeQueryBuilder implements PromiseLike<{ data: any; error: any; count?: number }> {
  private op: Op = 'select';
  private payload: Row | Row[] | undefined;
  private upsertOpts: { onConflict?: string; ignoreDuplicates?: boolean } | undefined;
  private filters: ((row: Row) => boolean)[] = [];
  private wantSingle = false;
  private wantMaybeSingle = false;

  constructor(
    private tables: Map<string, Row[]>,
    private table: string,
    private brokenTables?: Set<string>,
    private writeLatency?: () => number,
    private missingColumns?: Set<string>,
  ) {}

  select(_columns?: string, _opts?: { count?: string; head?: boolean }) {
    return this;
  }

  insert(payload: Row | Row[]) {
    this.op = 'insert';
    this.payload = payload;
    return this;
  }

  update(payload: Row) {
    this.op = 'update';
    this.payload = payload;
    return this;
  }

  // Minimal PostgREST-style `.upsert(rows, { onConflict, ignoreDuplicates })`
  // — matches existing rows by the onConflict column(s); on a match, either
  // merges the new fields in or, with ignoreDuplicates, leaves the row
  // untouched (the only mode this codebase's routes actually use).
  upsert(payload: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = 'upsert';
    this.payload = payload;
    this.upsertOpts = opts;
    return this;
  }

  delete() {
    this.op = 'delete';
    return this;
  }

  eq(col: string, val: any) {
    this.filters.push(row => row[col] === val);
    return this;
  }

  neq(col: string, val: any) {
    this.filters.push(row => row[col] !== val);
    return this;
  }

  in(col: string, vals: any[]) {
    this.filters.push(row => vals.includes(row[col]));
    return this;
  }

  gt(col: string, val: any) {
    this.filters.push(row => row[col] > val);
    return this;
  }

  gte(col: string, val: any) {
    this.filters.push(row => row[col] >= val);
    return this;
  }

  lt(col: string, val: any) {
    this.filters.push(row => row[col] < val);
    return this;
  }

  lte(col: string, val: any) {
    this.filters.push(row => row[col] <= val);
    return this;
  }

  is(col: string, val: any) {
    this.filters.push(row => (row[col] ?? null) === val);
    return this;
  }

  ilike(col: string, pattern: string) {
    const needle = pattern.replace(/^%|%$/g, '').toLowerCase();
    this.filters.push(row => String(row[col] ?? '').toLowerCase().includes(needle));
    return this;
  }

  // SQL LIKE semantics (case-sensitive) — `%` → any run of characters,
  // `_` → any single character. Used for prefix patterns like
  // `${prefix}-${year}-%` (project_code auto-numbering).
  like(col: string, pattern: string) {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
    const re = new RegExp(`^${escaped}$`);
    this.filters.push(row => re.test(String(row[col] ?? '')));
    return this;
  }

  // Minimal `.not(col, 'is', null)` — the only form this codebase's routes
  // use (superpdp.ts/chorusPro.ts filtering to rows already linked to an
  // external facture).
  not(col: string, op: string, val: any) {
    if (op === 'is') {
      this.filters.push(row => (row[col] ?? null) !== val);
    }
    return this;
  }

  // Minimal PostgREST-style `.or("col.ilike.%x%,col2.ilike.%x%")` — only
  // `ilike` with leading/trailing `%` wildcards is supported, which is the
  // only form this codebase's search routes actually use.
  or(condition: string) {
    // Virgules hors parenthèses : `project_id.in.(a,b)` reste une seule condition.
    const clauses = condition.split(/,(?![^(]*\))/).map(c => c.trim());
    this.filters.push(row => clauses.some(clause => {
      const [col, op, ...rest] = clause.split('.');
      const value = rest.join('.');
      if (op === 'ilike') {
        const pattern = value.replace(/^%|%$/g, '').toLowerCase();
        return String(row[col] ?? '').toLowerCase().includes(pattern);
      }
      // `col.is.null` — PostgREST's syntax for "column is NULL"
      if (op === 'is') return (row[col] ?? null) === (value === 'null' ? null : value);
      // `col.eq.` (empty value) — the `zoho_invoice_id.is.null,zoho_invoice_id.eq.`
      // pattern this codebase's Zoho sync routes use to also match empty strings.
      if (op === 'eq') return row[col] === value;
      if (op === 'neq') return row[col] !== value;
      if (op === 'in') return value.replace(/^\(|\)$/g, '').split(',').includes(String(row[col]));
      return false;
    }));
    return this;
  }

  // Real for the (few) call sites that now depend on it for correctness —
  // cursor pagination (GET /api/projects, GET /api/invoices) orders by a
  // column and slices with `.limit()` right after, so a no-op here would
  // silently pass tests that assert the wrong page came back. The other
  // ~50 `.order(...)` call sites in this codebase don't inspect order, so
  // this doesn't change their behavior — they just get the same rows in a
  // now-deterministic order instead of insertion order.
  private orderBy?: { col: string; ascending: boolean };
  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, ascending: opts?.ascending ?? true };
    return this;
  }

  private limitN?: number;
  limit(n: number) {
    this.limitN = n;
    return this;
  }

  // Réel, comme limit()/order() : la pagination par tranches (lecture de plus
  // de 1 000 lignes, plafond PostgREST par défaut) doit pouvoir se tester.
  private rangeFrom?: number;
  private rangeTo?: number;
  range(from: number, to: number) {
    this.rangeFrom = from;
    this.rangeTo = to;
    return this;
  }

  single() {
    this.wantSingle = true;
    return this.execute();
  }

  maybeSingle() {
    this.wantMaybeSingle = true;
    return this.execute();
  }

  // Makes `await builder` work for calls with no terminal `.single()`/`.maybeSingle()`
  // (i.e. list queries), matching postgrest-js's own thenable builder.
  then<TResult1 = any, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any; count?: number }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  private getRows(): Row[] {
    if (!this.tables.has(this.table)) this.tables.set(this.table, []);
    return this.tables.get(this.table)!;
  }

  private async execute(): Promise<{ data: any; error: any; count?: number }> {
    if (this.brokenTables?.has(this.table)) {
      // Mirrors the shape PostgREST returns for e.g. an unrecognised column —
      // `data: null` plus an `error`, never a thrown exception. A caller that
      // destructures only `{ data }` (as the pre-fix Zoho sync routes did)
      // will see `data` come back `undefined`/`null` and treat that as "no
      // rows", not as a failure.
      return { data: null, error: { message: `simulated failure: table "${this.table}" is broken`, code: '42703' } };
    }

    if (this.missingColumns?.size && this.payload && (this.op === 'insert' || this.op === 'update' || this.op === 'upsert')) {
      const bodies = Array.isArray(this.payload) ? this.payload : [this.payload];
      const missing = [...this.missingColumns].find(col => bodies.some(body => Object.prototype.hasOwnProperty.call(body, col)));
      if (missing) {
        return { data: null, error: { code: 'PGRST204', message: `Could not find the '${missing}' column of '${this.table}' in the schema cache` } };
      }
    }

    const rows = this.getRows();

    if (this.op === 'insert') {
      const latency = this.writeLatency?.() ?? 0;
      if (latency > 0) await new Promise(resolve => setTimeout(resolve, latency));
      const inserted = (Array.isArray(this.payload) ? this.payload : [this.payload!]).map(r => ({
        id: r.id ?? crypto.randomUUID(),
        // dpgfs.revision vaut 0 par défaut en base (supabase/migrate_dpgfs_revision.sql).
        ...(this.table === 'dpgfs' ? { revision: 0 } : {}),
        ...r,
      }));
      rows.push(...inserted);
      const data = this.wantSingle || this.wantMaybeSingle ? inserted[0] ?? null : inserted;
      return { data: clone(data), error: null };
    }

    if (this.op === 'upsert') {
      const conflictCols = (this.upsertOpts?.onConflict || 'id').split(',').map(c => c.trim());
      const incoming = Array.isArray(this.payload) ? this.payload : [this.payload!];
      const result: Row[] = [];
      for (const row of incoming) {
        const match = rows.find(r => conflictCols.every(c => r[c] === row[c]));
        if (match) {
          if (!this.upsertOpts?.ignoreDuplicates) Object.assign(match, row);
          result.push(match);
        } else {
          const inserted = { id: row.id ?? crypto.randomUUID(), ...row };
          rows.push(inserted);
          result.push(inserted);
        }
      }
      const data = this.wantSingle || this.wantMaybeSingle ? result[0] ?? null : result;
      return { data: clone(data), error: null };
    }

    const matched = rows.filter(row => this.filters.every(f => f(row)));

    if (this.op === 'update') {
      matched.forEach(row => {
        // Reproduit le déclencheur SQL dpgfs_bump_revision (supabase/migrate_dpgfs_revision.sql) :
        // `revision` n'avance que si le document `data` change réellement, quel que soit l'écrivain.
        const revision = this.table === 'dpgfs'
          ? Number(row.revision ?? 0) + (this.payload && 'data' in this.payload && this.payload.data !== row.data ? 1 : 0)
          : undefined;
        Object.assign(row, this.payload);
        if (revision !== undefined) row.revision = revision;
      });
      return { data: clone(this.wantSingle || this.wantMaybeSingle ? matched[0] ?? null : matched), error: null };
    }

    if (this.op === 'delete') {
      const remaining = rows.filter(row => !this.filters.every(f => f(row)));
      this.tables.set(this.table, remaining);
      return { data: null, error: null };
    }

    // select — always return a copy, never the live row reference: a real
    // Supabase/PostgREST response is a freshly deserialized JSON object, so
    // a caller holding onto `data` (e.g. an "old value" read before a later
    // .update() on the same row, a pattern several routes use) must not see
    // that later mutation reflected back into what it already read.
    if (this.wantSingle) {
      if (matched.length !== 1) return { data: null, error: { message: 'no rows (or too many) returned', code: 'PGRST116' } };
      return { data: clone(matched[0]), error: null };
    }
    if (this.wantMaybeSingle) {
      return { data: clone(matched[0] ?? null), error: null };
    }
    if (this.orderBy) {
      const { col, ascending } = this.orderBy;
      matched.sort((a, b) => {
        if (a[col] === b[col]) return 0;
        if (a[col] == null) return ascending ? -1 : 1;
        if (b[col] == null) return ascending ? 1 : -1;
        return (a[col] < b[col] ? -1 : 1) * (ascending ? 1 : -1);
      });
    }
    const limited = this.limitN != null ? matched.slice(0, this.limitN) : matched;
    const ranged = this.rangeFrom != null ? limited.slice(this.rangeFrom, (this.rangeTo ?? limited.length - 1) + 1) : limited;
    // Comme PostgREST sur Supabase (`max-rows`, 1 000 par défaut) : une
    // réponse ne dépasse jamais 1 000 lignes, sans erreur. Sans ce plafond,
    // un select qui tronque en production passerait ici sans être vu.
    const page = ranged.slice(0, FAKE_MAX_ROWS);
    return { data: clone(page), error: null, count: matched.length };
  }
}
