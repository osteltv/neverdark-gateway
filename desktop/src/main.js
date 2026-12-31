'use strict';

// Neverdark Gateway — Windows desktop application.
//
// This process owns the application window and the gateway behind it: it starts
// the bundled gateway without a console window, waits until it answers, shows the
// interface in its own window, restarts the gateway if it dies and stops it when
// the application closes. There is no browser, no terminal and no manual step.

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, dialog, session, shell } = require('electron');
const { Gateway } = require('./gateway.js');

const APP_NAME = 'Neverdark Gateway';
const APP_ID = 'com.neverdark.gateway';
const PROJECT_URL = 'https://github.com/osteltv/neverdark-gateway';
const MAX_RESTARTS = 3;
const STABLE_UPTIME_MS = 60_000;

app.setName(APP_NAME);
// Taskbar identity and notifications group under this id, not under Electron's.
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

const appRoot = path.join(__dirname, '..');
const payloadDir = app.isPackaged ? path.join(process.resourcesPath, 'payload') : path.join(appRoot, 'payload');
const userDataDir = path.join(app.getPath('appData'), APP_NAME);
const dataDir = path.join(userDataDir, 'data');
const logFile = path.join(userDataDir, 'logs', 'gateway.log');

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
    if (window) window.show();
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

  return window.loadFile(path.join(__dirname, 'splash.html'));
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
function buildMenu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'File',
        submenu: [
          // Closes the application's own window rather than whichever window the
          // desktop happens to consider focused, so it works the same on every
          // window manager; the window closing is what stops the gateway.
          {
            label: 'Close window',
            accelerator: 'CmdOrCtrl+W',
            click: () => {
              if (window) window.close();
            },
          },
          { type: 'separator' },
          { label: 'Open data folder', click: () => shell.openPath(dataDir) },
          { label: 'Open log folder', click: () => shell.openPath(path.dirname(logFile)) },
          { type: 'separator' },
          { label: 'Exit', role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { label: 'Undo', role: 'undo' },
          { label: 'Redo', role: 'redo' },
          { type: 'separator' },
          { label: 'Cut', role: 'cut' },
          { label: 'Copy', role: 'copy' },
          { label: 'Paste', role: 'paste' },
          { label: 'Select all', role: 'selectAll' },
        ],
      },
      {
        label: 'View',
        submenu: [
          { label: 'Reload', role: 'reload' },
          ...(app.isPackaged ? [] : [{ label: 'Toggle developer tools', role: 'toggleDevTools' }]),
          { type: 'separator' },
          { label: 'Reset zoom', role: 'resetZoom' },
          { label: 'Zoom in', role: 'zoomIn' },
          { label: 'Zoom out', role: 'zoomOut' },
          { type: 'separator' },
          { label: 'Toggle fullscreen', role: 'togglefullscreen' },
        ],
      },
      {
        label: 'Help',
        submenu: [
          { label: `About ${APP_NAME}`, click: showAbout },
          { label: 'Open project page', click: () => shell.openExternal(PROJECT_URL) },
        ],
      },
    ]),
  );
}

function showAbout() {
  dialog.showMessageBox({
    type: 'info',
    title: `About ${APP_NAME}`,
    message: `${APP_NAME} ${app.getVersion()}`,
    detail: [
      'A local-first AI gateway. Everything runs on this computer.',
      '',
      `Gateway: ${gateway && gateway.url ? gateway.url : 'not running'}`,
      `Data: ${dataDir}`,
      `Logs: ${logFile}`,
    ].join('\n'),
    buttons: ['Close'],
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

  gateway = new Gateway({ ...paths, dataDir, logFile, onUnexpectedExit: onGatewayCrash });
  const url = await gateway.start();
  if (window) await window.loadURL(url);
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
    title: `${APP_NAME} could not start`,
    message: error.message,
    detail: [error.detail, error.logLines && error.logLines.length ? `Recent gateway output:\n${error.logLines.join('\n')}` : '']
      .filter(Boolean)
      .join('\n\n'),
    buttons: ['Try again', 'Open log folder', 'Exit'],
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
        title: `${APP_NAME} stopped`,
        message: 'The gateway keeps stopping.',
        detail: `It stopped ${MAX_RESTARTS} times in a row. The last exit code was ${info.code}. See the log folder for details.`,
        buttons: ['Try again', 'Open log folder', 'Exit'],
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
  window.loadFile(path.join(__dirname, 'splash.html'));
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

    buildMenu();
    await createWindow();
    await boot();
  });
}
