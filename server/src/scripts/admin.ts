#!/usr/bin/env node
/**
 * Operator CLI for the single administrator account.
 *
 * This is the recovery path when the password is lost: it needs shell access to
 * the host that runs the gateway (and therefore the SQLite database), which is
 * the only proof of ownership this local-first tool accepts. It is never
 * reachable over HTTP, so an unauthenticated caller cannot reset the account.
 *
 * Usage:
 *   npm run admin:reset -w server                          # prompts for username + password
 *   npm run admin:reset -w server -- --username admin      # prompts for the password only
 *   npm run admin:reset -w server -- --username admin --password '...'   # non-interactive
 */
import { createInterface } from 'node:readline';
import { config } from '../env.ts';
import '../db.ts';
import { adminExists, MIN_PASSWORD_LENGTH, MIN_USERNAME_LENGTH, setAdministrator, validateCredentials } from '../admin/auth.ts';

function parseArgs(argv: string[]): { username?: string; password?: string; help: boolean } {
  const result: { username?: string; password?: string; help: boolean } = { help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') result.help = true;
    else if (arg === '--username' || arg === '-u') result.username = argv[++index];
    else if (arg === '--password' || arg === '-p') result.password = argv[++index];
  }
  return result;
}

function usage(): string {
  return [
    'Usage: npm run admin:reset -w server [-- --username <name>] [-- --password <password>]',
    '',
    'Creates the administrator account, or replaces its credentials if one already',
    'exists. Any active session is signed out.',
    '',
    'Without flags the username and password are read from the terminal; the',
    'password prompt never echoes.',
  ].join('\n');
}

function readVisible(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise<string>((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function readHidden(question: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('No terminal available for the password prompt. Pass --password instead.'));
      return;
    }
    const stdin = process.stdin;
    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    let value = '';
    const finish = (result: string | Error) => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write('\n');
      if (result instanceof Error) reject(result);
      else resolve(result);
    };
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') return finish(value);
        if (char === '\u0003') return finish(new Error('Cancelled.'));
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        value += char;
      }
    };
    stdin.on('data', onData);
  });
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    return 0;
  }

  const existed = adminExists();
  console.log(`Neverdark Gateway — ${existed ? 'reset the administrator password' : 'create the administrator account'}`);
  console.log(`Database: ${config.dbPath}\n`);

  const interactive = Boolean(process.stdin.isTTY) && !(args.username && args.password);

  let username = args.username?.trim() ?? '';
  if (!username) {
    if (!process.stdin.isTTY) {
      console.error('Missing --username and no terminal available.');
      return 1;
    }
    username = (await readVisible(`Username (at least ${MIN_USERNAME_LENGTH} characters): `)).trim();
  }

  let password = args.password ?? '';
  if (!password) {
    if (!process.stdin.isTTY) {
      console.error('Missing --password and no terminal available.');
      return 1;
    }
    password = await readHidden(`Password (at least ${MIN_PASSWORD_LENGTH} characters): `);
    if (interactive) {
      const confirmation = await readHidden('Confirm password: ');
      if (confirmation !== password) {
        console.error('Passwords do not match. Nothing changed.');
        return 1;
      }
    }
  }

  const invalid = validateCredentials(username, password);
  if (invalid) {
    console.error(`${invalid} Nothing changed.`);
    return 1;
  }

  const { created } = setAdministrator(username, password);
  console.log(
    created
      ? `\nAdministrator "${username}" created. Sign in at the gateway with these credentials.`
      : `\nPassword for "${username}" updated. Every active session was signed out.`,
  );
  if (args.password) {
    console.log('Note: a password passed on the command line can be kept in your shell history.');
  }
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
