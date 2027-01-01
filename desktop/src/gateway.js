'use strict';

// Supervises the bundled gateway server as a child process.
//
// The desktop shell owns the gateway's whole lifecycle: it picks a port, starts
// the server with no console window, waits until it answers, restarts it after a
// crash and shuts it down when the application closes. Nothing here depends on
// Electron, so the lifecycle can be tested with plain Node.

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

const FIRST_PORT = 8787;
const LAST_PORT = 8797;
const DEFAULT_READY_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 5_000;
const RECENT_LOG_LINES = 60;

const { randomUUID } = require('node:crypto');

class GatewayError extends Error {
  constructor(message, { reason = 'Startup failed', context = '', detail = '', logLines = [] } = {}) {
    super(message);
    this.name = 'GatewayError';
    this.reason = reason;
    this.context = context;
    this.detail = detail;
    this.logLines = logLines;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks the gateway on `port` for its health; resolves to the payload or null. */
function probeHealth(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    let settled = false;
    const deadline = setTimeout(() => { done(null); request.destroy(); }, timeoutMs);
    const done = (value) => {
      if (!settled) {
        clearTimeout(deadline);
        settled = true;
        resolve(value);
      }
    };
    const request = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (response) => {
      response.on('close', () => done(null));
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
        if (body.length > 4096) request.destroy();
      });
      response.on('end', () => {
        if (response.statusCode !== 200) return done(null);
        try {
          const payload = JSON.parse(body);
          return done(payload && payload.ok === true ? payload : null);
        } catch {
          return done(null);
        }
      });
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => done(null));
  });
}

/** True when nothing is listening on 127.0.0.1:port. */
function portIsFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists but belongs to another user.
    return error.code === 'EPERM';
  }
}

/** Ends a process and its children; the gateway starts no grandchildren of its own. */
function terminateTree(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    return;
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    /* already gone */
  }
}

class Gateway {
  /**
   * @param {object} options
   * @param {string} options.nodeBinary   absolute path to the runtime that runs the server
   * @param {string} options.serverEntry  absolute path to the bundled server entry
   * @param {string} options.webDist      absolute path to the built UI
   * @param {string} options.dataDir      user data directory (database, master key)
   * @param {string} options.logFile      where the server's output is appended
   * @param {number} [options.readyTimeoutMs]
   * @param {(info: {code: number|null, signal: string|null, uptimeMs: number}) => void} [options.onUnexpectedExit]
   */
  constructor(options) {
    this.nodeBinary = options.nodeBinary;
    this.serverEntry = options.serverEntry;
    this.webDist = options.webDist;
    this.dataDir = options.dataDir;
    this.logFile = options.logFile;
    this.readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    this.onUnexpectedExit = options.onUnexpectedExit ?? null;
    // Called with the path of an installer the gateway has verified and wants
    // this application to run.
    this.onUpdateInstall = options.onUpdateInstall ?? null;
    // Environment this application adds for the gateway (it identifies itself as
    // the desktop shell and points at the staged update signing key).
    this.extraEnv = options.extraEnv ?? {};
    this.updateInstallPath = null;
    // The shipped application always uses the default range; the tests narrow it
    // so they never adopt a gateway that happens to be running on this machine.
    this.firstPort = options.firstPort ?? FIRST_PORT;
    this.lastPort = options.lastPort ?? LAST_PORT;

    this.pidFile = path.join(this.dataDir, 'desktop-gateway.pid');
    this.child = null;
    this.port = null;
    this.adopted = false;
    this.stopping = false;
    this.startedAt = 0;
    this.exited = null;
    this.recent = [];
    this.logStream = null;
  }

  get url() {
    return this.port ? `http://127.0.0.1:${this.port}` : null;
  }

  /**
   * Makes the gateway reachable and resolves with its base URL. Reuses a gateway
   * that is already answering, replaces one this application left behind, and
   * otherwise starts a new process and waits for it to become ready.
   */
  async start() {
    this.stopping = false;
    await this.reapOrphan();

    // Never load another process's page in the packaged administrator window.
    const running = this.extraEnv.NDG_DESKTOP_SHELL === '1' ? null : await this.findRunning();
    if (running) {
      this.port = running.port;
      this.adopted = true;
      this.note(`using the gateway already running at http://127.0.0.1:${running.port}`);
      return this.url;
    }

    this.port = await this.pickPort();
    this.openLog();
    this.spawnServer();
    await this.waitReady();
    return this.url;
  }

  /**
   * Ends the gateway this application started. A gateway that was already
   * running when the application opened is left alone.
   */
  async stop() {
    this.stopping = true;
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      this.child = null;
      this.closeLog();
      return;
    }

    const exited = new Promise((resolve) => child.once('exit', resolve));
    const forceTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        this.note('gateway did not stop in time; ending the process');
        terminateTree(child.pid);
      }
    }, STOP_TIMEOUT_MS);

    try {
      // The server shuts down cleanly on this line, and on stdin closing at all,
      // which is also what happens if this application ever dies unexpectedly.
      child.stdin.write('shutdown\n');
      child.stdin.end();
    } catch {
      /* the pipe is already gone */
    }

    let timeout;
    await Promise.race([exited, new Promise((resolve) => { timeout = setTimeout(resolve, STOP_TIMEOUT_MS + 2_000); })]);
    clearTimeout(timeout);
    clearTimeout(forceTimer);
    if (child.exitCode === null && child.signalCode === null) terminateTree(child.pid);

    this.child = null;
    this.removePidFile();
    this.closeLog();
  }

  /** Ends the gateway process immediately, without waiting for a clean stop. */
  killNow() {
    this.stopping = true;
    const child = this.child;
    if (child && child.exitCode === null && child.signalCode === null) terminateTree(child.pid);
    this.child = null;
    this.removePidFile();
    this.closeLog();
  }

  /** Kills a gateway left behind by a previous run of this application. */
  async reapOrphan() {
    let recorded = null;
    try {
      recorded = JSON.parse(fs.readFileSync(this.pidFile, 'utf8'));
    } catch {
      return;
    }

    const pid = Number(recorded && recorded.pid);
    const port = Number(recorded && recorded.port);
    if (pid !== process.pid && pidAlive(pid) && Number.isInteger(port) && port >= this.firstPort && port <= this.lastPort) {
      const healthy = await probeHealth(port);
      // A PID alone may now refer to another application.
      if (!recorded.instance || healthy?.instance !== recorded.instance || healthy.pid !== pid) {
        this.removePidFile();
        return;
      }
      this.note(`ending a gateway left behind by a previous run (pid ${pid})`);
      terminateTree(pid);
      if (healthy) {
        const deadline = Date.now() + 5_000;
        while (Date.now() < deadline && (await probeHealth(port))) await sleep(200);
      }
    }
    this.removePidFile();
  }

  /** A gateway that is already serving on the port range, whoever started it. */
  async findRunning() {
    for (let port = this.firstPort; port <= this.lastPort; port += 1) {
      if (await probeHealth(port)) return { port };
    }
    return null;
  }

  async pickPort() {
    for (let port = this.firstPort; port <= this.lastPort; port += 1) {
      if (await portIsFree(port)) return port;
    }
    throw new GatewayError(`Every local port from ${this.firstPort} to ${this.lastPort} is in use.`, {
      reason: 'No free local port', context: this.firstPort + '–' + this.lastPort,
      detail:
        'The gateway needs one of these ports to be free. Close whatever is using them — another copy of ' +
        'Neverdark Gateway, a development server, or any other program listening on 127.0.0.1 — then choose "Try again".',
    });
  }

  spawnServer() {
    const env = { ...process.env };
    // Electron's own runtime variables must not leak into the gateway process.
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_NO_ATTACH_CONSOLE;
    Object.assign(env, {
      NDG_START: '1',
      HOST: '127.0.0.1',
      PORT: String(this.port),
      NDG_DATA_DIR: this.dataDir,
      NDG_WEB_DIST: this.webDist,
      NDG_ADMIN_ORIGIN: this.url,
      NDG_SHUTDOWN_ON_STDIN: '1',
    });
    Object.assign(env, this.extraEnv);
    this.instance = env.NDG_DESKTOP_INSTANCE = randomUUID();

    this.note(`starting the gateway on ${this.url}`);
    const child = spawn(this.nodeBinary, [this.serverEntry], {
      cwd: path.dirname(this.serverEntry),
      env,
      // No console window on Windows, and a stdin pipe the server watches so it
      // can shut down cleanly instead of being killed.
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe', 'ipc'],
    });
    this.child = child;
    this.startedAt = Date.now();
    this.exited = null;

    const record = (chunk) => {
      const text = chunk.toString();
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        this.recent.push(line);
        if (this.recent.length > RECENT_LOG_LINES) this.recent.shift();
        if (this.logStream) this.logStream.write(`${line}\n`);
      }
    };
    // Only private child IPC carries launch requests. Logs are data.
    child.on('message', async (message) => {
      if (this.stopping || child !== this.child || message?.type !== 'install-update') return;
      if (typeof message.path !== 'string' || !path.isAbsolute(message.path)) return;
      this.updateInstallPath = message.path;
      this.note('NDG_UPDATE_INSTALL received over IPC');
      let ok = false;
      try {
        ok = await this.onUpdateInstall?.(message.path) === true;
      } catch {
        this.note('Installer launch failed.');
      }
      if (child.connected) child.send({ type: 'installer-started', id: message.id, ok }, () => {});
    });
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', record);
    child.stderr.on('data', record);
    child.stdin.on('error', () => {
      /* the server closed its end of the pipe */
    });

    child.on('error', (error) => {
      this.exited = { code: null, signal: null, error: error.message };
      this.note(`cannot start the gateway process: ${error.message}`);
    });

    child.on('exit', (code, signal) => {
      this.exited = { code, signal };
      this.removePidFile();
      if (this.stopping) return;
      this.note(`the gateway process exited (code ${code}, signal ${signal})`);
      if (this.onUnexpectedExit) {
        this.onUnexpectedExit({ code, signal, uptimeMs: Date.now() - this.startedAt });
      }
    });

    this.writePidFile(child.pid);
  }

  async waitReady() {
    const deadline = Date.now() + this.readyTimeoutMs;
    while (Date.now() < deadline) {
      if (this.exited) {
        throw new GatewayError('The gateway stopped while it was starting.', {
          detail: this.exited.error ?? `The gateway process exited with code ${this.exited.code}.`,
          logLines: this.recent.slice(-20),
        });
      }
      const health = await probeHealth(this.port);
      if (health?.instance === this.instance && health.pid === this.child?.pid) {
        this.note(`gateway ready (version ${health.version ?? 'unknown'})`);
        return health;
      }
      await sleep(250);
    }
    throw new GatewayError('The gateway did not answer in time.', {
      reason: 'Timed out', context: this.url + '/api/health',
      detail: `Nothing answered on ${this.url}/api/health within ${Math.round(this.readyTimeoutMs / 1000)} seconds.`,
      logLines: this.recent.slice(-20),
    });
  }

  writePidFile(pid) {
    try {
      fs.mkdirSync(this.dataDir, { recursive: true });
      fs.writeFileSync(this.pidFile, JSON.stringify({ pid, port: this.port, instance: this.instance, startedAt: Date.now() }), 'utf8');
    } catch (error) {
      this.note(`cannot record the gateway process: ${error.message}`);
    }
  }

  removePidFile() {
    try {
      fs.unlinkSync(this.pidFile);
    } catch {
      /* not there */
    }
  }

  openLog() {
    try {
      fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
      const stats = fs.statSync(this.logFile, { throwIfNoEntry: false });
      if (stats && stats.size > 2 * 1024 * 1024) fs.renameSync(this.logFile, `${this.logFile}.1`);
    } catch {
      /* logging is best effort; it must never stop the gateway */
    }
    try {
      this.logStream = fs.createWriteStream(this.logFile, { flags: 'a' });
      this.logStream.on('error', () => {
        this.logStream = null;
      });
    } catch {
      this.logStream = null;
    }
  }

  closeLog() {
    if (!this.logStream) return;
    try {
      this.logStream.end();
    } catch {
      /* already closed */
    }
    this.logStream = null;
  }

  note(line) {
    this.recent.push(line);
    if (this.recent.length > RECENT_LOG_LINES) this.recent.shift();
    if (this.logStream) this.logStream.write(`[desktop] ${line}\n`);
  }
}

module.exports = {
  Gateway,
  GatewayError,
  probeHealth,
  portIsFree,
  pidAlive,
  FIRST_PORT,
  LAST_PORT,
};
