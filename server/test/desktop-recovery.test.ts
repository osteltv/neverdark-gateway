import { it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { hashPassword, rotatePassword, verifyPassword } from '../src/password.ts';

it('keeps the administrator and revokes all sessions only after a valid rotation',()=>{
  const db=new Database(':memory:');
  try {
    db.exec("CREATE TABLE admins(id TEXT,username TEXT,password_hash TEXT); CREATE TABLE sessions(token_hash TEXT); INSERT INTO sessions VALUES ('one'),('two')");
    const hash=hashPassword('initial password');
    db.prepare('INSERT INTO admins VALUES (?,?,?)').run('id','operator',hash);
    const read=()=>db.prepare('SELECT username,password_hash FROM admins').get() as {username:string,password_hash:string};
    const sessions=()=>db.prepare('SELECT * FROM sessions').all().length;
    expect(()=>rotatePassword(db,'id',hash,'short')).toThrow();
    expect(()=>rotatePassword(db,'id','stale','replacement password')).toThrow();
    db.exec("CREATE TRIGGER refuse BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT,'failed'); END");
    expect(()=>rotatePassword(db,'id',hash,'replacement password')).toThrow();
    expect(read().password_hash).toBe(hash);
    expect(sessions()).toBe(2);
    db.exec('DROP TRIGGER refuse');
    rotatePassword(db,'id',hash,'replacement password');
    expect(read().username).toBe('operator');
    expect(verifyPassword('replacement password',read().password_hash)).toBe(true);
    expect(verifyPassword('initial password',read().password_hash)).toBe(false);
    expect(sessions()).toBe(0);
  } finally { db.close(); }
});
