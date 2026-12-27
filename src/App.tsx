import { BrowserRouter as Router, Routes, Route, Link, useLocation, useNavigate, Navigate, Outlet } from 'react-router-dom';
import {
  IconBell,
  IconSettings,
  IconMenu2,
  IconSun,
  IconMoon,
  IconCloudOff,
  IconCloudUpload,
  IconCheck,
  IconLogout,
  IconMessageCircle,
  IconUser,
  IconBuilding,
} from '@tabler/icons-react';
import { GlobalSearch } from './components/GlobalSearch';
import { BrandLogo } from './components/ArchiOfficeLogo';
import { PendingWritesIndicator } from './components/PendingWritesIndicator';
import { OfflineQueueToast } from './components/OfflineQueueToast';
import { DiffusionProgressCard } from './components/chantier/DiffusionProgressCard';
import { UpdateBanner } from './components/UpdateBanner';
import { LocalPhotoCopyBanner } from './components/LocalPhotoCopyBanner';
import { TenantSuspendedGate } from './components/TenantSuspendedGate';
import { useNotificationBridge } from './hooks/useNotificationBridge';
import ImpersonationBanner from './components/ImpersonationBanner';
import { useState, useEffect, lazy, Suspense } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from './lib/utils';
import { useTranslation } from 'react-i18next';
import { ThemeProvider, useTheme } from './components/theme-provider';
import { UserProvider, useUser } from './UserContext';
import { Sidebar, SidebarNav, NAV_ITEMS } from './components/Sidebar';
import { MobileShortcutBar } from './components/MobileShortcutBar';
import BackgroundSendTray from './components/BackgroundSendTray';
import { MobileNavDrawer } from './components/MobileNavDrawer';
import { apiFetch } from './lib/api';
import { isOfflineBuild } from './lib/authToken';
import MfaEnrollmentGate from './components/MfaEnrollmentGate';
import { getSyncStatus, triggerSyncNow, SyncStatusResponse } from './lib/cloudSync';
import { useSettings } from './hooks/useSettings';

// Pages — lazy-loaded so each route's JS is only fetched when it's visited,
// instead of every page (ProjectDetail alone is ~270KB) landing in one
// upfront bundle.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const AgentMissions = lazy(() => import('./pages/AgentMissions'));
const DepotOffres = lazy(() => import('./pages/DepotOffres'));
const DepotDoe = lazy(() => import('./pages/DepotDoe'));
const DepotPieces = lazy(() => import('./pages/DepotPieces'));
const PiecesTiers = lazy(() => import('./pages/PiecesTiers'));
const PlanPublic = lazy(() => import('./pages/PlanPublic'));
const ChantierPublic = lazy(() => import('./pages/ChantierPublic'));
const Projects = lazy(() => import('./pages/Projects'));
const Proposals = lazy(() => import('./pages/Proposals'));
const Invoices = lazy(() => import('./pages/Invoices'));
const Tenders = lazy(() => import('./pages/Tenders'));
const Specifications = lazy(() => import('./pages/Specifications'));
const Team = lazy(() => import('./pages/Team'));
const Gantt = lazy(() => import('./pages/Gantt'));
const HonorairesPrevisionnel = lazy(() => import('./pages/HonorairesPrevisionnel'));
const PlanDeCharge = lazy(() => import('./pages/PlanDeCharge'));
const CalendarPage = lazy(() => import('./pages/Calendar'));
const Kanban = lazy(() => import('./pages/Kanban'));
const SharedProjects = lazy(() => import('./pages/SharedProjects'));
const Contacts = lazy(() => import('./pages/Contacts'));
const Mailbox = lazy(() => import('./pages/Mailbox'));
const ProjectTemplates = lazy(() => import('./pages/ProjectTemplates'));
const ProjectDetail = lazy(() => import('./pages/ProjectDetail'));
const References = lazy(() => import('./pages/References'));
const InspirationCatalogue = lazy(() => import('./pages/InspirationCatalogue'));
const BaseDeDonnees = lazy(() => import('./pages/BaseDeDonnees'));
const Documents = lazy(() => import('./pages/Ged'));
const ShareTarget = lazy(() => import('./pages/ShareTarget'));
const Settings = lazy(() => import('./pages/Settings'));
const Billing = lazy(() => import('./pages/Billing'));
const TenderDetail = lazy(() => import('./pages/TenderDetail'));
const Login = lazy(() => import('./pages/Login'));
const CloudImportProgress = lazy(() => import('./pages/CloudImportProgress'));
const Register = lazy(() => import('./pages/Register'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const McpAuthorize = lazy(() => import('./pages/McpAuthorize'));
const Onboarding = lazy(() => import('./pages/Onboarding'));
const AgencySetup = lazy(() => import('./pages/AgencySetup'));
import { TenantSwitcher } from './components/TenantSwitcher';
const Landing = lazy(() => import('./pages/Landing'));
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'));
const TermsOfUse = lazy(() => import('./pages/TermsOfUse'));
const Notifications = lazy(() => import('./pages/Notifications'));
const Profile = lazy(() => import('./pages/Profile'));
const Messages = lazy(() => import('./pages/Messages'));
const Reunions = lazy(() => import('./pages/Reunions'));
const Courriers = lazy(() => import('./pages/Courriers'));
const CourrierDetail = lazy(() => import('./pages/CourrierDetail'));
const PhoneCalls = lazy(() => import('./pages/PhoneCalls'));
const OrdresDeService = lazy(() => import('./pages/OrdresDeService'));
const Contrats = lazy(() => import('./pages/Contrats'));
const GoogleAuthCallback = lazy(() => import('./pages/GoogleAuthCallback'));
const AdminDashboard = lazy(() => import('./pages/AdminDashboard'));
const AdminTenantDetail = lazy(() => import('./pages/AdminTenantDetail'));
const AdminSupport = lazy(() => import('./pages/AdminSupport'));
const Support = lazy(() => import('./pages/Support'));
const MafDeclaration = lazy(() => import('./pages/MafDeclaration'));
const SuperPDPPortal = lazy(() => import('./pages/SuperPDPPortal'));
const ChorusProPortal = lazy(() => import('./pages/ChorusProPortal'));
const DocumentTemplates = lazy(() => import('./pages/DocumentTemplates'));
// Agent UI — @zinkh/archioffice-agents (licence propriétaire)
import ProjectTabsBar from './components/ProjectTabsBar';
import { projectIdFromPath, useOpenProjectTabs } from './lib/openProjectTabs';
import { AgentChatProvider, Agents, AgentConfig, AgentAlerts, AgentLearning, AgentHistory, AgentChatPage } from '@zinkh/archioffice-agents/client';
import ActiveRecordingBanner from './components/ActiveRecordingBanner';
import AgentPendingToasts from './components/agents/AgentPendingToasts';

function SyncStatus() {
  const { t } = useTranslation();
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [cloudStatus, setCloudStatus] = useState<SyncStatusResponse | null>(null);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Only the offline desktop build has anything to poll here — the regular
  // cloud web app keeps the simple navigator.onLine indicator below unchanged.
  useEffect(() => {
    if (!isOfflineBuild()) return;
    let cancelled = false;
    const poll = () => { getSyncStatus().then((s) => { if (!cancelled) setCloudStatus(s); }); };
    poll();
    const interval = setInterval(poll, 30000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  if (isOfflineBuild() && cloudStatus?.linked) {
    const handleSyncNow = async () => {
      setSyncing(true);
      try {
        await triggerSyncNow();
        setCloudStatus(await getSyncStatus());
      } finally {
        setSyncing(false);
      }
    };
    const statusLabel = cloudStatus.pendingPushCount > 0
      ? t('sync_status_pending', { count: cloudStatus.pendingPushCount })
      : t('sync_status_last_sync', {
          time: cloudStatus.lastSyncAt ? new Date(cloudStatus.lastSyncAt).toLocaleTimeString() : '—',
        });
    return (
      <div className="flex items-center gap-2">
        <div
          className="flex items-center gap-1.5 px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider rounded"
          style={cloudStatus.isOnline
            ? { background: 'var(--tblr-success-bg)', color: 'var(--tblr-success-ink)', border: '1px solid var(--tblr-success-border)' }
            : { background: 'var(--tblr-warning-bg)', color: 'var(--tblr-warning-ink)', border: '1px solid var(--tblr-warning-border)' }}
        >
          {cloudStatus.isOnline ? <IconCheck size={13} /> : <IconCloudOff size={13} />}
          {statusLabel}
        </div>
        <button
          type="button"
          onClick={handleSyncNow}
          disabled={syncing}
          title={t('sync_status_now_btn')}
          className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50"
        >
          <IconCloudUpload size={16} />
        </button>
      </div>
    );
  }

  if (!isOnline) {
    return (
      <div
        className="flex items-center gap-1.5 px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider rounded"
        style={{ background: 'var(--tblr-warning-bg)', color: 'var(--tblr-warning-ink)', border: '1px solid var(--tblr-warning-border)' }}
      >
        <IconCloudOff size={13} />
        {t('sync_offline')}
      </div>
    );
  }

  return (
    <div
      className="flex items-center gap-1.5 px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider rounded"
      style={{ background: 'var(--tblr-success-bg)', color: 'var(--tblr-success-ink)', border: '1px solid var(--tblr-success-border)' }}
    >
      <IconCheck size={13} />
      {t('sync_online')}
    </div>
  );
}

function Header() {
  const { t } = useTranslation();
  const { theme, setTheme } = useTheme();
  const { currentUser, headerTitle, setHeaderTitle, signOut, tenants, activeTenantId } = useUser();
  const { settings } = useSettings();
  const location = useLocation();
  const navigate = useNavigate();
  const openTabs = useOpenProjectTabs();
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);

  useEffect(() => {
    // La base de données du cabinet porte l'identifiant de la page dans l'URL : même titre sur toutes ses pages.
    const item = NAV_ITEMS.find(i => i.path === location.pathname || (i.path === '/base-de-donnees' && location.pathname.startsWith('/base-de-donnees/')));
    if (item) {
      setHeaderTitle(t(item.name));
    }
    // Reset unread count when visiting notifications page
    if (location.pathname === '/notifications') {
      setUnreadCount(0);
    }
    if (location.pathname === '/messages') {
      setUnreadMessages(0);
    }
  }, [location.pathname, t, setHeaderTitle]);

  useEffect(() => {
    const fetchUnread = async () => {
      try {
        const data = await apiFetch<{ count: number }>('/api/notifications/unread-count');
        setUnreadCount(data.count || 0);
      } catch {
        // ignore
      }
    };
    fetchUnread();
    const interval = setInterval(fetchUnread, 60000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const fetchUnreadMessages = async () => {
      try {
        const data = await apiFetch<{ count: number }>('/api/messages/unread-count');
        setUnreadMessages(data.count || 0);
      } catch {
        // ignore
      }
    };
    fetchUnreadMessages();
    const interval = setInterval(fetchUnreadMessages, 30000);
    return () => clearInterval(interval);
  }, []);

  /* ── Tabler navbar: opaque, 56px, border-bottom ── */
  return (
    <>
    <header
      className="sticky top-0 z-40 w-full border-b"
      style={{
        background: 'var(--tblr-surface)',
        borderColor: 'var(--tblr-border)',
        // viewport-fit=cover : sous la barre d'état d'une PWA installée,
        // le fond de l'en-tête remonte jusqu'en haut, son contenu non.
        height: 'calc(var(--tblr-navbar-h) + env(safe-area-inset-top, 0px))',
        paddingTop: 'env(safe-area-inset-top, 0px)',
        boxShadow: 'var(--tblr-shadow)',
      }}
    >
      <div className="h-full px-4 flex items-center justify-between gap-4">

        {/* Left: hamburger (mobile) + page title (desktop) */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            aria-label={t('a11y_mobile_navigation')}
            aria-expanded={isMobileMenuOpen}
            className="md:hidden p-1 rounded transition-colors"
            style={{ color: 'var(--tblr-muted)' }}
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
          >
            <IconMenu2 size={20} />
          </button>
          <Link
            to="/"
            className="md:hidden flex items-center gap-2 font-bold text-sm"
            style={{ color: 'var(--tblr-text)' }}
          >
            <BrandLogo logoUrl={settings?.logoUrl} size={24} />
            ArchiOffice
          </Link>
          {/* Sur une fiche affaire, son onglet porte déjà le nom : le titre cède la place aux onglets. */}
          {!(openTabs.length > 0 && projectIdFromPath(location.pathname)) && (
            <h1
              className={cn('hidden md:block text-sm font-semibold truncate', openTabs.length > 0 && 'max-w-[10rem]')}
              style={{ color: 'var(--tblr-text)' }}
            >
              {headerTitle}
            </h1>
          )}
          {openTabs.length > 0 && (
            <div className="hidden md:flex min-w-0 flex-1">
              <ProjectTabsBar variant="header" />
            </div>
          )}
          {/* Le cabinet courant, affiché en permanence dès qu'il y en a
              plusieurs : savoir dans quelle structure on écrit compte plus
              que la place que prend cette mention. Un compte à cabinet
              unique, lui, ne voit rien de nouveau. */}
          {tenants.length > 1 && (
            <span
              className={cn('hidden items-center gap-1 px-2 py-0.5 rounded text-[0.6875rem] font-medium truncate max-w-[220px]', openTabs.length > 0 ? '2xl:inline-flex' : 'md:inline-flex')}
              style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' }}
              title={t('tenant_switcher_current')}
            >
              <IconBuilding size={12} />
              {tenants.find(tenant => tenant.tenantId === activeTenantId)?.name || ''}
            </span>
          )}
        </div>

        {/* Right: sync, search, theme, notifications, avatar */}
        <div className="flex items-center gap-1">

          {/* Sync status */}
          <div className="hidden lg:flex mr-2">
            <SyncStatus />
          </div>

          {/* Écritures « suivi de chantier » en attente d'envoi — visible sur
              tous les écrans, y compris téléphone : c'est là qu'elle sert. */}
          <div className="flex mr-2">
            <PendingWritesIndicator />
            <OfflineQueueToast />
            <DiffusionProgressCard />
          </div>

          {/* Search: state is scoped to the selected practice and user. */}
          <GlobalSearch scopeKey={`${activeTenantId ?? ''}:${currentUser?.id ?? ''}`} />

          {/* Theme toggle */}
          <button
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            className="p-1.5 rounded transition-colors"
            style={{ color: 'var(--tblr-muted)' }}
            onMouseOver={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
            onMouseOut={e => (e.currentTarget.style.background = '')}
            title={theme === 'dark' ? t('theme_light') : t('theme_dark')}
          >
            {theme === 'dark' ? <IconSun size={18} /> : <IconMoon size={18} />}
          </button>

          {/* Messages — desktop only : sur mobile ce raccourci vit dans le
              menu de raccourcis en bas d'écran (Messagerie), et l'icône
              ci-dessous fusionne son compteur avec celui des notifications. */}
          <button
            onClick={() => navigate('/messages')}
            className="hidden md:inline-flex p-1.5 rounded transition-colors relative"
            style={{ color: 'var(--tblr-muted)' }}
            onMouseOver={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
            onMouseOut={e => (e.currentTarget.style.background = '')}
            title="Messages"
          >
            <IconMessageCircle size={18} />
            {unreadMessages > 0 && (
              <span
                className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 text-white text-[0.625rem] font-bold rounded-full flex items-center justify-center leading-none"
                style={{ background: 'var(--tblr-danger)' }}
              >
                {unreadMessages > 99 ? '99+' : unreadMessages}
              </span>
            )}
          </button>

          {/* Notifications — desktop only, voir l'icône fusionnée ci-dessous
              pour le mobile. */}
          <button
            onClick={() => navigate('/notifications')}
            className="hidden md:inline-flex p-1.5 rounded transition-colors relative"
            style={{ color: 'var(--tblr-muted)' }}
            onMouseOver={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
            onMouseOut={e => (e.currentTarget.style.background = '')}
            title="Notifications"
          >
            <IconBell size={18} />
            {unreadCount > 0 && (
              <span
                className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 text-white text-[0.625rem] font-bold rounded-full flex items-center justify-center leading-none"
                style={{ background: 'var(--tblr-danger)' }}
              >
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>

          {/* Notifications & Messages fusionnées — mobile uniquement. Les
              deux icônes séparées ci-dessus prennent trop de place sur un
              écran étroit alors que /notifications porte déjà un filtre
              « Messages » : une seule icône, un seul badge qui additionne
              les deux compteurs, vers la page qui couvre les deux. */}
          <button
            onClick={() => navigate('/notifications')}
            className="md:hidden p-1.5 rounded transition-colors relative"
            style={{ color: 'var(--tblr-muted)' }}
            title="Notifications et messages"
          >
            <IconBell size={18} />
            {(unreadCount + unreadMessages) > 0 && (
              <span
                className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 text-white text-[0.625rem] font-bold rounded-full flex items-center justify-center leading-none"
                style={{ background: 'var(--tblr-danger)' }}
              >
                {(unreadCount + unreadMessages) > 99 ? '99+' : unreadCount + unreadMessages}
              </span>
            )}
          </button>

          {/* Avatar + user menu */}
          <div className="relative ml-1">
            <button
              onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
              className="flex items-center gap-2 p-1 rounded transition-colors"
              onMouseOver={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
              onMouseOut={e => (e.currentTarget.style.background = '')}
            >
              <div className="w-7 h-7 rounded-full overflow-hidden border" style={{ borderColor: 'var(--tblr-border)' }}>
                <img
                  src={currentUser?.avatar || 'https://picsum.photos/seed/arch/32/32'}
                  alt="User"
                  className="w-full h-full object-cover"
                  referrerPolicy="no-referrer"
                />
              </div>
            </button>

            <AnimatePresence>
              {isUserMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsUserMenuOpen(false)} />
                  <motion.div
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 6 }}
                    transition={{ duration: 0.12 }}
                    className="absolute right-0 mt-1 w-60 z-50 overflow-hidden"
                    style={{
                      background: 'var(--tblr-surface)',
                      border: '1px solid var(--tblr-border)',
                      borderRadius: 'var(--tblr-radius)',
                      boxShadow: '0 4px 16px rgba(0,0,0,.12)',
                    }}
                  >
                    <div className="p-3 border-b" style={{ borderColor: 'var(--tblr-border)' }}>
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-full overflow-hidden shrink-0">
                          <img
                            src={currentUser?.avatar || 'https://picsum.photos/seed/arch/32/32'}
                            alt={currentUser?.name}
                            className="w-full h-full object-cover"
                            referrerPolicy="no-referrer"
                          />
                        </div>
                        <div className="overflow-hidden">
                          <p className="text-[0.8125rem] font-semibold truncate" style={{ color: 'var(--tblr-text)' }}>
                            {currentUser?.name}
                          </p>
                          <p className="text-[0.6875rem] truncate" style={{ color: 'var(--tblr-muted)' }}>
                            {currentUser?.email}
                          </p>
                        </div>
                      </div>
                    </div>
                    <TenantSwitcher onNavigate={() => setIsUserMenuOpen(false)} />
                    <div className="p-1">
                      <button
                        onClick={() => { navigate('/profile'); setIsUserMenuOpen(false); }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded text-[0.8125rem] transition-colors"
                        style={{ color: 'var(--tblr-text)' }}
                        onMouseOver={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
                        onMouseOut={e => (e.currentTarget.style.background = '')}
                      >
                        <IconUser size={15} style={{ color: 'var(--tblr-muted)' }} />
                        Mon profil
                      </button>
                      <button
                        onClick={() => { navigate('/settings'); setIsUserMenuOpen(false); }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded text-[0.8125rem] transition-colors"
                        style={{ color: 'var(--tblr-text)' }}
                        onMouseOver={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
                        onMouseOut={e => (e.currentTarget.style.background = '')}
                      >
                        <IconSettings size={15} style={{ color: 'var(--tblr-muted)' }} />
                        {t('account_settings')}
                      </button>
                      <button
                        onClick={() => { signOut(); setIsUserMenuOpen(false); }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded text-[0.8125rem] transition-colors"
                        style={{ color: 'var(--tblr-danger)' }}
                        onMouseOver={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
                        onMouseOut={e => (e.currentTarget.style.background = '')}
                      >
                        <IconLogout size={15} />
                        Déconnexion
                      </button>
                    </div>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

    </header>

      {/* Menu mobile : glisse depuis la gauche, se referme d'un geste vers la
          gauche (voir MobileNavDrawer). */}
      <MobileNavDrawer open={isMobileMenuOpen} onClose={() => setIsMobileMenuOpen(false)}>
        {/* Drawer header */}
        <div
          className="flex items-center gap-2.5 px-4 py-4 border-b shrink-0"
          style={{ borderColor: 'var(--tblr-border)' }}
        >
          <BrandLogo logoUrl={settings?.logoUrl} size={28} />
          <span className="font-bold text-sm" style={{ color: 'var(--tblr-text)' }}>ArchiOffice</span>
        </div>
        {/* Nav items — mêmes catégories repliables (Gestion, Affaires,
            Outils…) que la barre latérale desktop, plutôt qu'une liste
            à plat : `SidebarNav` porte à la fois le regroupement et
            l'état des connecteurs (Super PDP, Chorus Pro, MAF), déjà
            fetché côté desktop mais tout aussi valable ici puisque la
            barre desktop reste montée (masquée en CSS) même sur mobile. */}
        <SidebarNav onNavigate={() => setIsMobileMenuOpen(false)} />
      </MobileNavDrawer>
    </>
  );
}

function PageLoadingFallback() {
  return (
    <div className="min-h-svh flex items-center justify-center" style={{ background: 'var(--tblr-bg)' }}>
      <div
        className="animate-spin w-7 h-7 border-2 border-t-transparent rounded-full"
        style={{ borderColor: 'var(--tblr-primary) transparent transparent transparent' }}
      />
    </div>
  );
}

function ProtectedLayout() {
  const { currentUser, isLoading, mfaRequired } = useUser();
  const { settings } = useSettings();
  const { t } = useTranslation();
  const location = useLocation();

  // Notifications système (Web Push dans la PWA, relevé natif dans le client
  // Electron). Ici plutôt que dans App() : les hooks du routeur n'existent
  // qu'à l'intérieur du Router, et il n'y a rien à relever tant que personne
  // n'est authentifié.
  useNotificationBridge(!!currentUser);

  if (isLoading) {
    return (
      <div className="min-h-svh flex items-center justify-center" style={{ background: 'var(--tblr-bg)' }}>
        <div
          className="animate-spin w-7 h-7 border-2 border-t-transparent rounded-full"
          style={{ borderColor: 'var(--tblr-primary) transparent transparent transparent' }}
        />
      </div>
    );
  }

  if (!currentUser) {
    // A password/OAuth sign-in that still needs its TOTP challenge cleared
    // (see UserContext.tsx's mfaRequired) must never fall into the public
    // Landing page below just because it landed on "/" — that's exactly
    // where Google's OAuth redirect lands back after a successful Google
    // sign-in, MFA challenge still outstanding or not. Send it to /login,
    // which renders the challenge form itself.
    if (mfaRequired) return <Navigate to="/login" replace />;
    // The public marketing landing page only lives at "/", and only for the
    // cloud web app — the offline desktop build is an installed app with no
    // anonymous-visitor scenario, so it keeps the plain login redirect.
    if (location.pathname === '/' && !isOfflineBuild()) {
      return <Landing />;
    }
    return <Navigate to="/login" replace />;
  }

  // Administrateur sans second facteur : le serveur refuse tout /api sauf /api/me, l'écran
  // ne montre donc que l'inscription TOTP (server/adminMfaPolicy.ts). Jamais en build hors ligne.
  if (!isOfflineBuild() && currentUser.mfaEnrollmentRequired) {
    return <MfaEnrollmentGate />;
  }

  // Cloud accounts (OAuth signup, or a join-request awaiting approval) can
  // reach this point with no agency attached yet — send them to agency
  // setup instead of into a workspace with no tenant. Offline desktop
  // accounts always have a tenant from local-setup, and tenantId is left
  // `undefined` (not `null`) until /api/me actually answers, so this only
  // fires once we're sure there's really no agency.
  if (!isOfflineBuild() && currentUser.tenantId === null) {
    return <Navigate to="/agency-setup" replace />;
  }

  // Confrère invité sur une affaire, sans cabinet à lui : son espace se limite
  // aux affaires partagées (le serveur refuse tout le reste, voir
  // server/guestAccessGuard.ts) ; on l'y ramène plutôt que de lui montrer des
  // écrans qui répondraient tous 403.
  if (currentUser.system_role === 'guest' && !location.pathname.startsWith('/partages') && !location.pathname.startsWith('/profile')) {
    return <Navigate to="/partages" replace />;
  }

  // First login for a freshly-created cabinet: send its admin through the
  // Onboarding wizard (company profile, numbering, default templates, team
  // invites) until they finish or skip it — `settings` is null while still
  // loading, so this only fires once we know onboarding really isn't done.
  // Only the admin who set up the cabinet is nudged; invited teammates land
  // straight in the app since the tenant is already configured.
  if (!isOfflineBuild() && currentUser.system_role === 'admin' && settings && !settings.onboardingCompletedAt) {
    return <Navigate to="/onboarding" replace />;
  }

  // ProjectDetail (/projects/:id, not the /projects list) renders its own
  // dense, full-bleed Doctolib-style layout that manages scrolling per
  // column rather than at the page level — it opts out of the shared
  // padded/max-width main + footer that every other route keeps. That
  // per-column-scroll treatment only makes sense once there's room for the
  // columns to sit side by side (lg+); below that the page falls back to
  // normal, page-level scrolling like every other route.
  // La GED (/documents) affiche une navigation, une liste et un volet de détail côte à côte : elle prend toute la
  // largeur disponible au lieu des 1400 px du cadre commun (le fond et les marges restent ceux des autres pages).
  const isWideRoute = location.pathname === '/documents';
  const isFullBleedRoute = /^\/projects\/[^/]+$/.test(location.pathname) || /^\/agents\/[^/]+\/chat$/.test(location.pathname);

  // Le cadre et <main> sont en `overflow: hidden` sur ces routes : personne ne doit les faire défiler. Mais un
  // `scrollIntoView` (clic sur un onglet, recherche, repère) remonte jusqu'à eux et les décale, ce qui cache
  // l'en-tête et laisse un vide en bas jusqu'au rechargement. On les ramène à zéro dès qu'ils bougent.
  const resetStrayScroll = (e: React.UIEvent<HTMLElement>) => {
    const el = e.currentTarget;
    if (e.target === el && (el.scrollTop !== 0 || el.scrollLeft !== 0)) { el.scrollTop = 0; el.scrollLeft = 0; }
  };

  // Même garde-fou pour TOUS les conteneurs `overflow: hidden` en dessous (panneau de la fiche affaire, onglet PRO,
  // éditeurs) : un `scrollIntoView` les décale aussi, le contenu « monte » sous la barre d'outils et laisse un vide en
  // bas. Les événements de défilement ne remontent pas : on les écoute en phase de capture. Seuls les conteneurs
  // réellement `hidden` sont ramenés à zéro ; un conteneur `auto` ou `scroll` défile normalement.
  const resetHiddenOverflowScroll = (e: React.UIEvent<HTMLElement>) => {
    const el = e.target;
    if (!(el instanceof HTMLElement) || el === e.currentTarget) return;
    if (el.scrollTop === 0 && el.scrollLeft === 0) return;
    const { overflowX, overflowY } = window.getComputedStyle(el);
    const masque = (v: string) => v === 'hidden' || v === 'clip';
    if (masque(overflowX) && masque(overflowY)) { el.scrollTop = 0; el.scrollLeft = 0; }
  };

  return (
    <AgentChatProvider>
    <div
      // `overflow-x-clip` et non `hidden` : `hidden` fait de cette racine un conteneur de défilement
      // (l'autre axe passe à `auto`), et tout `position: sticky` de l'application s'y accroche au lieu
      // de la fenêtre, donc ne colle plus (aperçu de la veille des appels d'offres).
      className={cn('flex font-sans overflow-x-clip', isFullBleedRoute ? 'min-h-dvh lg:h-dvh lg:overflow-hidden' : 'min-h-dvh')}
      style={{ background: 'var(--tblr-bg)', color: 'var(--tblr-text)' }}
      onScroll={isFullBleedRoute ? resetStrayScroll : undefined}
      onScrollCapture={isFullBleedRoute ? resetHiddenOverflowScroll : undefined}
    >
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0 lg:min-h-0">
        <Header />
        <div className="md:hidden"><ProjectTabsBar variant="strip" /></div>
        <ActiveRecordingBanner />

        <main
          className={isFullBleedRoute ? 'flex-1 lg:min-h-0 flex flex-col lg:overflow-hidden' : cn('flex-1 min-h-0 px-3 pt-4 pb-24 sm:px-6 sm:pt-6 md:pb-6 w-full', isWideRoute ? 'max-w-none' : 'max-w-[1400px] mx-auto')}
          onScroll={isFullBleedRoute ? resetStrayScroll : undefined}
        >
          <Outlet />
        </main>

        {!isFullBleedRoute && (
          <footer
            className="border-t mt-auto py-4 px-6"
            style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}
          >
            <div className="max-w-[1400px] mx-auto flex flex-col sm:flex-row justify-between items-center gap-2 text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>
              <div>{t('footer_rights')}</div>
              <div className="flex gap-4">
                <Link to="/privacy" className="hover:underline" style={{ color: 'var(--tblr-muted)' }}>{t('footer_privacy')}</Link>
                <Link to="/terms" className="hover:underline" style={{ color: 'var(--tblr-muted)' }}>{t('footer_terms')}</Link>
              </div>
            </div>
          </footer>
        )}
      </div>

      {/* Menu de raccourcis mobile — masqué sur les routes plein écran
          (fiche projet, chat d'agent) qui gèrent déjà tout leur espace. */}
      {!isFullBleedRoute && <MobileShortcutBar />}

      {/* Progression des messages envoyés en arrière-plan (fenêtre de message refermée). */}
      <BackgroundSendTray />

      {/* Propositions des agents à valider : toasts qui jaillissent du badge « Agents ». */}
      <AgentPendingToasts />
    </div>
    </AgentChatProvider>
  );
}

// Platform back-office guard, nested inside ProtectedLayout (which only
// checks session presence) — gates /admin and /admin/tenants/:id.
// currentUser.isSuperAdmin is orthogonal to system_role (which means "admin
// of one's own tenant", a completely different concept) and is always
// server-authoritative by the time ProtectedLayout renders its children (see
// UserContext.tsx's loadFullProfile, sourced from GET /api/me, itself backed
// by the platform_admins table — see server/superAdminAuth.ts).
function RequireSuperAdmin({ children }: { children: React.ReactNode }) {
  const { currentUser } = useUser();
  if (!currentUser?.isSuperAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
      <UserProvider>
        <UpdateBanner />
        <LocalPhotoCopyBanner />
        <TenantSuspendedGate />
        <Router>
          <ImpersonationBanner />
          <Suspense fallback={<PageLoadingFallback />}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/cloud-import-progress" element={<CloudImportProgress />} />
            <Route path="/register" element={<Register />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/onboarding" element={<Onboarding />} />
            <Route path="/agency-setup" element={<AgencySetup />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<TermsOfUse />} />
            <Route path="/auth/google/callback" element={<GoogleAuthCallback />} />
            {/* Espace de dépôt des offres : page publique, accessible par lien personnel sans compte. */}
            <Route path="/depot/:token" element={<DepotOffres />} />
            {/* Dépôt du DOE par une entreprise : même principe, lien personnel sans compte. */}
            <Route path="/doe/:token" element={<DepotDoe />} />
            <Route path="/pieces/:token" element={<DepotPieces />} />
            {/* Liste des entreprises d'un chantier, cible du QR code du panneau : publique, sans compte. */}
            <Route path="/chantier/:token" element={<ChantierPublic />} />
            {/* Vérification de l'indice d'un plan imprimé, cible de son QR code : publique, sans compte. */}
            <Route path="/plan/:token" element={<PlanPublic />} />
            <Route element={<ProtectedLayout />}>
              <Route path="/" element={<Dashboard />} />
              <Route path="/projects" element={<Projects />} />
              <Route path="/projects/:id" element={<ProjectDetail />} />
              <Route path="/references" element={<References />} />
              <Route path="/inspirations" element={<InspirationCatalogue />} />
              <Route path="/documents" element={<Documents />} />
              <Route path="/share-target" element={<ShareTarget />} />
              <Route path="/proposals" element={<Proposals />} />
              <Route path="/invoices" element={<Invoices />} />
              <Route path="/tenders" element={<Tenders />} />
              <Route path="/tenders/:id" element={<TenderDetail />} />
              <Route path="/specifications" element={<Specifications />} />
              <Route path="/specifications/:specId" element={<Specifications />} />
              <Route path="/base-de-donnees" element={<BaseDeDonnees />} />
              <Route path="/base-de-donnees/:pageId" element={<BaseDeDonnees />} />
              <Route path="/team" element={<Team />} />
              <Route path="/gantt" element={<Gantt />} />
              <Route path="/previsionnel-honoraires" element={<HonorairesPrevisionnel />} />
              <Route path="/plan-de-charge" element={<PlanDeCharge />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/kanban" element={<Kanban />} />
              <Route path="/partages" element={<SharedProjects />} />
              <Route path="/contacts" element={<Contacts />} />
              <Route path="/mailbox" element={<Mailbox />} />
              <Route path="/templates" element={<ProjectTemplates />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="/billing" element={<Billing />} />
              <Route path="/notifications" element={<Notifications />} />
              <Route path="/mcp/authorize" element={<McpAuthorize />} />
              <Route path="/profile" element={<Profile />} />
              <Route path="/profile/:userId" element={<Profile />} />
              <Route path="/messages" element={<Messages />} />
              <Route path="/reunions" element={<Reunions />} />
              <Route path="/appels" element={<PhoneCalls />} />
              <Route path="/courrier" element={<Courriers />} />
              <Route path="/courrier/:id" element={<CourrierDetail />} />
              <Route path="/documents-entreprises" element={<PiecesTiers />} />
              <Route path="/ordres-de-service" element={<OrdresDeService />} />
              <Route path="/contrats" element={<Contrats />} />
              <Route path="/document_templates" element={<DocumentTemplates />} />
              <Route path="/temps" element={<Navigate to="/team?tab=temps" replace />} />
              <Route path="/conges" element={<Navigate to="/team?tab=conges" replace />} />
              <Route path="/agents" element={<Agents />} />
              <Route path="/agents/:id/chat" element={<AgentChatPage />} />
              <Route path="/agents/:id/edit" element={<AgentConfig />} />
              <Route path="/agents/alertes" element={<AgentAlerts />} />
              <Route path="/agents/apprentissage" element={<AgentLearning />} />
              <Route path="/agents/historique" element={<AgentHistory />} />
              <Route path="/agents/missions" element={<AgentMissions />} />
              <Route path="/admin" element={<RequireSuperAdmin><AdminDashboard /></RequireSuperAdmin>} />
              <Route path="/admin/tenants/:id" element={<RequireSuperAdmin><AdminTenantDetail /></RequireSuperAdmin>} />
              <Route path="/admin/support" element={<RequireSuperAdmin><AdminSupport /></RequireSuperAdmin>} />
              <Route path="/support" element={<Support />} />
              <Route path="/maf-declaration" element={<MafDeclaration />} />
              <Route path="/superpdp" element={<SuperPDPPortal />} />
              <Route path="/chorus-pro" element={<ChorusProPortal />} />
            </Route>
          </Routes>
          </Suspense>
        </Router>
      </UserProvider>
    </ThemeProvider>
  );
}
