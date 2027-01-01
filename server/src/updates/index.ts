/**
 * The single update manager for this gateway process.
 *
 * The manager itself is free of Electron and of the settings table: this module
 * gives it the real installation's version, the desktop handoff (when the
 * application is running inside its own window) and the automatic-check setting
 * as it stands at that moment.
 */

import { randomUUID } from 'node:crypto';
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

// Provider output may appear in logs. Only child IPC carries installer instructions.
export function desktopInstallHandoff(installerPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!process.connected || !process.send) return reject(new Error('Desktop connection lost. Restart Neverdark Gateway.'));
    const id = randomUUID();
    const finish = (error?: Error) => {
      clearTimeout(timer);
      process.off('message', acknowledge);
      process.off('disconnect', disconnected);
      if (error) reject(error);
      else resolve();
    };
    const disconnected = () => finish(new Error('Desktop did not confirm installer startup.'));
    const acknowledge = (message: unknown) => {
      const result = message as { type?: string; id?: string; ok?: boolean } | null;
      if (result?.type === 'installer-started' && result.id === id) {
        finish(result.ok === true ? undefined : new Error('Desktop could not start the installer.'));
      }
    };
    const timer = setTimeout(disconnected, 15000);
    process.on('message', acknowledge);
    process.once('disconnect', disconnected);
    process.send({ type: 'install-update', id, path: installerPath }, (error: Error | null) => {
      if (error) finish(error);
    });
  });
}

let manager: UpdateManager | null = null;

export function getUpdateManager(): UpdateManager {
  if (!manager) {
    const shell = desktopShellPresent() && process.connected;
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
