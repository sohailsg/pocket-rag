// SQLite schema for the on-device RAG store.
// One file holds documents, chunks (text + metadata + embedding) and an FTS5 index for BM25.

export const SCHEMA_VERSION = 2;

export const SCHEMA_SQL: string[] = [
  'PRAGMA foreign_keys = ON',
  'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE IF NOT EXISTS documents (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    file_name   TEXT NOT NULL,
    file_type   TEXT NOT NULL,
    title       TEXT,
    size_bytes  INTEGER,
    imported_at INTEGER NOT NULL          -- unix ms
  )`,
  `CREATE TABLE IF NOT EXISTS chunks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id      INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    page        INTEGER,
    heading     TEXT,
    text        TEXT NOT NULL,
    embedding   BLOB,                     -- float32 (or int8) vector, NULL until embedded
    embed_model TEXT,                     -- vectors from different models must never be mixed
    parent_text TEXT                      -- parent-child chunking: larger passage returned as context
  )`,
  'CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_id)',
  'CREATE INDEX IF NOT EXISTS idx_docs_imported ON documents(imported_at)',
  // External-content FTS5 table: no duplicate text storage, BM25 ranking via bm25().
  `CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
    text, heading,
    content='chunks', content_rowid='id',
    tokenize='porter unicode61'
  )`,
  `CREATE TRIGGER IF NOT EXISTS chunks_ai AFTER INSERT ON chunks BEGIN
    INSERT INTO chunks_fts(rowid, text, heading) VALUES (new.id, new.text, new.heading);
  END`,
  `CREATE TRIGGER IF NOT EXISTS chunks_ad AFTER DELETE ON chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, text, heading) VALUES ('delete', old.id, old.text, old.heading);
  END`,
  `CREATE TRIGGER IF NOT EXISTS chunks_au AFTER UPDATE OF text, heading ON chunks BEGIN
    INSERT INTO chunks_fts(chunks_fts, rowid, text, heading) VALUES ('delete', old.id, old.text, old.heading);
    INSERT INTO chunks_fts(rowid, text, heading) VALUES (new.id, new.text, new.heading);
  END`,
];
