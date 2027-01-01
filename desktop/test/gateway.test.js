'use strict';

// Lifecycle tests for the desktop shell's gateway supervisor.
//
// They run against desktop/test/fixtures/fake-gateway.js, which follows the same
// stdin contract as the real server, on a private port range so they never adopt
// a gateway running on this machine.
//
//   node --test desktop/test/

const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const { Gateway, GatewayError, pidAlive, probeHealth } = require('../src/gateway.js');

const FIRST = 18787;
const LAST = 18797;
const FIXTURE = path.join(__dirname, 'fixtures', 'fake-gateway.js');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await sleep(50);
  }
  return false;
}

function workspace(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ndg-desktop-'));
  return {
    dir,
    options: {
      nodeBinary: process.execPath,
      serverEntry: FIXTURE,
      webDist: dir,
      dataDir: dir,
      logFile: path.join(dir, 'gateway.log'),
      readyTimeoutMs: 15_000,
      firstPort: FIRST,
      lastPort: LAST,
      ...overrides,
    },
  };
}

/** Runs the fixture directly, the way a gateway left behind by a previous run would be. */
function spawnStandalone(port, env = {}) {
  return spawn(process.execPath, [FIXTURE], {
    env: { ...process.env, PORT: String(port), ...env },
    // The fixture watches stdin, so it needs a pipe rather than an ignored fd.
    stdio: ['pipe', 'ignore', 'ignore'],
    windowsHide: true,
  });
}

function occupy(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

test('starts the gateway, reports ready and leaves no process behind after stop', async () => {
  const { options } = workspace();
  const gateway = new Gateway(options);

  const url = await gateway.start();
  assert.equal(url, `http://127.0.0.1:${FIRST}`);
  assert.equal(gateway.adopted, false);
  assert.ok(await probeHealth(FIRST), 'the gateway answers on its port');

  const pid = gateway.child.pid;
  assert.ok(pidAlive(pid), 'the gateway process is running');
  assert.ok(fs.existsSync(gateway.pidFile), 'the running gateway is recorded on disk');

  await gateway.stop();

  assert.equal(pidAlive(pid), false, 'the gateway process is gone');
  assert.equal(fs.existsSync(gateway.pidFile), false, 'the record of the running gateway is removed');
  assert.equal(await probeHealth(FIRST), null, 'nothing answers on the port any more');
});

test('ends a gateway left behind by a previous run instead of starting a second one', async () => {
  const { dir, options } = workspace();
  const orphan = spawnStandalone(FIRST, { NDG_DESKTOP_INSTANCE: 'orphan' });
  try {
    assert.ok(await waitFor(() => probeHealth(FIRST)), 'the leftover gateway is serving');
    fs.writeFileSync(path.join(dir, 'desktop-gateway.pid'), JSON.stringify({ pid: orphan.pid, port: FIRST, instance: 'orphan' }));

    const gateway = new Gateway(options);
    await gateway.start();

    assert.equal(pidAlive(orphan.pid), false, 'the leftover gateway was ended');
    assert.equal(gateway.port, FIRST, 'the new gateway took the port it had freed');
    assert.ok(pidAlive(gateway.child.pid));

    await gateway.stop();
  } finally {
    if (pidAlive(orphan.pid)) process.kill(orphan.pid, 'SIGKILL');
  }
});

test('reports a gateway that dies during startup, with its own output', async () => {
  const { options } = workspace();
  process.env.FAKE_GATEWAY_MODE = 'crash';
  try {
    const gateway = new Gateway(options);
    await assert.rejects(
      () => gateway.start(),
      (error) => {
        assert.ok(error instanceof GatewayError);
        assert.match(error.message, /stopped while it was starting/);
        assert.match(error.logLines.join('\n'), /refusing to start/);
        return true;
      },
    );
  } finally {
    delete process.env.FAKE_GATEWAY_MODE;
  }
});

test('packaged startup ignores an unrelated listener and a stale PID record', async () => {
  const { options } = workspace({ extraEnv: { NDG_DESKTOP_SHELL: '1' } });
  const other = spawnStandalone(FIRST, { NDG_DESKTOP_INSTANCE: 'other' });
  const gateway = new Gateway(options);
  try {
    assert.ok(await waitFor(() => probeHealth(FIRST)));
    fs.writeFileSync(gateway.pidFile, JSON.stringify({ pid: other.pid, port: FIRST, instance: 'stale' }));
    await gateway.start();
    assert.equal(gateway.port, FIRST + 1);
    assert.equal(gateway.adopted, false);
    assert.ok(pidAlive(other.pid));
  } finally {
    await gateway.stop();
    if (other.exitCode === null && other.signalCode === null) {
      const exited = new Promise((resolve) => other.once('exit', resolve));
      other.kill();
      await exited;
    }
  }
});

test('reports every port being taken instead of starting half way', async () => {
  const { options } = workspace();
  const listeners = [];
  try {
    for (let port = FIRST; port <= LAST; port += 1) listeners.push(await occupy(port));
    const gateway = new Gateway(options);
    await assert.rejects(
      () => gateway.start(),
      (error) => {
        assert.ok(error instanceof GatewayError);
        assert.match(error.message, new RegExp(`Every local port from ${FIRST} to ${LAST} is in use`));
        assert.match(error.detail, /Close whatever is using them/);
        return true;
      },
    );
  } finally {
    for (const listener of listeners) listener.close();
  }
});

test('uses a gateway that is already running and leaves it alone when the application closes', async () => {
  const { options } = workspace();
  const running = spawnStandalone(FIRST);
  try {
    assert.ok(await waitFor(() => probeHealth(FIRST)));
    const gateway = new Gateway(options);
    const url = await gateway.start();

    assert.equal(url, `http://127.0.0.1:${FIRST}`);
    assert.equal(gateway.adopted, true, 'the running gateway is reused');
    assert.equal(gateway.child, null, 'no second gateway was started');

    await gateway.stop();
    assert.ok(pidAlive(running.pid), 'a gateway the application did not start is not killed');
  } finally {
    if (pidAlive(running.pid)) process.kill(running.pid, 'SIGKILL');
  }
});

test('tells the application when the gateway dies unexpectedly', async () => {
  const { options } = workspace();
  const gateway = new Gateway(options);
  const crash = new Promise((resolve) => {
    gateway.onUnexpectedExit = resolve;
  });

  await gateway.start();
  const pid = gateway.child.pid;
  process.kill(pid, 'SIGKILL');

  const info = await crash;
  // Killing by PID on Windows reports exit code 1 without a POSIX signal.
  assert.equal(info.code, process.platform === 'win32' ? 1 : null);
  assert.equal(info.signal, process.platform === 'win32' ? null : 'SIGKILL');
  assert.equal(typeof info.uptimeMs, 'number');
  assert.equal(fs.existsSync(gateway.pidFile), false, 'a gateway that died is not recorded as running');
});

test('asks the application to run an installer the gateway has verified', async () => {
  const { dir, options } = workspace();
  const installer = path.join(dir, 'updates', 'Neverdark-Gateway-Setup-0.2.3.exe');
  fs.mkdirSync(path.dirname(installer), { recursive: true });
  fs.writeFileSync(installer, 'installer');

  const requested = [];
  const gateway = new Gateway({
    ...options,
    // The fixture sends the IPC request the real gateway sends after it has
    // downloaded and verified an installer.
    extraEnv: { FAKE_GATEWAY_INSTALL: installer },
    onUpdateInstall: (installerPath) => { requested.push(installerPath); return true; },
  });
  try {
    await gateway.start();
    assert.ok(await waitFor(() => requested.length > 0), 'the application was asked to run the installer');
    assert.deepEqual(requested, [installer], 'the verified path is passed through unchanged');
    assert.equal(gateway.updateInstallPath, installer);
    assert.ok(await waitFor(() => gateway.recent.some(line => line.includes('launch confirmed: true'))));
    assert.match(gateway.recent.join('\n'), /NDG_UPDATE_INSTALL/);
  } finally {
    await gateway.stop();
  }
});

test('failed installer launch is reported while the current gateway stays alive', async () => {
  const { dir, options } = workspace();
  const gateway = new Gateway({
    ...options, extraEnv: { FAKE_GATEWAY_INSTALL: path.join(dir, 'missing.exe') },
    onUpdateInstall: async () => { throw new Error('launch failed'); },
  });
  try {
    await gateway.start();
    assert.ok(await waitFor(() => gateway.recent.some(line => line.includes('launch confirmed: false'))));
    assert.ok(await probeHealth(gateway.port));
  } finally {
    await gateway.stop();
  }
});

test('localized splash and recovery dialogs use all 44 catalogs', () => {
  const vm = require('node:vm');
  const menus = require('../src/menu.json');
  const catalog = require('../../web/src/i18n/catalog.json');
  const script = fs.readFileSync(require.resolve('../src/splash.js'), 'utf8');
  assert.equal(Object.keys(menus).length, 44);
  for (const [language, { messages }] of Object.entries(catalog)) {
    const strings = menus[language];
    for (const key of Object.keys(menus.en)) assert.ok(strings[key]?.trim(), language + ' ' + key);
    const p = {};
    const document = { documentElement: {}, querySelector: () => p };
    const search = new URLSearchParams({ language, label: strings.Starting }).toString();
    vm.runInNewContext(script, { document, location: { search }, URLSearchParams });
    assert.equal(p.textContent, messages.Starting + '…');
    assert.equal(document.documentElement.lang, language);
    assert.equal(document.documentElement.dir, ['ar', 'he', 'fa', 'ur'].includes(language) ? 'rtl' : 'ltr');
  }
});
