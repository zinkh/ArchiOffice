// Google Calendar sync for the Calendrier page — distinct from the existing
// Google Contacts integration (server/routes/contactSync.ts): that flow is
// popup+PKCE with access_type=online and never requests/stores a refresh
// token (fine for a one-shot pull). Persistent, on-demand sync needs
// access_type=offline + a stored refresh token, so this follows the Zoho
// full-redirect pattern instead (server/routes/zohoInvoice.ts) — GET /auth
// returns { url } for an authenticated fetch to call (a bare navigation
// can't carry our JWT), the browser navigates there itself, and Google's
// redirect back to /callback (no JWT either) recovers who's connecting from
// the one-time state nonce (server/oauthState.ts).
//
// Unlike Zoho (one shared credential per tenant, in the `settings` table),
// each team member connects their own personal Google Calendar — so the
// connection lives in a new per-user table (calendar_connections), not
// `settings`. A second table (calendar_event_links) maps ArchiOffice
// milestones/tasks to the Google events pushed for them, so re-syncing
// updates the same event instead of creating duplicates.
//
// Sync is intentionally asymmetric:
//  - Pull (GET /events) is read-only and never persisted locally — it's
//    fetched live and merged into the Calendar page's view, with no
//    drag/edit/delete affordance attached (see Calendar.tsx). Zero risk to
//    ArchiOffice data.
//  - Push (POST /sync) treats pushed events as ArchiOffice-owned: editing a
//    pushed event directly in Google Calendar is overwritten on the next
//    sync, not merged. True two-way conflict resolution is out of scope —
//    this must stay visible in the UI copy, not just this comment.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { resolveCalendarConnection, resolveWriteCalendar, listReadCalendars, refreshCalendarList } from '../calendarAccounts';
import { calendarAccessTokenCache } from '../mailTokenCache';
import { getGoogleCalendarAccessToken } from '../mailOAuthTokens';
import { createOAuthState, consumeOAuthState } from '../oauthState';
import { buildGoogleEventBody, parseCalendarEventId } from '../googleCalendarEvent';
import { encryptSecret } from '../secretsCrypto';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

// calendar.readonly en plus de calendar.events : sans lui, calendarList.list
// (server/calendarAccounts.ts:refreshCalendarList) échoue en 403 et l'app ne
// peut lister les calendriers d'un compte, seulement écrire dans 'primary'.
// Un compte connecté avant cet ajout garde l'ancien scope, plus étroit — un
// appel à calendarList 403 alors avec la même forme reconnue par
// isInsufficientScopeError() que Gmail/Outlook, pour proposer de reconnecter
// plutôt qu'échouer sans explication.
const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly';

// milestones.due_date / tasks.start_date|end_date are plain TEXT columns —
// most rows hold a clean yyyy-MM-dd, but some are written elsewhere in the
// app as a full ISO timestamp (e.g. new Date().toISOString()). Normalize to
// the date portion first: appending 'T00:00:00Z' to an already-full
// timestamp produces a malformed string, and `new Date(...).toISOString()`
// throws RangeError("Invalid time value") on the result — which previously
// aborted the whole sync instead of just skipping that one record.
function toDateOnly(dateStr: string): string {
  return dateStr.slice(0, 10);
}

function addOneDay(dateStr: string): string {
  const d = new Date(toDateOnly(dateStr) + 'T00:00:00Z');
  if (isNaN(d.getTime())) throw new Error(`Date invalide : "${dateStr}"`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

export function registerGoogleCalendarSyncRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity }: RouteDeps) {
  // Plusieurs comptes Google Calendar par utilisateur sont possibles depuis
  // le support multi-comptes (server/calendarAccounts.ts) : connectionId
  // (query) désigne un compte précis, sinon le plus ancien de l'utilisateur —
  // conservé pour /status et /disconnect qui parlent encore de « le » compte
  // par commodité (le multi-comptes complet vit derrière
  // GET /api/calendar/accounts, server/routes/calendarAccounts.ts).
  async function getConnection(tenantId: string, userId: string, connectionId?: string | null) {
    return resolveCalendarConnection(supabaseAdmin, tenantId, userId, connectionId);
  }

  const getAccessToken = getGoogleCalendarAccessToken;

  function getRedirectUri(req: any): string {
    if (process.env.GOOGLE_CALENDAR_REDIRECT_URI) return process.env.GOOGLE_CALENDAR_REDIRECT_URI;
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.get('host');
    return `${proto}://${host}/api/google-calendar/callback`;
  }

  // GET /api/google-calendar/status
  app.get('/api/google-calendar/status', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const connection = await getConnection(tenantId, req.user.id);
      res.json({
        connected: !!connection,
        email: connection?.external_account_email || null,
        last_synced_at: connection?.last_synced_at || null,
      });
    } catch (error: any) {
      console.error('[GET /api/google-calendar/status]', error);
      res.status(500).json({ error: 'Failed to get Google Calendar status' });
    }
  });

  // GET /api/google-calendar/auth — returns the consent URL for an
  // authenticated fetch to call; the frontend navigates there itself.
  app.get('/api/google-calendar/auth', async (req: any, res: any) => {
    try {
      const clientId = process.env.VITE_GOOGLE_CLIENT_ID;
      if (!clientId) return res.status(503).json({ error: 'VITE_GOOGLE_CLIENT_ID non configuré' });
      const tenantId = await getTenantId(req.user.id);
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', clientId);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('redirect_uri', getRedirectUri(req));
      authUrl.searchParams.set('scope', `${GOOGLE_CALENDAR_SCOPE} email`);
      authUrl.searchParams.set('access_type', 'offline');
      authUrl.searchParams.set('prompt', 'consent');
      authUrl.searchParams.set('state', await createOAuthState(tenantId, req.user.id));
      res.json({ url: authUrl.toString() });
    } catch (error: any) {
      console.error('[GET /api/google-calendar/auth]', error);
      res.status(500).json({ error: 'Erreur lors de la connexion à Google Calendar' });
    }
  });

  // GET /api/google-calendar/callback — no JWT on this request (Google's
  // redirect back is a bare browser navigation); tenant+user come from the
  // one-time state nonce. Registered in server.ts's AUTH_EXEMPT list.
  app.get('/api/google-calendar/callback', async (req: any, res: any) => {
    const { code, error: oauthError, state } = req.query as any;
    const consumed = await consumeOAuthState(state);
    const tenantId = consumed?.tenantId;
    const userId = consumed?.userId;
    if (oauthError || !code || !tenantId || !userId) {
      return res.redirect('/calendar?google_calendar_error=1');
    }
    try {
      const clientId = process.env.VITE_GOOGLE_CLIENT_ID;
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
      const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: clientId as string,
          ...(clientSecret ? { client_secret: clientSecret } : {}),
          redirect_uri: getRedirectUri(req),
          grant_type: 'authorization_code',
        }).toString(),
      });
      const tokenData: any = await tokenResp.json();
      if (!tokenResp.ok || !tokenData.refresh_token) {
        // Google omits refresh_token on a repeat consent for an already-
        // authorized app unless prompt=consent forced a fresh grant (which
        // /auth above always sets) — so a missing token here means the
        // exchange itself failed, not a normal repeat-auth case.
        throw new Error(tokenData.error_description || tokenData.error || 'Pas de refresh_token dans la réponse Google');
      }

      let email: string | null = null;
      try {
        const userinfoResp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (userinfoResp.ok) email = (await userinfoResp.json()).email || null;
      } catch { /* non-fatal — connection still works without the display email */ }

      // Une même adresse Google se reconnecte (mise à jour du token, par ex.
      // pour élargir le scope) ; une adresse différente devient un compte de
      // plus (server/calendarAccounts.ts).
      const { data: existing } = await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_connections')
        .select('*').eq('user_id', userId).eq('provider', 'google').eq('external_account_email', email).maybeSingle();
      if (existing) calendarAccessTokenCache.delete(existing.id);
      let connectionId: string;
      if (existing) {
        connectionId = existing.id;
        const { error: updateError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_connections').update({
          refresh_token: encryptSecret(tokenData.refresh_token),
          access_token: tokenData.access_token,
          expires_at: new Date(Date.now() + (tokenData.expires_in || 3600) * 1000).toISOString(),
          external_account_email: email,
          scopes: GOOGLE_CALENDAR_SCOPE,
        }).eq('id', existing.id);
        if (updateError) throw new Error(updateError.message);
      } else {
        connectionId = crypto.randomUUID();
        const { error: insertError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_connections').insert({
          id: connectionId,
          user_id: userId,
          provider: 'google',
          refresh_token: encryptSecret(tokenData.refresh_token),
          access_token: tokenData.access_token,
          expires_at: new Date(Date.now() + (tokenData.expires_in || 3600) * 1000).toISOString(),
          external_account_email: email,
          external_calendar_id: 'primary',
          scopes: GOOGLE_CALENDAR_SCOPE,
        });
        if (insertError) throw new Error(insertError.message);
      }
      // Découverte automatique des calendriers de ce compte — best-effort :
      // un échec ici (réseau, scope) ne doit pas faire échouer la connexion
      // elle-même, l'utilisateur peut toujours rejouer le refresh depuis
      // /calendar (POST /api/calendar/accounts/:id/refresh).
      try {
        const savedConnection = await getConnection(tenantId, userId, connectionId);
        if (savedConnection) await refreshCalendarList(supabaseAdmin, tenantId, userId, savedConnection);
      } catch (err: any) {
        console.error('[Google Calendar callback] refreshCalendarList failed:', err.message);
      }
      res.redirect('/calendar?google_calendar_connected=1');
    } catch (error: any) {
      console.error('[Google Calendar callback error]', error.message);
      res.redirect('/calendar?google_calendar_error=1');
    }
  });

  // DELETE /api/google-calendar/disconnect?connectionId= — sans
  // connectionId, déconnecte le plus ancien compte Google de l'utilisateur
  // (compatibilité avec l'UI mono-compte historique) ; la déconnexion d'un
  // compte précis passe par DELETE /api/calendar/accounts/:connectionId
  // (server/routes/calendarAccounts.ts).
  app.delete('/api/google-calendar/disconnect', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const connection = await getConnection(tenantId, req.user.id, req.query.connectionId);
      if (connection) {
        calendarAccessTokenCache.delete(connection.id);
        await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_connections').delete().eq('id', connection.id);
      }
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, 'Déconnexion de Google Calendar', '', tenantId, 'integration', 'Intégrations');
      res.json({ success: true });
    } catch (error: any) {
      console.error('[DELETE /api/google-calendar/disconnect]', error);
      res.status(500).json({ error: 'Failed to disconnect Google Calendar' });
    }
  });

  // GET /api/google-calendar/events?start=yyyy-MM-dd&end=yyyy-MM-dd — read
  // -only, fetched live from Google on every call, never persisted here.
  // Agrège tous les calendriers affichés (sync_enabled) de tous les comptes
  // connectés de l'utilisateur, groupés par compte pour ne rafraîchir qu'un
  // seul jeton par compte plutôt qu'un par calendrier.
  app.get('/api/google-calendar/events', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { start, end } = req.query as { start?: string; end?: string };
      if (!start || !end) return res.status(400).json({ error: 'start et end requis' });

      const calendars = await listReadCalendars(supabaseAdmin, tenantId, req.user.id);
      if (calendars.length === 0) return res.json([]);

      const byConnection = new Map<string, typeof calendars>();
      for (const cal of calendars) {
        if (!byConnection.has(cal.connection_id)) byConnection.set(cal.connection_id, []);
        byConnection.get(cal.connection_id)!.push(cal);
      }

      const events: any[] = [];
      for (const [connectionId, cals] of byConnection) {
        const connection = await getConnection(tenantId, req.user.id, connectionId);
        if (!connection) continue;
        let accessToken: string;
        try {
          accessToken = await getAccessToken(connection);
        } catch (err: any) {
          console.error(`[GET /api/google-calendar/events] token refresh failed for ${connectionId}:`, err.message);
          continue; // un compte en échec ne doit pas priver l'utilisateur des autres
        }
        for (const cal of cals) {
          const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.external_calendar_id)}/events`);
          url.searchParams.set('timeMin', new Date(`${start}T00:00:00Z`).toISOString());
          url.searchParams.set('timeMax', new Date(`${end}T23:59:59Z`).toISOString());
          url.searchParams.set('singleEvents', 'true');
          url.searchParams.set('orderBy', 'startTime');
          url.searchParams.set('maxResults', '250');
          const resp = await fetch(url.toString(), { headers: { Authorization: `Bearer ${accessToken}` } });
          const data: any = await resp.json();
          if (!resp.ok) {
            console.error(`[GET /api/google-calendar/events] ${cal.display_name}:`, data.error?.message);
            continue;
          }
          for (const ev of (data.items as any[]) || []) {
            if (ev.status === 'cancelled') continue;
            const date = ev.start?.date || (ev.start?.dateTime ? ev.start.dateTime.slice(0, 10) : null);
            if (!date) continue;
            events.push({
              id: `google-${cal.id}-${ev.id}`,
              title: ev.summary || '(Sans titre)',
              date,
              start: ev.start?.dateTime || null,
              end: ev.end?.dateTime || null,
              location: ev.location || null,
              calendarId: cal.id,
              color: cal.color || null,
            });
          }
        }
      }
      res.json(events);
    } catch (error: any) {
      console.error('[GET /api/google-calendar/events]', error.message);
      res.status(500).json({ error: error.message || 'Échec de la récupération du calendrier Google' });
    }
  });

  // Création, modification et suppression d'un événement par un client (agent, écran).
  // Création : toujours dans le calendrier désigné comme défaut. Modification et suppression :
  // un événement de n'importe lequel des calendriers de l'utilisateur, désigné par l'id rendu
  // par GET /events. Rien ne passe par les liens de synchro (calendar_event_links) : ce sont
  // des événements propres, que « Synchroniser » ne reprend ni ne supprime.
  app.post('/api/google-calendar/events', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { body, error } = buildGoogleEventBody(req.body || {});
      if (!body) return res.status(400).json({ error });
      const calendar = await resolveWriteCalendar(supabaseAdmin, tenantId, req.user.id);
      if (!calendar) return res.status(400).json({ error: 'Aucun calendrier par défaut — connectez Google Calendar et choisissez un calendrier cible.' });
      const connection = await getConnection(tenantId, req.user.id, calendar.connection_id);
      if (!connection) return res.status(400).json({ error: 'Google Calendar non connecté.' });
      const accessToken = await getAccessToken(connection);
      const resp = await fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar.external_calendar_id)}/events`, {
        method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const created: any = await resp.json().catch(() => ({}));
      if (!resp.ok) return res.status(502).json({ error: created?.error?.message || 'Google Calendar a refusé la création.' });
      res.status(201).json({ id: `google-${calendar.id}-${created.id}`, calendarId: calendar.id, title: created.summary, link: created.htmlLink || null });
    } catch (e: any) {
      console.error('[POST /api/google-calendar/events]', e.message);
      res.status(500).json({ error: e.message || "Création de l'événement impossible" });
    }
  });

  const withOwnEvent = async (req: any, res: any, run: (ctx: { url: string; headers: Record<string, string> }) => Promise<void>) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const parsed = parseCalendarEventId(String(req.params.id));
      if (!parsed) return res.status(400).json({ error: "Identifiant d'événement invalide : utilise celui rendu par la lecture de l'agenda." });
      const { data: calendar } = await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_calendars').select('*').eq('id', parsed.calendarId).eq('user_id', req.user.id).maybeSingle();
      if (!calendar) return res.status(404).json({ error: 'Calendrier introuvable.' });
      const connection = await getConnection(tenantId, req.user.id, (calendar as any).connection_id);
      if (!connection) return res.status(400).json({ error: 'Google Calendar non connecté.' });
      const accessToken = await getAccessToken(connection);
      await run({
        url: `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent((calendar as any).external_calendar_id)}/events/${encodeURIComponent(parsed.eventId)}`,
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      });
    } catch (e: any) {
      console.error('[google-calendar event]', e.message);
      res.status(500).json({ error: e.message || "Opération sur l'événement impossible" });
    }
  };

  app.patch('/api/google-calendar/events/:id', (req: any, res: any) => withOwnEvent(req, res, async ({ url, headers }) => {
    const { body, error } = buildGoogleEventBody(req.body || {}, true);
    if (!body) { res.status(400).json({ error }); return; }
    const resp = await fetch(url, { method: 'PATCH', headers, body: JSON.stringify(body) });
    const updated: any = await resp.json().catch(() => ({}));
    if (!resp.ok) { res.status(502).json({ error: updated?.error?.message || 'Google Calendar a refusé la modification.' }); return; }
    res.json({ success: true, id: req.params.id, title: updated.summary });
  }));

  app.delete('/api/google-calendar/events/:id', (req: any, res: any) => withOwnEvent(req, res, async ({ url, headers }) => {
    const resp = await fetch(url, { method: 'DELETE', headers });
    if (!resp.ok && resp.status !== 410 && resp.status !== 404) { res.status(502).json({ error: 'Google Calendar a refusé la suppression.' }); return; }
    res.json({ success: true });
  }));

  // POST /api/google-calendar/sync — push only (ArchiOffice → Google), on
  // demand, toujours vers le calendrier désigné comme défaut
  // (server/calendarAccounts.ts:resolveWriteCalendar), quel que soit le
  // compte auquel il appartient. Scope: milestones/tasks belonging to
  // projects this user is a member of (via project_members) — not every
  // project in the tenant, which would push unrelated colleagues' deadlines
  // into this user's personal calendar.
  app.post('/api/google-calendar/sync', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const writeCalendar = await resolveWriteCalendar(supabaseAdmin, tenantId, req.user.id);
      if (!writeCalendar) return res.status(400).json({ error: 'Aucun calendrier par défaut — connectez Google Calendar et choisissez un calendrier cible.' });
      const connection = await getConnection(tenantId, req.user.id, writeCalendar.connection_id);
      if (!connection) return res.status(400).json({ error: 'Google Calendar non connecté.' });
      const accessToken = await getAccessToken(connection);
      const calendarId = writeCalendar.external_calendar_id;
      const eventsBase = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
      const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

      const { data: memberships } = await supabaseAdmin.from('project_members').select('project_id').eq('tenant_id', tenantId).eq('user_id', req.user.id);
      const projectIds: string[] = (memberships || []).map((m: any) => m.project_id);

      let pushed = 0, updated = 0, deleted = 0;
      const errors: string[] = [];

      // Les liens sont désormais rattachés au calendrier (calendar_id), pas
      // seulement au provider : deux calendriers différents du même
      // fournisseur ne doivent pas se marcher dessus sur le même jalon.
      const { data: links } = await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_event_links').select('*').eq('user_id', req.user.id).eq('calendar_id', writeCalendar.id);
      const linkByLocal = new Map<string, any>((links || []).map((l: any) => [`${l.local_type}-${l.local_id}`, l]));
      const seenLocalKeys = new Set<string>();

      if (projectIds.length > 0) {
        const [{ data: milestones }, { data: tasks }] = await Promise.all([
          supabaseAdmin.from('milestones').select('*').eq('tenant_id', tenantId).in('project_id', projectIds),
          supabaseAdmin.from('tasks').select('*').eq('tenant_id', tenantId).in('project_id', projectIds),
        ]);

        for (const m of (milestones || [])) {
          if (!m.due_date) continue;
          const localKey = `milestone-${m.id}`;
          seenLocalKeys.add(localKey);
          try {
            const body = { summary: m.title, start: { date: toDateOnly(m.due_date) }, end: { date: addOneDay(m.due_date) } };
            const link = linkByLocal.get(localKey);
            if (link) {
              const resp = await fetch(`${eventsBase}/${link.external_event_id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });
              if (!resp.ok) throw new Error((await resp.json())?.error?.message || 'PATCH failed');
              await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_event_links').update({ last_synced_at: new Date().toISOString() }).eq('id', link.id);
              updated++;
            } else {
              const resp = await fetch(eventsBase, { method: 'POST', headers, body: JSON.stringify(body) });
              const created: any = await resp.json();
              if (!resp.ok) throw new Error(created?.error?.message || 'POST failed');
              await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_event_links').insert({ id: crypto.randomUUID(), user_id: req.user.id, provider: 'google', calendar_id: writeCalendar.id, local_type: 'milestone', local_id: m.id, external_event_id: created.id });
              pushed++;
            }
          } catch (err: any) {
            errors.push(`Jalon "${m.title}": ${err.message}`);
          }
        }

        for (const tsk of (tasks || [])) {
          if (!tsk.start_date || !tsk.end_date) continue;
          const localKey = `task-${tsk.id}`;
          seenLocalKeys.add(localKey);
          try {
            const body = { summary: tsk.title, start: { date: toDateOnly(tsk.start_date) }, end: { date: addOneDay(tsk.end_date) } };
            const link = linkByLocal.get(localKey);
            if (link) {
              const resp = await fetch(`${eventsBase}/${link.external_event_id}`, { method: 'PATCH', headers, body: JSON.stringify(body) });
              if (!resp.ok) throw new Error((await resp.json())?.error?.message || 'PATCH failed');
              await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_event_links').update({ last_synced_at: new Date().toISOString() }).eq('id', link.id);
              updated++;
            } else {
              const resp = await fetch(eventsBase, { method: 'POST', headers, body: JSON.stringify(body) });
              const created: any = await resp.json();
              if (!resp.ok) throw new Error(created?.error?.message || 'POST failed');
              await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_event_links').insert({ id: crypto.randomUUID(), user_id: req.user.id, provider: 'google', calendar_id: writeCalendar.id, local_type: 'task', local_id: tsk.id, external_event_id: created.id });
              pushed++;
            }
          } catch (err: any) {
            errors.push(`Tâche "${tsk.title}": ${err.message}`);
          }
        }
      }

      // Anything still linked but no longer present (deleted locally, or
      // its project left this user's membership) gets removed from Google
      // too, instead of leaving a stale event behind forever.
      for (const link of (links || [])) {
        const key = `${link.local_type}-${link.local_id}`;
        if (seenLocalKeys.has(key)) continue;
        try {
          await fetch(`${eventsBase}/${link.external_event_id}`, { method: 'DELETE', headers });
        } catch { /* event may already be gone on Google's side — proceed to drop the link either way */ }
        await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_event_links').delete().eq('id', link.id);
        deleted++;
      }

      await tenantScopedFrom(supabaseAdmin, tenantId, 'calendar_connections').update({ last_synced_at: new Date().toISOString() }).eq('id', connection.id);
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Synchronisation Google Calendar (${pushed} créé(s), ${updated} mis à jour, ${deleted} supprimé(s))`, '', tenantId, 'integration', 'Intégrations');
      res.json({ pushed, updated, deleted, errors });
    } catch (error: any) {
      console.error('[POST /api/google-calendar/sync]', error.message);
      if (error.code === 'GOOGLE_REAUTH_REQUIRED') return res.status(409).json({ error: error.message, code: error.code });
      res.status(500).json({ error: error.message || 'Échec de la synchronisation Google Calendar' });
    }
  });
}
