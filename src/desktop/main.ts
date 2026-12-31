// Electron shell: runs the gateway in-process (or attaches to one already running)
// and shows the same UI, signed in with a one-time code.
import { join } from 'node:path';
import { BrowserWindow, Menu, app, dialog, shell } from 'electron';
import { type Runtime, gatewayUrl, refreshWiring } from '../core/agents/wire.ts';
import { Gateway } from '../core/gateway.ts';
import { startServer } from '../core/server/http.ts';

async function main() {
  if (!app.requestSingleInstanceLock()) return app.quit();
  await app.whenReady();
  Menu.setApplicationMenu(null);

  // Unpackaged, this bundle sits in dist/ next to the CLI and UI.
  const cliDir = app.isPackaged ? join(process.resourcesPath, 'cli') : __dirname;
  const runtime: Runtime = { command: process.execPath, cliPath: join(cliDir, 'cli.js'), env: { ELECTRON_RUN_AS_NODE: '1' } };
  const gw = new Gateway();
  gw.adminToken();

  let url: string;
  let code: string;
  let owned: Awaited<ReturnType<typeof startServer>> | undefined;
  const running = await fetch(`${gatewayUrl(gw)}/health`, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false);
  if (running) {
    url = gatewayUrl(gw);
    const res = await fetch(`${url}/api/login-code`, { method: 'POST', headers: { authorization: `Bearer ${gw.adminToken()}` } });
    code = ((await res.json()) as { code: string }).code;
  } else {
    owned = await startServer(gw, { runtime, uiDir: join(cliDir, 'ui') });
    url = owned.url;
    code = owned.loginCode();
    refreshWiring(gw, runtime);
  }

  const window = new BrowserWindow({
    width: 1280, height: 820, minWidth: 420, title: 'Neverdark Gateway', backgroundColor: '#0e1116',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const origin = new URL(url).origin;
  window.webContents.on('will-navigate', (e, target) => {
    if (new URL(target).origin !== origin) e.preventDefault();
  });
  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith('https://')) void shell.openExternal(target);
    return { action: 'deny' };
  });
  app.on('second-instance', () => (window.restore(), window.focus()));

  let quitting = false;
  window.on('close', (e) => {
    if (quitting || !owned) return;
    const choice = dialog.showMessageBoxSync(window, {
      type: 'question', buttons: ['Minimise', 'Stop gateway and quit', 'Cancel'], defaultId: 0, cancelId: 2,
      message: 'Agents lose their connection if the gateway stops.',
    });
    if (choice !== 1) e.preventDefault();
    if (choice === 0) window.minimize();
  });
  app.on('before-quit', (e) => {
    if (quitting || !owned) return;
    e.preventDefault();
    quitting = true;
    void owned.close().then(() => gw.close()).finally(() => app.quit());
  });
  app.on('window-all-closed', () => app.quit());
  await window.loadURL(`${url}/#code=${code}`);
}

main().catch((e) => {
  dialog.showErrorBox('Neverdark Gateway could not start', e.message);
  app.exit(1);
});
