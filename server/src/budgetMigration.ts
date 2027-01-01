import type Database from 'better-sqlite3';

export function migrateBudgets(db: Database.Database) {
  // Before this migration the API explicitly defined zero as unlimited.
  db.transaction(() => {
    db.exec('CREATE TABLE IF NOT EXISTS budget_migrations (version INTEGER PRIMARY KEY)');
    if (db.prepare('INSERT OR IGNORE INTO budget_migrations VALUES (1)').run().changes) {
      db.exec("UPDATE api_keys SET budget_usd=-1 WHERE budget_usd=0");
      db.exec("UPDATE settings SET value='unlimited' WHERE key='defaultKeyBudgetUsd' AND value='0'");
    }
  }).immediate();
}
