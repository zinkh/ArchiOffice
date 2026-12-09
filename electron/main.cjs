const {createShellPreviewRenderer}=require('./windowsShellPreview.cjs');
const { createWindowsShellCatalog } = require('./windowsShellCatalog.cjs');
const {createShellProjection,createShellPipe,createShellDocumentOpener}=require('./windowsShell.cjs');
const { createWindowsMultiDrive } = require('./windowsDriveMulti.cjs');
const { app, BrowserWindow, Menu, safeStorage, ipcMain, Notification, dialog, shell, Tray, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { autoUpdater } = require('electron-updater');
const { showAuthNoticeOnce, AUTH_NOTICE_UPDATE_SUFFIX } = require('./authNotice.cjs');
const { startOfflineDataStack } = require('./pgBootstrap.cjs');
const { resolveDataLocation } = require('./dataLocation.cjs');
const { resolveStorageFile, isSafeToOpen } = require('./fileAccess.cjs');
const { createAppMenu } = require('./menu.cjs');
const { createDriveAgent, requestVault } = require('./driveAgent.cjs');
const { openDriveWorking, driveDocumentStatuses, revealDriveCopies, remoteDriveVersion } = require('./driveWorking.cjs');
const driveTrust = require('./driveTrust.json');

// package.json's "name" is the npm workspace root ("react-example", a
// leftover scaffold name) — Electron otherwise uses it verbatim for both the
// title bar and the default userData path (%APPDATA%\react-example\...), so
// this must be set explicitly, before anything calls app.getPath('userData').
app.setName('ArchiOffice Client');
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();

// Sans identifiant AppUserModelID explicite, Windows n'attribue les
// notifications système à aucune application installée et les avale
// silencieusement (elles n'apparaissent ni en bulle ni dans le centre de
// notifications). Doit valoir exactement l'appId d'electron-builder.yml.
if (process.platform === 'win32') app.setAppUserModelId('com.archioffice.desktop');

const PORT = process.env.PORT || '3130';
const HEALTH_URL = `http://127.0.0.1:${PORT}/api/health`;

// Public, safe to embed — the anon/publishable key + URL, same trust model
// as the real web app's own client-side bundle (Row Level Security applies
// to every cloud-link request; never a service-role key, see
// server/cloudSyncClient.ts's own comment for why that's a hard line). Used
// only for the optional "log into your existing cloud account" first-run
// flow — the app's normal data operations never touch this, they go
// through SUPABASE_URL (the local loopback, below) as always.
const CLOUD_SUPABASE_URL = 'https://tkhcpkwakvqsnmpgfkjp.supabase.co';
const CLOUD_SUPABASE_ANON_KEY = 'sb_publishable_vajyn6z5pbHzrCbK9IKdOQ_zxKFU4ul';

let serverProcess = null;
let mainWindow = null;
let splashWindow = null;
let offlineStack = null;
let driveAgent = null;let driveShell=null;
let driveTray = null;
let driveInBackground = false;
let driveStatus = { state: 'paused', pending: 0, blocked: 0, conflicts: 0 };

// Les étapes réelles du démarrage, dans leur ordre d'exécution — reprises
// telles quelles par electron/splash.html, qui n'en connaît que la liste
// envoyée via IPC (jamais codée en dur côté renderer, pour que ce fichier
// reste la seule source de vérité sur ce qui existe). reportStep() est
// passé tel quel à electron/pgBootstrap.cjs, dont les étapes 'db' et
// 'schema' viennent — main.cjs ne fait qu'y ajouter les siennes ('launcher',
// 'locate', 'open') et clôt lui-même 'app-server' une fois SON serveur (pas
// seulement PostgREST) passé le contrôle de santé.
const SPLASH_STEPS = [
  { id: 'launcher', label: 'Démarrage du lanceur' },
  { id: 'locate', label: 'Localisation du serveur applicatif' },
  { id: 'db', label: 'Démarrage de la base de données locale' },
  { id: 'schema', label: 'Préparation de la base' },
  { id: 'app-server', label: 'Démarrage du serveur applicatif' },
  { id: 'open', label: "Ouverture de l'application" },
];
// Résolu une fois dans startServer() (electron/dataLocation.cjs) — gardé ici
// pour que le pont IPC ci-dessous puisse ouvrir le bon dossier sans jamais
// transmettre le chemin réel au renderer (qui ne fait que désigner LEQUEL
// des deux ouvrir, voir registerDataLocationIpc()).
let dataLocation = null;
let logStream = null;
let logFilePath = null;

// Launched from the Start Menu / a desktop shortcut, this app has no visible
// console — without this, any failure during startup (Postgres/PostgREST not
// coming up, etc.) is completely invisible. Every diagnostic message below
// goes through log() instead of console.* so it lands in a file the user can
// actually find and share.
function initLogging() {
  const logDir = path.join(app.getPath('userData'), 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  logFilePath = path.join(logDir, 'main.log');
  logStream = fs.createWriteStream(logFilePath, { flags: 'a' });
  return logFilePath;
}

function formatArg(a) {
  if (a instanceof Error) return a.stack || a.message;
  if (typeof a === 'object' && a !== null) {
    try { return JSON.stringify(a); } catch { return String(a); }
  }
  return String(a);
}

function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.map(formatArg).join(' ')}`;
  console.log(line);
  if (logStream) logStream.write(line + '\n');
}

function resolvePaths() {
  if (app.isPackaged) {
    const resourcesDir = process.resourcesPath;
    return {
      cwd: resourcesDir,
      serverEntry: path.join(resourcesDir, 'dist-server', 'server.cjs'),
    };
  }
  const repoRoot = path.join(__dirname, '..');
  return {
    cwd: repoRoot,
    serverEntry: path.join(repoRoot, 'dist-server', 'server.cjs'),
  };
}

function waitForServer(url, timeoutMs) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error("Le serveur local n'a pas démarré à temps."));
          return;
        }
        setTimeout(attempt, 300);
      });
    };
    attempt();
  });
}

// Bridges the spawned server process's server/ipcCrypto.ts requests to
// Electron's safeStorage (main-process-only API, DPAPI-backed on Windows —
// unreachable from the server process itself, which runs as a plain Node
// process via ELECTRON_RUN_AS_NODE). Ciphertext travels as base64 strings
// over the IPC channel (Buffers don't survive Node's structured-clone IPC
// serialization cleanly).
function handleIpcMessage(child, msg) {
  if (!msg || (msg.type !== 'safeStorage:encrypt' && msg.type !== 'safeStorage:decrypt')) return;
  try {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Le chiffrement sécurisé du système d'exploitation n'est pas disponible sur cette machine.");
    }
    let value;
    if (msg.type === 'safeStorage:encrypt') {
      value = safeStorage.encryptString(msg.value).toString('base64');
      child.send({ type: 'safeStorage:encrypt:result', requestId: msg.requestId, value });
    } else {
      value = safeStorage.decryptString(Buffer.from(msg.value, 'base64'));
      child.send({ type: 'safeStorage:decrypt:result', requestId: msg.requestId, value });
    }
  } catch (err) {
    const responseType = msg.type === 'safeStorage:encrypt' ? 'safeStorage:encrypt:result' : 'safeStorage:decrypt:result';
    child.send({ type: responseType, requestId: msg.requestId, error: err.message });
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Fait vivre l'écran de démarrage — voir SPLASH_STEPS ci-dessus et
 *  electron/splash.html. Sans effet une fois la fenêtre fermée (fin du
 *  démarrage) : les appelants n'ont pas à savoir si elle existe encore. */
function reportStep(id, status, detail) {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  splashWindow.webContents.send('splash:update', { id, status, detail: detail || null });
}

/** Ouvre l'écran de démarrage et attend qu'il ait fini de charger (donc que
 *  son pont IPC écoute) avant de renvoyer la main — sans cette attente, les
 *  tout premiers reportStep() de startServer() partiraient dans le vide. */
function createSplashWindow() {
  return new Promise((resolve) => {
    splashWindow = new BrowserWindow({
      width: 480,
      height: 640,
      resizable: false,
      frame: false,
      autoHideMenuBar: true,
      backgroundColor: '#f7f4fc',
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, 'splashPreload.cjs'),
      },
    });
    splashWindow.once('ready-to-show', () => splashWindow.show());
    splashWindow.on('closed', () => { splashWindow = null; });
    splashWindow.webContents.once('did-finish-load', () => {
      splashWindow.webContents.send('splash:init', {
        appName: 'ArchiOffice',
        tagline: "Gestion de cabinet d'architecture",
        steps: SPLASH_STEPS,
      });
      reportStep('launcher', 'done');
      reportStep('locate', 'active');
      resolve();
    });
    splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  });
}

async function startServer() {
  const { cwd, serverEntry } = resolvePaths();
  reportStep('locate', 'done');
  const resourcesDir = app.isPackaged ? process.resourcesPath : null;

  // Emplacement de la base et des documents — voir electron/dataLocation.cjs.
  // Posé une seule fois (au tout premier lancement) puis relu tel quel à
  // chaque démarrage suivant ; un poste déjà installé avant l'existence de
  // ce choix continue sur son emplacement historique sans jamais se voir
  // reposer la question.
  dataLocation = await resolveDataLocation(app, log);
  const { dbDataDir, storageDataDir } = dataLocation;

  log('Démarrage de la pile de données locale (Postgres + PostgREST)...');
  offlineStack = await startOfflineDataStack(dbDataDir, log, resourcesDir, reportStep);
  log('Pile de données locale prête, lancement du serveur applicatif...');

  serverProcess = spawn(process.execPath, [serverEntry], {
    cwd,
    env: {
      ...process.env,
      PORT,
      NODE_ENV: 'production',
      ELECTRON_RUN_AS_NODE: '1',
      OFFLINE_MODE: 'true',
      OFFLINE_DATA_DIR: dbDataDir,
      OFFLINE_STORAGE_DIR: storageDataDir,
      OFFLINE_POSTGREST_URL: offlineStack.postgrestUrl,
      OFFLINE_PG_URL: offlineStack.pgUrl,
      SUPABASE_URL: `http://127.0.0.1:${PORT}`,
      SUPABASE_SERVICE_ROLE_KEY: crypto.randomBytes(24).toString('hex'),
      CLOUD_SUPABASE_URL,
      CLOUD_SUPABASE_ANON_KEY,
    },
    // 'ipc' gives the spawned process process.send()/process.on('message')
    // to reach safeStorage (main-process-only, see the message handler
    // below) — needed to encrypt the cloud-link refresh token before it's
    // ever written to disk (server/ipcCrypto.ts, server/cloudLinkState.ts).
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  serverProcess.stdout.on('data', (d) => log('[server]', d.toString().trim()));
  serverProcess.stderr.on('data', (d) => log('[server:err]', d.toString().trim()));
  serverProcess.on('exit', (code) => {
    if (code !== 0 && code !== null) {
      log(`Le serveur local s'est arrêté de façon inattendue (code ${code}).`);
    }
  });
  serverProcess.on('error', (err) => log('Échec du lancement du serveur local :', err));
  serverProcess.on('message', (msg) => handleIpcMessage(serverProcess, msg));

  // Generous timeout: first launch also initialises the local Postgres and
  // applies the schema (see pgBootstrap.cjs), which takes longer than a warm start.
  try {
    await waitForServer(HEALTH_URL, 90000);
  } catch (err) {
    reportStep('app-server', 'error', err.message);
    throw err;
  }
  reportStep('app-server', 'done', 'Serveur applicatif prêt');
  log('Serveur applicatif prêt.');
}

// ── Notifications système ───────────────────────────────────────────────────
// Le Web Push de la PWA ne fonctionne pas ici (voir electron/preload.cjs) :
// c'est le renderer qui interroge /api/notifications/pending et demande
// l'affichage par ce canal. Le processus principal ne fait donc que traduire
// une charge utile en notification native — il ne décide de rien.
function registerNotificationIpc() {
  ipcMain.handle('desktop:notify', (_event, payload) => {
    if (!Notification.isSupported()) return false;
    const title = String(payload?.title || 'ArchiOffice').slice(0, 120);
    const body = String(payload?.body || '').slice(0, 400);
    // La route est rejouée telle quelle dans la fenêtre : on n'accepte qu'un
    // chemin relatif, jamais une URL absolue qui ferait sortir l'application
    // de son propre serveur local.
    const rawUrl = typeof payload?.url === 'string' ? payload.url : '/notifications';
    const url = rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/notifications';

    const notification = new Notification({ title, body });
    notification.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
      mainWindow.webContents.send('desktop:notification-click', url);
    });
    notification.show();
    return true;
  });

  ipcMain.handle('desktop:badge', (_event, count) => {
    const value = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
    // macOS et Linux (Unity) seulement : sur Windows la pastille passe par une
    // icône de superposition qu'il faudrait dessiner, hors sujet ici. L'appel
    // est simplement sans effet ailleurs.
    try {
      app.setBadgeCount(value);
    } catch {
      /* environnement de bureau sans pastille */
    }
    return true;
  });
}

// Emplacement des données — voir electron/dataLocation.cjs. Le renderer ne
// reçoit les chemins réels que pour AFFICHAGE (Réglages) ; l'ouverture du
// dossier, elle, passe par 'kind' plutôt que par un chemin fourni par le
// renderer, pour ne jamais ouvrir un chemin arbitraire à sa demande.
function registerDataLocationIpc() {
  ipcMain.handle('desktop:get-data-location', () => {
    return dataLocation || { dbDataDir: null, storageDataDir: null };
  });

  // Bouton "Quitter" de l'écran de démarrage en cas d'échec fatal (voir
  // electron/splash.html) : la seule fenêtre ouverte à ce moment-là n'a ni
  // barre de titre ni menu, donc aucune croix système pour fermer l'appli.
  ipcMain.handle('splash:quit', () => {
    app.quit();
  });

  ipcMain.handle('desktop:open-data-folder', (_event, kind) => {
    if (!dataLocation) return false;
    const dir = kind === 'storage' ? dataLocation.storageDataDir : dataLocation.dbDataDir;
    if (!dir) return false;
    shell.openPath(dir).catch((err) => log('[dataLocation] Échec ouverture dossier :', err));
    return true;
  });

  // Fichiers du cabinet : le renderer désigne un fichier par sa clé de stockage
  // ({ bucket, path }, vérifiée côté serveur) et jamais par un chemin de disque. Le
  // chemin réel est reconstruit ici, sous le dossier de stockage que seul ce
  // processus connaît (voir electron/fileAccess.cjs).
  ipcMain.handle('desktop:reveal-file', (_event, ref) => {
    const file = dataLocation && resolveStorageFile(dataLocation.storageDataDir, ref && ref.bucket, ref && ref.path);
    if (!file) return false;
    shell.showItemInFolder(file); // sélectionne le fichier, ne lance rien
    return true;
  });

  // 'ok' | 'introuvable' | 'type_non_ouvrable' | 'echec'. Un type qui pourrait lancer
  // un programme n'est jamais ouvert : il reste consultable par « Afficher dans
  // l'Explorateur ».
  ipcMain.handle('desktop:open-file', async (_event, ref) => {
    const file = dataLocation && resolveStorageFile(dataLocation.storageDataDir, ref && ref.bucket, ref && ref.path);
    if (!file) return 'introuvable';
    if (!isSafeToOpen(file)) return 'type_non_ouvrable';
    try {
      const error = await shell.openPath(file);
      if (error) {
        log('[fileAccess] Échec ouverture fichier :', error);
        return 'echec';
      }
      return 'ok';
    } catch (err) {
      log('[fileAccess] Échec ouverture fichier :', err);
      return 'echec';
    }
  });
}

// Le coffre reste dans le serveur local ; le worker ne reçoit des jetons que par IPC.
let windowsDrivePreview = null;
let windowsShellCatalog = null;
function startDriveAgent() {
  if (!['win32', 'darwin'].includes(process.platform) || !driveTrust.cloudOrigin || !Object.keys(driveTrust.publicKeys).length) return;
  const { cwd } = resolvePaths();
  driveAgent = createDriveAgent({
    spawn, executable: process.execPath, entry: path.join(cwd, 'dist-server', 'drive-agent.cjs'),
    root: path.join(app.getPath('userData'), 'drive-transfers'), origin: driveTrust.cloudOrigin,
    getServer: () => serverProcess,
    onStatus: (status) => {
      driveStatus = { ...driveStatus, ...status };
      const { state } = status;
      driveInBackground = driveInBackground || (state === 'running' && !!driveTray);
      if (driveTray && !driveTray.isDestroyed()) driveTray.setToolTip(state === 'running' ? 'ArchiOffice Drive : actif' : 'ArchiOffice Drive : en pause');
    },
  });
  // Le contrôle Quitter reste disponible quand aucune fenêtre n'est ouverte.
  try {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'drive-tray.png')).resize({ width: 18, height: 18 });
    driveTray = new Tray(icon);
    const open = () => {
      if (!mainWindow || mainWindow.isDestroyed()) { void showMainWindow(); return; }
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show(); mainWindow.focus();
    };
    driveTray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Ouvrir ArchiOffice', click: open },
      { type: 'separator' }, { label: 'Quitter ArchiOffice et arrêter Drive', click: () => app.quit() },
    ]));
    driveTray.on('double-click', open);
  } catch { log('[drive] Zone de notification indisponible : maintien en arrière-plan désactivé.'); }
  driveAgent.start();
  const trustedDriveSender = (event) => event.sender === mainWindow?.webContents
    && event.senderFrame === mainWindow?.webContents.mainFrame
    && new URL(event.senderFrame?.url || '').origin === `http://127.0.0.1:${PORT}`;
  const nativeExecutable=app.isPackaged?path.join(cwd,'drive-windows','archioffice-drive-cfapi.exe'):path.join(cwd,'native','windows-drive','build','Release','archioffice-drive-cfapi.exe');
  windowsDrivePreview=createWindowsMultiDrive({spawn,agent:driveAgent,vault:()=>requestVault(serverProcess),
    root:path.join(app.getPath('userData'),'drive-windows-preview'),cacheRoot:path.join(app.getPath('userData'),'drive-transfers'),executable:nativeExecutable,shell,
    // Activé par défaut sur Windows dès que l'exécutable natif est livré ; la
    // variable à « 0 » le coupe (diagnostic). Le droit Drive (abonnement payant
    // vérifié en ligne) reste exigé en amont par l'écran Documents.
    stateFile:path.join(app.getPath('userData'),'drive-windows.json'),
    namespaceRoot:path.join(app.getPath('userData'),'drive-windows-namespaces'),
    login:(enabled)=>{if(process.platform==='win32')app.setLoginItemSettings({openAtLogin:enabled});},
    enabled:()=>process.platform==='win32'&&process.env.ARCHIOFFICE_DRIVE_WINDOWS_PREVIEW!=='0'&&fs.existsSync(nativeExecutable)});
  windowsDrivePreview.resume();
  if(process.platform==='win32') {
    windowsShellCatalog=createWindowsShellCatalog({drive:windowsDrivePreview,agent:driveAgent,vault:()=>requestVault(serverProcess),
      namespaceRoot:path.join(app.getPath('userData'),'drive-windows-namespaces'),cacheRoot:path.join(app.getPath('userData'),'drive-shell-metadata')});
    windowsShellCatalog.start();
  }
  const shellControl=app.isPackaged?path.join(cwd,'drive-shell','archioffice-shell-control.exe'):path.join(cwd,'native','windows-shell','build','Release','archioffice-shell-control.exe');
  const runShell=(args)=>new Promise((resolve,reject)=>{const child=spawn(shellControl,args,{windowsHide:true,stdio:'ignore'});const timer=setTimeout(()=>{child.kill();reject(new Error('Shell control timeout'));},10000);child.once('error',error=>{clearTimeout(timer);reject(error);});child.once('exit',code=>{clearTimeout(timer);code===0?resolve():reject(new Error('Shell control failed'));});});
  if(process.platform==='win32'&&fs.existsSync(shellControl)) {
    const projection=createShellProjection({invalidateMetadata:id=>windowsShellCatalog.invalidate(id),renderPreview:createShellPreviewRenderer({spawn,executable:path.join(path.dirname(shellControl),'archioffice-shell-preview.exe'),root:path.join(app.getPath('userData'),'drive-previews')}),businessCatalog:(identity,snapshot)=>windowsShellCatalog.business(identity,snapshot),drive:windowsDrivePreview,agent:driveAgent,vault:()=>requestVault(serverProcess),root:path.join(app.getPath('userData'),'drive-windows-preview'),shell,
      openDocument:createShellDocumentOpener({getWindow:()=>mainWindow,showWindow:showMainWindow,origin:`http://127.0.0.1:${PORT}`})});
    const pipe=createShellPipe({projection});const holder={pipe,address:null,control:runShell,ready:false};driveShell=holder;
    void pipe.start().then(async endpoint=>{holder.address=endpoint.address;await runShell(['--runtime',endpoint.address,endpoint.token]);if(driveShell===holder)holder.ready=true;else {pipe.stop();await runShell(['--clear-runtime',endpoint.address]);}}).catch(()=>{pipe.stop();if(driveShell===holder)driveShell=null;log('[drive] Extension Explorer indisponible.');});
  }
  ipcMain.handle('desktop:drive-shell-open',async(event)=>{if(!trustedDriveSender(event))throw new Error('Accès refusé');try{if(!driveShell?.ready)throw new Error('Shell unavailable');await driveShell.control(['--open']);return {status:'opened'};}catch{return {status:'error'};}});

  ipcMain.handle('desktop:drive-windows-activate',async(event)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');return windowsDrivePreview.activate();
  });
  ipcMain.handle('desktop:drive-windows-enable-editing',async(event,projectId)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');return windowsDrivePreview.enableEditing(projectId);
  });
  ipcMain.handle('desktop:drive-windows-check-catalog',async(event,projectId)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');return windowsDrivePreview.checkCatalog(projectId);
  });
  ipcMain.handle('desktop:drive-windows-refresh-catalog',async(event,projectId,token)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');return windowsDrivePreview.refreshCatalog(projectId,token);
  });
  ipcMain.handle('desktop:drive-windows-previous',async(event,projectId)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');return windowsDrivePreview.openPrevious(projectId);
  });
  ipcMain.handle('desktop:drive-windows-remove',async(event,projectId)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');return windowsDrivePreview.remove(projectId);
  });
  ipcMain.handle('desktop:drive-windows-open',async(event)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');return windowsDrivePreview.open();
  });
  ipcMain.handle('desktop:drive-windows-status',async(event)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');const state=await windowsDrivePreview.getStatus();return {...state,appVersion:app.getVersion(),shellAvailable:!!driveShell?.ready,unavailableReason:process.platform!=='win32'?'platform':process.env.ARCHIOFFICE_DRIVE_WINDOWS_PREVIEW==='0'?'disabled':!fs.existsSync(nativeExecutable)?'native_missing':null};
  });
  ipcMain.handle('desktop:drive-windows-start',async(event,projectId)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');
    try{return await windowsDrivePreview.start(projectId);}catch{return {status:'error'};}
  });
  ipcMain.handle('desktop:drive-windows-stop',async(event)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');await windowsDrivePreview.disconnect();return {status:'stopped'};
  });
  ipcMain.handle('desktop:drive-working-open', async (event, nodeId) => {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');
    return openDriveWorking({agent:driveAgent,vault:()=>requestVault(serverProcess),
      root:path.join(app.getPath('userData'),'drive-transfers'),nodeId,shell});
  });
  ipcMain.handle('desktop:drive-working-upload', async (event, nodeId) => {
    if(!trustedDriveSender(event)||typeof nodeId!=='string'||!/^doc:[a-zA-Z0-9_-]{1,200}$/.test(nodeId))throw new Error('Accès refusé');
    try {
      const result=await driveAgent.working('upload',nodeId);
      return {status:result?.pending?'pending':result?.queued?'queued':'unchanged'};
    } catch(e) {return {status:e.code==='WORKING_UPLOAD_CONFLICT'?'conflict':'error'};}
  });
  ipcMain.handle('desktop:drive-check-remote',async(event,nodeId)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');return remoteDriveVersion({agent:driveAgent,nodeId});
  });
  ipcMain.handle('desktop:drive-refresh-working',async(event,nodeId)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');return remoteDriveVersion({agent:driveAgent,nodeId,refresh:true});
  });
  ipcMain.handle('desktop:drive-restart-working',async(event,nodeId)=> {
    if(!trustedDriveSender(event)||typeof nodeId!=='string'||!/^doc:[a-zA-Z0-9_-]{1,200}$/.test(nodeId))throw new Error('Accès refusé');
    try {await driveAgent.working('restart',nodeId);return {status:'restarted'};}catch{return {status:'error'};}
  });
  ipcMain.handle('desktop:drive-reveal-copies',async(event,nodeId)=> {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');
    return revealDriveCopies({vault:()=>requestVault(serverProcess),root:path.join(app.getPath('userData'),'drive-transfers'),nodeId,shell});
  });
  ipcMain.handle('desktop:drive-preserve-conflict', async (event,nodeId) => {
    if(!trustedDriveSender(event)||typeof nodeId!=='string'||!/^doc:[a-zA-Z0-9_-]{1,200}$/.test(nodeId))throw new Error('Accès refusé');
    try {const result=await driveAgent.working('preserve',nodeId);return {status:result?.alreadyDone?'preserved':'preserve_queued'};}
    catch {return {status:'error'};}
  });
  ipcMain.handle('desktop:drive-document-statuses', async (event, nodeIds) => {
    if(!trustedDriveSender(event))throw new Error('Accès refusé');
    return driveDocumentStatuses({agent:driveAgent,vault:()=>requestVault(serverProcess),nodeIds});
  });
  ipcMain.handle('desktop:drive-retry', (event) => {
    if (event.sender !== mainWindow?.webContents || new URL(event.senderFrame?.url || '').origin !== `http://127.0.0.1:${PORT}`) throw new Error('Accès refusé');
    return driveAgent.retryBlocked();
  });
  ipcMain.handle('desktop:drive-status', (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Accès refusé');
    return driveStatus;
  });
  ipcMain.handle('desktop:drive-enqueue', async (event) => {
    // Aucun chemin, cabinet ou jeton fourni par le renderer n'est accepté.
    if (event.sender !== mainWindow?.webContents || new URL(event.senderFrame?.url || '').origin !== `http://127.0.0.1:${PORT}`) throw new Error('Accès refusé');
    const picked = await dialog.showOpenDialog(mainWindow, { title: 'Envoyer vers À classer dans ArchiOffice Drive', properties: ['openFile'] });
    if (picked.canceled || !picked.filePaths[0]) return { queued: false };
    return driveAgent.enqueue(picked.filePaths[0]);
  });
}

// ── Mise à jour automatique ─────────────────────────────────────────────────
// GitHub Releases as the feed (electron-builder.yml's `publish` block) — the
// repo is public, so no token is needed to check/download from a packaged
// build. Runs only when packaged: an unpackaged dev run has no app.asar to
// replace and electron-updater errors out immediately trying anyway. Never
// blocks startup — this app is offline-first by design (see pgBootstrap.cjs),
// so a user with no network right now, or ever, must still get a fully
// working app; a failed/absent update check is silent past the log line.
function initAutoUpdate() {
  if (!app.isPackaged) return;

  autoUpdater.logger = { info: (...a) => log('[update]', ...a), warn: (...a) => log('[update:warn]', ...a), error: (...a) => log('[update:err]', ...a), debug: () => {} };
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('error', (err) => {
    // Covers "no network" as much as anything else — not worth surfacing to
    // the user, who did nothing wrong and has a working app regardless.
    log('[update] Vérification de mise à jour impossible :', err?.message || err);
  });

  autoUpdater.on('update-downloaded', async (info) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'info',
      title: 'Mise à jour disponible',
      message: `Une nouvelle version d'ArchiOffice (${info.version}) a été téléchargée.`,
      detail: "Redémarrer maintenant pour l'installer, ou plus tard au prochain lancement de l'application." + AUTH_NOTICE_UPDATE_SUFFIX,
      buttons: ['Redémarrer maintenant', 'Plus tard'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      // isSilent=false (show the NSIS UI briefly — consistent with the
      // installer users already saw on first install) ; isForceRunAfter=true
      // (relaunch straight into the app instead of leaving it closed).
      autoUpdater.quitAndInstall(false, true);
    }
  });

  // Fires once at launch; autoUpdater has no built-in periodic re-check, but
  // a desktop app relaunches often enough (unlike a server process) that a
  // per-launch check is enough — no need for the interval/visibility-change
  // machinery UpdateBanner.tsx needs for the web PWA's long-lived tabs.
  autoUpdater.checkForUpdates().catch((err) => log('[update] checkForUpdates a échoué :', err?.message || err));
}

// Appelé une fois startServer() résolu avec succès : crée la vraie fenêtre,
// attend qu'elle ait effectivement chargé l'application (pas seulement
// qu'elle existe) avant de faire disparaître l'écran de démarrage — sans
// quoi l'utilisateur verrait une fenêtre blanche apparaître derrière le
// splash pendant la bascule.
async function showMainWindow() {
  reportStep('open', 'active', "Chargement de l'interface…");
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    autoHideMenuBar: false,
    title: 'ArchiOffice Client',
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  // The loaded page's <title> ("ArchiOffice - Architectural Office
  // Management", shared with the cloud web build's browser tab) would
  // otherwise overwrite this window's title after every navigation.
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault();
  });

  await mainWindow.loadURL(`http://127.0.0.1:${PORT}`);
  reportStep('open', 'done');
  // Un court délai pour que la dernière coche ait le temps de s'animer
  // avant que l'écran ne disparaisse — sans lui, "done" et la fermeture
  // seraient simultanés et l'animation n'aurait jamais le temps de se voir.
  await sleep(350);
  mainWindow.show();
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.close();
  // Installation ou mise à jour : prévient une fois que les authentifications sont à refaire (issue #768).
  // Sans await : la boîte de dialogue ne doit pas retarder la fin du démarrage, et la fonction ne lève jamais.
  void showAuthNoticeOnce({ dialog, win: mainWindow, userDataDir: app.getPath('userData'), log });
}

let serverStartPromise = null;

app.whenReady().then(async () => {
  if (!primaryInstance) return;
  initLogging();
  log('ArchiOffice démarre — journal :', logFilePath);
  registerNotificationIpc();
  registerDataLocationIpc();
  // Construit avant la fenêtre principale : mainWindow/logFilePath n'existent
  // pas encore, d'où les accesseurs plutôt que des valeurs figées. Sans effet
  // sur splashWindow (frame: false, aucune barre de menu possible).
  Menu.setApplicationMenu(createAppMenu({
    getMainWindow: () => mainWindow,
    getLogFilePath: () => logFilePath,
    log,
  }));
  await createSplashWindow();

  serverStartPromise = startServer()
    .then(async () => { await showMainWindow(); startDriveAgent(); })
    .catch((err) => {
      log('Échec du démarrage :', err);
      // L'étape en cause s'est déjà marquée 'error' à l'endroit précis de la
      // panne (voir startServer() et electron/pgBootstrap.cjs) — l'écran de
      // démarrage reste donc affiché, avec cette étape mise en évidence ; ce
      // bandeau n'ajoute que le chemin du journal et un moyen de quitter,
      // puisqu'aucune fenêtre classique (avec sa propre croix système)
      // n'est jamais ouverte dans ce cas.
      if (splashWindow && !splashWindow.isDestroyed()) {
        splashWindow.webContents.send('splash:fatal', { message: err.message, logPath: logFilePath });
      }
    });

  initAutoUpdate();

  app.on('activate', () => {
    // Démarrage déjà réussi une fois (offlineStack existe) et plus aucune
    // fenêtre ouverte : réouvre directement l'application, sans repasser par
    // l'écran de démarrage — le serveur tourne déjà.
    if (BrowserWindow.getAllWindows().length === 0 && offlineStack) {
      showMainWindow().catch((err) => log('Échec de réouverture :', err));
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !driveInBackground) app.quit();
});

app.on('before-quit', () => {
  void windowsShellCatalog?.stop();
  const oldShell=driveShell;driveShell=null;oldShell?.pipe.stop();if(oldShell?.address)void oldShell.control(['--clear-runtime',oldShell.address]).catch(()=>{});
  windowsDrivePreview?.shutdown();
  driveAgent?.stop();
  if (driveTray && !driveTray.isDestroyed()) driveTray.destroy();
  driveTray = null;
  if (serverProcess) serverProcess.kill();
  if (offlineStack) offlineStack.stop().catch(() => {});
});

app.on('second-instance', () => {
  if (mainWindow && !mainWindow.isDestroyed()) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.show(); mainWindow.focus(); }
  else if (offlineStack) { void showMainWindow(); }
});
