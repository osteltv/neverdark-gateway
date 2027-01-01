import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { migrateBudgets } from '../src/budgetMigration.ts';

it('migrates legacy unlimited values exactly once, preserving spend, positive limits and new zero limits', () => {
  const db = new Database(':memory:');
  try {
    db.exec("CREATE TABLE api_keys(budget_usd REAL, spend_usd REAL); INSERT INTO api_keys VALUES(0,7),(9,2);" +
      "CREATE TABLE settings(key TEXT,value TEXT); INSERT INTO settings VALUES('defaultKeyBudgetUsd','0')");
    migrateBudgets(db);
    expect(db.prepare('SELECT value FROM settings').pluck().get()).toBe('unlimited');
    db.exec("INSERT INTO api_keys VALUES(0,0); UPDATE settings SET value='0'");
    migrateBudgets(db);
    expect(db.prepare('SELECT value FROM settings').pluck().get()).toBe('0');
    expect(db.prepare('SELECT * FROM api_keys ORDER BY rowid').raw().all()).toEqual([[-1,7],[9,2],[0,0]]);
  } finally { db.close(); }
});
