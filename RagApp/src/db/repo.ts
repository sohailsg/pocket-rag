import {getDb} from './index';
import type {Chunk} from '../ingest/chunker';
import {toBlob} from '../rag/vec';

export type DocRow = {
  id: number;
  file_name: string;
  file_type: string;
  imported_at: number;
  size_bytes: number | null;
  chunk_count: number;
};

export function addDocument(
  fileName: string,
  fileType: string,
  sizeBytes: number | null,
  chunks: Chunk[],
): number {
  const db = getDb();
  db.executeSync('BEGIN');
  try {
    // Re-importing a file replaces the earlier copy (also lets us re-chunk at another size).
    db.executeSync('DELETE FROM documents WHERE file_name = ?', [fileName]);
    const res = db.executeSync(
      'INSERT INTO documents(file_name,file_type,size_bytes,imported_at) VALUES (?,?,?,?)',
      [fileName, fileType, sizeBytes, Date.now()],
    );
    const docId = res.insertId as number;
    for (const c of chunks) {
      db.executeSync(
        'INSERT INTO chunks(doc_id,chunk_index,page,heading,text,parent_text) VALUES (?,?,?,?,?,?)',
        [docId, c.index, c.page, c.heading, c.text, c.parent ?? null],
      );
    }
    db.executeSync('COMMIT');
    return docId;
  } catch (e) {
    db.executeSync('ROLLBACK');
    throw e;
  }
}

export function listDocuments(): DocRow[] {
  return getDb().executeSync(
    `SELECT d.id, d.file_name, d.file_type, d.imported_at, d.size_bytes,
            (SELECT COUNT(*) FROM chunks c WHERE c.doc_id = d.id) AS chunk_count
     FROM documents d ORDER BY d.imported_at DESC`,
  ).rows as unknown as DocRow[];
}

export function deleteDocument(id: number): void {
  getDb().executeSync('DELETE FROM documents WHERE id = ?', [id]);
}

export function sampleChunks(docId: number, limit = 3) {
  return getDb().executeSync(
    'SELECT chunk_index, page, heading, text FROM chunks WHERE doc_id = ? ORDER BY chunk_index LIMIT ?',
    [docId, limit],
  ).rows;
}

export function chunksToEmbed(docId: number): {id: number; text: string}[] {
  return getDb().executeSync(
    'SELECT id, text FROM chunks WHERE doc_id = ? AND embedding IS NULL ORDER BY chunk_index',
    [docId],
  ).rows as unknown as {id: number; text: string}[];
}

export function setEmbedding(chunkId: number, vec: Float32Array, model: string): void {
  getDb().executeSync('UPDATE chunks SET embedding = ?, embed_model = ? WHERE id = ?', [toBlob(vec), model, chunkId]);
}

export function latestDocId(fileName: string): number | null {
  const r = getDb().executeSync('SELECT id FROM documents WHERE file_name = ? ORDER BY id DESC LIMIT 1', [fileName]).rows;
  return r.length ? (r[0].id as number) : null;
}

/** Chunks whose stored vector is missing or was made by a different embedding model. */
export function chunksNeedingEmbedding(model: string): {id: number; text: string}[] {
  return getDb().executeSync(
    'SELECT id, text FROM chunks WHERE embedding IS NULL OR embed_model IS NOT ? ORDER BY id',
    [model],
  ).rows as unknown as {id: number; text: string}[];
}

/** Every chunk of a document in reading order (for whole-document summaries). Parent-child docs: children only. */
export function chunksForDoc(fileName: string): {text: string; page: number | null; heading: string | null}[] {
  return getDb().executeSync(
    `SELECT c.text, c.page, c.heading FROM chunks c JOIN documents d ON d.id = c.doc_id
     WHERE d.file_name = ? ORDER BY c.chunk_index`,
    [fileName],
  ).rows as any;
}
