import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

// Inspect only known launcher filenames, never run a program or read configuration.
export function detectedLauncher(id: string, paths = process.env.PATH ?? ''): boolean | null {
  const command = id === 'codex-cli' ? 'codex' : id === 'cursor' ? 'cursor' : null;
  if (!command) return null;
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : [''];
  return paths.split(delimiter).some(directory => {
    if (!isAbsolute(directory) || /^[\\/]{2}/.test(directory)) return false;
    return extensions.some(extension => {
      const candidate = join(directory, command + extension);
      try {
        accessSync(candidate, constants.X_OK);
        return statSync(candidate).isFile();
      } catch { return false; }
    });
  });
}
