// Alternative vector-search implementations for the scale experiments (all exact / brute force):
//  1. JS brute force, paged so memory stays bounded at 100k chunks
//  2. sqlite-vec scan: vec_distance_cosine() over the BLOB column, ordered inside SQLite
//  3. sqlite-vec vec0 virtual table (KNN query)
import {getDb} from '../db';
import {dot, fromBlob, toBlob} from './vec';
import type {Hit} from './search';

function hydrate(top: {id: number; score: number}[]): Hit[] {
  if (!top.length) {
    return [];
  }
  const rows = getDb().executeSync(
    `SELECT c.id, d.file_name AS file, c.page, c.heading, c.text
     FROM chunks c JOIN documents d ON d.id = c.doc_id
     WHERE c.id IN (${top.map(() => '?').join(',')})`,
    top.map(t => t.id),
  ).rows as any[];
  const byId = new Map(rows.map(r => [r.id as number, r]));
  return top.map(t => ({...byId.get(t.id), score: t.score}) as Hit);
}

export function vectorSearchBrutePaged(q: Float32Array, model: string, k = 5, page = 3000): Hit[] {
  const db = getDb();
  let last = 0;
  const top: {id: number; score: number}[] = [];
  for (;;) {
    const rows = db.executeSync(
      'SELECT id, embedding AS emb FROM chunks WHERE id > ? AND embed_model = ? AND embedding IS NOT NULL ORDER BY id LIMIT ?',
      [last, model, page],
    ).rows as any[];
    if (!rows.length) {
      break;
    }
    for (const r of rows) {
      const s = dot(q, fromBlob(r.emb));
      if (top.length < k || s > top[top.length - 1].score) {
        top.push({id: r.id, score: s});
        top.sort((a, b) => b.score - a.score);
        if (top.length > k) {
          top.pop();
        }
      }
    }
    last = rows[rows.length - 1].id;
  }
  return hydrate(top);
}

export function vectorSearchSqliteVec(q: Float32Array, model: string, k = 5): Hit[] {
  const rows = getDb().executeSync(
    `SELECT id, vec_distance_cosine(embedding, ?) AS d FROM chunks
     WHERE embed_model = ? AND embedding IS NOT NULL ORDER BY d LIMIT ?`,
    [toBlob(q), model, k],
  ).rows as any[];
  return hydrate(rows.map(r => ({id: r.id, score: 1 - r.d})));
}

export function resetVec0(dim: number): void {
  const db = getDb();
  db.executeSync('DROP TABLE IF EXISTS vec_idx');
  db.executeSync(`CREATE VIRTUAL TABLE vec_idx USING vec0(embedding float[${dim}])`);
}

/** Copy vectors that are not in vec_idx yet. Returns how many were added. */
export function syncVec0(): number {
  const db = getDb();
  const last = (db.executeSync('SELECT COALESCE(MAX(rowid), 0) AS m FROM vec_idx').rows[0] as any).m as number;
  const res = db.executeSync(
    'INSERT INTO vec_idx(rowid, embedding) SELECT id, embedding FROM chunks WHERE id > ? AND embedding IS NOT NULL ORDER BY id',
    [last],
  );
  return res.rowsAffected ?? 0;
}

export function vectorSearchVec0(q: Float32Array, k = 5): Hit[] {
  const rows = getDb().executeSync(
    'SELECT rowid AS id, distance FROM vec_idx WHERE embedding MATCH ? AND k = ? ORDER BY distance',
    [toBlob(q), k],
  ).rows as any[];
  // vec0 returns L2 distance; for unit vectors cosine = 1 - d^2 / 2.
  return hydrate(rows.map(r => ({id: Number(r.id), score: 1 - (r.distance * r.distance) / 2})));
}
