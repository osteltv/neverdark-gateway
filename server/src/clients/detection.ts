import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

// Inspect only known launcher filenames, never run a program or read configuration.
export function detectedLauncher(id: string, paths?: string): boolean | null {
  const command = id === 'claude-code' ? 'claude' : id === 'grok-build' ? 'grok' : id === 'codex-cli' ? 'codex' : id === 'cursor' ? 'cursor' : null;
  if (!command) return null;
  const extensions = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', '.ps1'] : [''];
  const dirs = (paths ?? process.env.PATH ?? '').split(delimiter);
  if (process.platform === 'win32' && paths === undefined) {
    if (process.env.USERPROFILE && (id === 'grok-build' || id === 'claude-code'))
      dirs.push(join(process.env.USERPROFILE, id === 'grok-build' ? '.grok' : '.local', 'bin'));
    if (id === 'cursor') {
      if (process.env.LOCALAPPDATA) dirs.push(join(process.env.LOCALAPPDATA,'Programs','cursor'));
      if (process.env.ProgramFiles) dirs.push(join(process.env.ProgramFiles,'Cursor'));
    }
    if (id === 'codex-cli' && process.env.APPDATA) dirs.push(join(process.env.APPDATA,'npm'));
  }
  return dirs.some(entry => {
    const directory = entry.trim().replace(/^"(.+)"$/, '$1');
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
