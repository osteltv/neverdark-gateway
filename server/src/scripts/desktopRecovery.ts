// Standalone local operator command. Do not import env.ts or db.ts here:
// recovery must never create a database, run migrations or generate a key.
import Database from 'better-sqlite3';
import { isAbsolute, join } from 'node:path';
import { readHidden } from './hidden.ts';
import { MIN_PASSWORD_LENGTH, rotatePassword } from '../password.ts';

import catalog from '../../../web/src/i18n/catalog.json';
import { translate, type Locale, type Message } from '../../../web/src/i18n/messages.ts';

const args = process.argv.slice(2);
const valid = args.length === 2 && args[0] === '--language' && Object.hasOwn(catalog, args[1]);
const t = (key: Message) => translate(valid ? args[1] as Locale : 'en', key);

async function recover() {
  const root=process.env.APPDATA;
  if (process.env.NDG_DB_PATH || process.env.NDG_DATA_DIR) throw new Error();
  if (process.platform!=='win32' || !root || !isAbsolute(root) || !process.stdin.isTTY ||
      !process.stdout.isTTY || (args.length && !valid)) throw new Error();
  const db=new Database(join(root,'Neverdark Gateway','data','neverdark.db'),{fileMustExist:true});
  try {
    const accounts=db.prepare('SELECT id, username, password_hash FROM admins LIMIT 2').all() as
      {id:string; username:string; password_hash:string}[];
    if (accounts.length!==1) throw new Error();
    const admin=accounts[0];
    console.log('Neverdark Gateway — '+JSON.stringify(admin.username));
    console.log(t('Resetting signs out everyone.')+' Ctrl+C — '+t('Cancel'));
    const password=await readHidden(t('Password')+' ('+MIN_PASSWORD_LENGTH+'+): ');
    if (password.length<MIN_PASSWORD_LENGTH || password!==await readHidden(t('Confirm password')+': ')) throw new Error();
    rotatePassword(db,admin.id,admin.password_hash,password);
    console.log(t('Password changed. Sign in again.'));
  } finally { db.close(); }
}
recover().catch(()=>{
  console.error(valid && args[1] !== 'en' ? [t('Error'), t('Close the app and open PowerShell in its installation folder. Resetting signs out everyone.'), t('Confirm password'), t('Retry')].join(' — ') : 'Recovery failed or cancelled. Close Neverdark Gateway, check the account and both passwords, then retry from a local terminal.');
  process.exitCode=1;
});
