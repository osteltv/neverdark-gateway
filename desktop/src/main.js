'use strict';

// Neverdark Gateway — Windows desktop application.
//
// This process owns the application window and the gateway behind it: it starts
// the bundled gateway without a console window, waits until it answers, shows the
// interface in its own window, restarts the gateway if it dies and stops it when
// the application closes. There is no browser, no terminal and no manual step.

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { app, BrowserWindow, Menu, dialog, session, shell } = require('electron');
const { Gateway } = require('./gateway.js');

const APP_NAME = 'Neverdark Gateway';
const APP_ID = 'com.neverdark.gateway';
const PROJECT_URL = 'https://github.com/osteltv/neverdark-gateway';
const MAX_RESTARTS = 3;
const STABLE_UPTIME_MS = 60_000;

app.setName(APP_NAME);
const checkingInstall = app.isPackaged && process.argv.includes('--ndg-install-check');
if (checkingInstall) {
  const temp = fs.mkdtempSync(path.join(app.getPath('temp'), 'ndg-check-'));
  app.setPath('appData', temp);
  app.setPath('userData', temp);
  setTimeout(() => app.exit(1), 45000).unref();
}
// Taskbar identity and notifications group under this id, not under Electron's.
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

const appRoot = path.join(__dirname, '..');
const payloadDir = app.isPackaged ? path.join(process.resourcesPath, 'payload') : path.join(appRoot, 'payload');
const userDataDir = path.join(app.getPath('appData'), APP_NAME);
const dataDir = path.join(userDataDir, 'data');
const logFile = path.join(userDataDir, 'logs', 'gateway.log');
// Where the gateway keeps an installer it has downloaded and verified. Nothing
// outside this folder is ever launched as an update.
const updatesDir = path.join(dataDir, 'updates');

let window = null;
let gateway = null;
let restartCount = 0;
let starting = false;
let shuttingDown = false;

function runtimePaths() {
  const nodeBinary = process.platform === 'win32' ? 'node.exe' : 'node';
  return {
    nodeBinary: path.join(payloadDir, nodeBinary),
    serverEntry: path.join(payloadDir, 'app', 'server', 'index.mjs'),
    webDist: path.join(payloadDir, 'app', 'web', 'dist'),
  };
}

function createWindow() {
  const iconPath = path.join(appRoot, 'build-resources', 'icon.ico');
  window = new BrowserWindow({
    width: 1400,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#0c0c0e',
    title: APP_NAME,
    autoHideMenuBar: false,
    ...(fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });

  window.once('ready-to-show', () => {
    if (window && !checkingInstall) window.show();
  });
  window.on('closed', () => {
    window = null;
  });

  // The window is the application: links to the outside world open in the
  // user's browser, and the window itself never leaves the local gateway.
  window.webContents.on('will-navigate', (event, url) => {
    if (isGatewayUrl(url) || url.startsWith('file://')) return;
    event.preventDefault();
    openExternally(url);
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    openExternally(url);
    return { action: 'deny' };
  });
  // A renderer crash is recoverable: reload the interface, not the gateway.
  window.webContents.on('render-process-gone', () => {
    if (window && gateway && gateway.url) window.loadURL(gateway.url);
  });

  return showSplash();
}

function isGatewayUrl(url) {
  if (!gateway || !gateway.url) return false;
  try {
    return new URL(url).origin === new URL(gateway.url).origin;
  } catch {
    return false;
  }
}

function openExternally(url) {
  if (/^https?:\/\//i.test(url)) shell.openExternal(url);
}

/**
 * The native menu bar. Every entry does something real; there is no "New window"
 * because the application is deliberately one window over one gateway (the
 * single-instance lock brings the running window forward instead). Reload only
 * reloads the interface — the gateway is owned by the shell, never by the page —
 * and the developer tools are absent from a packaged build.
 */
const menus = require('./menu.json');
let language = 'en';
const nativeText = key => menus[language][key] || menus.en[key];
function showSplash() {
  return window.loadFile(path.join(__dirname, 'splash.html'), {
    query: { language, label: nativeText('Starting') },
  });
}
function buildMenu(locale = 'en') {
  language = Object.hasOwn(menus, locale) ? locale : 'en';
  const strings = Object.hasOwn(menus, locale) ? menus[locale] : menus.en;
  const menuText = key => strings[key] || menus.en[key];
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: menuText('File'),
        submenu: [
          // Closes the application's own window rather than whichever window the
          // desktop happens to consider focused, so it works the same on every
          // window manager; the window closing is what stops the gateway.
          {
            label: menuText('Close window'),
            accelerator: 'CmdOrCtrl+W',
            click: () => {
              if (window) window.close();
            },
          },
          { type: 'separator' },
          { label: menuText('Open data folder'), click: () => shell.openPath(dataDir) },
          { label: menuText('Open log folder'), click: () => shell.openPath(path.dirname(logFile)) },
          { type: 'separator' },
          { label: menuText('Exit'), role: 'quit' },
        ],
      },
      {
        label: menuText('Edit'),
        submenu: [
          { label: menuText('Undo'), role: 'undo' },
          { label: menuText('Redo'), role: 'redo' },
          { type: 'separator' },
          { label: menuText('Cut'), role: 'cut' },
          { label: menuText('Copy'), role: 'copy' },
          { label: menuText('Paste'), role: 'paste' },
          { label: menuText('Select all'), role: 'selectAll' },
        ],
      },
      {
        label: menuText('View'),
        submenu: [
          { label: menuText('Reload'), role: 'reload' },
          ...(app.isPackaged ? [] : [{ label: 'Toggle developer tools', role: 'toggleDevTools' }]),
          { type: 'separator' },
          { label: menuText('Reset zoom'), role: 'resetZoom' },
          { label: menuText('Zoom in'), role: 'zoomIn' },
          { label: menuText('Zoom out'), role: 'zoomOut' },
          { type: 'separator' },
          { label: menuText('Toggle fullscreen'), role: 'togglefullscreen' },
        ],
      },
      {
        label: menuText('Help'),
        submenu: [
          { label: menuText('About') + ' ' + APP_NAME, click: showAbout },
          { label: menuText('Open project page'), click: () => shell.openExternal(PROJECT_URL) },
        ],
      },
    ]),
  );
}

function showAbout() {
  dialog.showMessageBox({
    type: 'info',
    title: nativeText('About') + ' · ' + APP_NAME,
    message: `${APP_NAME} ${app.getVersion()}`,
    detail: [
      gateway?.url || '—',
      nativeText('Data') + '\n' + dataDir,
      nativeText('Logs') + '\n' + logFile,
    ].join('\n\n'),
    buttons: [nativeText('Close')],
    noLink: true,
  });
}

/** Starts the gateway and puts its interface in the window. */
async function startGateway() {
  const paths = runtimePaths();
  for (const [label, file] of [
    ['gateway program', paths.nodeBinary],
    ['gateway server', paths.serverEntry],
    ['interface', path.join(paths.webDist, 'index.html')],
  ]) {
    if (!fs.existsSync(file)) {
      throw new Error(`The installed application is incomplete: the ${label} is missing (${file}). Reinstall Neverdark Gateway.`);
    }
  }

  // The staged public verification key, when this build ships one. It is a public
  // key: it lets the gateway verify a signed update manifest and nothing else.
  const keyFile = path.join(payloadDir, 'update-public-key.txt');
  gateway = new Gateway({
    ...paths,
    dataDir,
    logFile,
    onUnexpectedExit: onGatewayCrash,
    onUpdateInstall: installUpdate,
    extraEnv: {
      // Tells the gateway it is running inside this application, which is the
      // only place an update can be installed from.
      NDG_DESKTOP_SHELL: '1',
      ...require('./distribution.js').channelEnvironment(process.env, () => {
        const file = path.join(payloadDir, 'update-feed.txt');
        return fs.existsSync(file) ? fs.readFileSync(file,'utf8').trim() : '';
      }),
      ...(fs.existsSync(keyFile) ? { NDG_UPDATE_PUBLIC_KEY_FILE: keyFile } : {}),
    },
  });
  const url = await gateway.start();
  if (window) await window.loadURL(url);
}

/**
 * Runs the installer the gateway downloaded and verified.
 *
 * The request arrives over the private gateway IPC channel, so the path is checked again
 * here: only a `.exe` inside this installation's own updates folder is ever
 * launched. The application then closes itself — the installer needs its files
 * unlocked — and the installer's own finish page starts the new version, which
 * confirms the update on the next launch.
 */
async function installUpdate(installerPath) {
  const resolved = path.resolve(installerPath);
  const root = await fs.promises.realpath(updatesDir);
  const real = await fs.promises.realpath(resolved);
  if (path.dirname(real) !== root || path.extname(real).toLowerCase() !== '.exe' ||
      !(await fs.promises.lstat(resolved)).isFile()) return false;

  // Reject failed launches without tearing down the working application.
  const child = spawn(real, [], { detached: true, stdio: 'ignore', windowsHide: false });
  const started = await new Promise((resolve) => {
    let timer;
    const failed = () => { clearTimeout(timer); resolve(false); };
    child.once('error', failed);
    child.once('exit', failed);
    child.once('spawn', () => {
      timer = setTimeout(() => resolve(child.exitCode === null && child.signalCode === null), 500);
    });
  });
  if (!started) return false;
  child.unref();
  // Acknowledge before shutdown. The gateway finishes the pending HTTP request.
  setImmediate(() => void closeForUpdate());
  return true;
}

async function closeForUpdate() {
  // Close cleanly: the gateway stops through its stdin contract, so the database
  // is checkpointed and the installer finds its files unlocked.
  shuttingDown = true;
  try {
    if (gateway) await gateway.stop();
  } catch {
    /* the gateway is already gone; the installer waits for the executable to unlock */
  }
  app.quit();
}

async function boot() {
  if (starting) return;
  starting = true;
  try {
    await startGateway();
  } catch (error) {
    starting = false;
    await handleStartupFailure(error);
    return;
  }
  starting = false;
}

async function handleStartupFailure(error) {
  const { response } = await dialog.showMessageBox({
    type: 'error',
    title: APP_NAME + ' · ' + nativeText('Startup failed'),
    message: nativeText(error.reason || 'Startup failed'),
    detail: [error.context, nativeText('Logs'), logFile].filter(Boolean).join('\n'),
    buttons: ['Retry', 'Open log folder', 'Exit'].map(nativeText),
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  if (response === 0) return boot();
  if (response === 1) {
    await shell.openPath(path.dirname(logFile));
    return handleStartupFailure(error);
  }
  app.quit();
}

function onGatewayCrash(info) {
  if (shuttingDown) return;
  // A gateway that ran for a while before failing is not a crash loop.
  if (info.uptimeMs > STABLE_UPTIME_MS) restartCount = 0;
  restartCount += 1;

  if (restartCount > MAX_RESTARTS) {
    dialog
      .showMessageBox({
        type: 'error',
        title: APP_NAME,
        message: nativeText('Stopped repeatedly') + ' (×' + MAX_RESTARTS + ')',
        detail: [nativeText('Exit') + ' · ' + (info.code ?? '—'), nativeText('Logs'), logFile].join('\n'),
        buttons: ['Retry', 'Open log folder', 'Exit'].map(nativeText),
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      })
      .then(({ response }) => {
        if (response === 0) {
          restartCount = 0;
          restart();
        } else if (response === 1) {
          shell.openPath(path.dirname(logFile)).then(() => restartCount = 0);
        } else {
          app.quit();
        }
      });
    return;
  }

  setTimeout(restart, 500 * restartCount);
}

function restart() {
  if (shuttingDown || !window) return;
  showSplash();
  boot();
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  // Another copy owns the gateway and the window; that copy is brought forward.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });

  app.on('window-all-closed', () => app.quit());

  app.on('before-quit', async (event) => {
    if (shuttingDown) return;
    event.preventDefault();
    shuttingDown = true;
    try {
      if (gateway) await gateway.stop();
    } catch {
      /* the gateway is gone already */
    }
    app.quit();
  });

  // Last resort for a path that skipped the graceful stop above: the gateway must
  // never outlive the window. This is a hard end, so it stays last.
  app.on('will-quit', () => {
    if (gateway) gateway.killNow();
  });

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => app.quit());
  }

  app.whenReady().then(async () => {
    // The interface needs the clipboard for its copy buttons and nothing else.
    const allowed = new Set(['clipboard-sanitized-write', 'clipboard-write', 'fullscreen']);
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(allowed.has(permission)));
    session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));

    const cookies = session.defaultSession.cookies;
    const preference = { name: 'ndg-language', domain: '127.0.0.1' };
    const saved = await cookies.get(preference).catch(() => []);
    buildMenu(saved.find(entry => entry.path === '/')?.value);
    cookies.on('changed', (_event, cookie, cause, removed) => {
      if (cookie.name !== preference.name || cookie.domain !== preference.domain || cookie.path !== '/') return;
      if (removed && cause === 'overwrite') return;
      buildMenu(removed ? 'en' : cookie.value);
    });
    await createWindow();
    if (checkingInstall) {
      try {
        await startGateway();
        await window.webContents.executeJavaScript(
          "new Promise(resolve => { const t = setInterval(() => { if (document.querySelector('#root')?.childElementCount) { clearInterval(t); resolve(true); } }, 100); })"
        );
        shuttingDown = true;
        await gateway.stop();
        app.exit(42); // Only this explicit status certifies successful activation.
      } catch {
        if (gateway) gateway.killNow();
        app.exit(1);
      }
      return;
    }
    await boot();
  });
}
