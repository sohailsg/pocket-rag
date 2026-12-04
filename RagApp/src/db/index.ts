import {open, type DB} from '@op-engineering/op-sqlite';
import {SCHEMA_SQL} from './schema';

const DEFAULT_DB = 'rag.db';
const dbs = new Map<string, DB>();
let active = DEFAULT_DB;

/** Returns the connection for `name` (default: the active DB), opening it on first use. */
export function getDb(name?: string): DB {
  const n = name ?? active;
  let db = dbs.get(n);
  if (!db) {
    db = open({name: n});
    for (const stmt of SCHEMA_SQL) {
      db.executeSync(stmt);
    }
    // v1 -> v2: databases created before parent-child chunking lack the parent_text column.
    const cols = db.executeSync('PRAGMA table_info(chunks)').rows as any[];
    if (!cols.some(c => c.name === 'parent_text')) {
      db.executeSync('ALTER TABLE chunks ADD COLUMN parent_text TEXT');
    }
    dbs.set(n, db);
  }
  return db;
}

/** Make `name` the DB used by getDb() calls without an argument (repo.ts, search.ts). */
export function useDb(name: string = DEFAULT_DB): void {
  active = name;
}

export function closeDb(name?: string): void {
  const n = name ?? active;
  dbs.get(n)?.close();
  dbs.delete(n);
}

export {toFtsQuery} from '../rag/query';
