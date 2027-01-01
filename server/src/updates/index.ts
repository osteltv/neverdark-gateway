/**
 * The single update manager for this gateway process.
 *
 * The manager itself is free of Electron and of the settings table: this module
 * gives it the real installation's version, the desktop handoff (when the
 * application is running inside its own window) and the automatic-check setting
 * as it stands at that moment.
 */

import { config } from '../env.ts';
import { readUpdateAutoCheck } from '../settings.ts';
import { UpdateManager } from './manager.ts';

/** The platform a build is made for, as it appears in a manifest. */
export function currentPlatform(): string {
  return `${process.platform}-${process.arch}`;
}

/**
 * True only inside the desktop application, which sets this when it starts the
 * gateway. A gateway started from a terminal or a browser cannot replace its own
 * installation, and says so instead of pretending.
 */
export function desktopShellPresent(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NDG_DESKTOP_SHELL === '1';
}

/**
 * The install handoff. The shell owns the process tree, so it — not the gateway
 * — launches the verified installer and closes the application afterwards; the
 * gateway announces the artifact on stdout, the same channel the shell already
 * reads for readiness and crash reporting. The shell treats the line as a
 * request, and only a path this process downloaded and verified is ever sent.
 */
export function desktopInstallHandoff(installerPath: string): void {
  process.stdout.write(`NDG_UPDATE_INSTALL ${installerPath}\n`);
}

let manager: UpdateManager | null = null;

export function getUpdateManager(): UpdateManager {
  if (!manager) {
    const shell = desktopShellPresent();
    manager = new UpdateManager({
      currentVersion: config.version,
      platform: currentPlatform(),
      dataDir: config.dataDir,
      launchInstaller: shell ? desktopInstallHandoff : undefined,
      autoCheck: readUpdateAutoCheck,
    });
  }
  return manager;
}

/** The interval between automatic checks while the setting is on. */
export const AUTO_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const FIRST_AUTO_CHECK_DELAY_MS = 30_000;

/**
 * Automatic checking is off unless the operator turned it on. When it is on, a
 * check runs shortly after startup and then daily; a check never downloads or
 * installs anything by itself.
 */
export function startUpdateAutoCheck(log: { info: (message: string) => void; warn: (message: string) => void }): () => void {
  const update = getUpdateManager();
  const tick = () => {
    void update
      .autoCheckTick(AUTO_CHECK_INTERVAL_MS)
      .then((status) => {
        if (status.state === 'available' && status.available) {
          log.info(`automatic update check: version ${status.available.version} is available`);
        }
      })
      .catch((error: unknown) => log.warn(`automatic update check failed: ${error instanceof Error ? error.message : String(error)}`));
  };

  const first = setTimeout(tick, FIRST_AUTO_CHECK_DELAY_MS);
  first.unref();
  const daily = setInterval(tick, AUTO_CHECK_INTERVAL_MS);
  daily.unref();
  return () => {
    clearTimeout(first);
    clearInterval(daily);
  };
}
