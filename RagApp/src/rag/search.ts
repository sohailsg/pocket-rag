import {getDb, toFtsQuery} from '../db';
import {dot, fromBlob, toBlob} from './vec';
import {rrf} from './fusion';

export type SearchFilter = {
  fileNames?: string[]; // restrict to these files
  importedAfter?: number; // unix ms
  importedBefore?: number; // unix ms
};

export type Hit = {
  id: number;
  file: string;
  page: number | null;
  heading: string | null;
  text: string;
  parent?: string | null; // parent-child chunking: larger passage to show the model
  score: number; // meaning depends on mode
  ranks?: (number | null)[]; // hybrid: [bm25 rank, vector rank]
};

export type Mode = 'bm25' | 'vector' | 'hybrid';

function filterSql(f: SearchFilter | undefined): {sql: string; params: any[]} {
  const parts: string[] = [];
  const params: any[] = [];
  if (f?.fileNames?.length) {
    parts.push(`d.file_name IN (${f.fileNames.map(() => '?').join(',')})`);
    params.push(...f.fileNames);
  }
  if (f?.importedAfter != null) {
    parts.push('d.imported_at >= ?');
    params.push(f.importedAfter);
  }
  if (f?.importedBefore != null) {
    parts.push('d.imported_at <= ?');
    params.push(f.importedBefore);
  }
  return {sql: parts.length ? ' AND ' + parts.join(' AND ') : '', params};
}

const SELECT = 'c.id, d.file_name AS file, c.page, c.heading, c.text, c.parent_text AS parent';

export function bm25Search(query: string, k = 5, filter?: SearchFilter): Hit[] {
  const q = toFtsQuery(query);
  if (!q) {
    return [];
  }
  const f = filterSql(filter);
  const rows = getDb().executeSync(
    `SELECT ${SELECT}, bm25(chunks_fts) AS score
     FROM chunks_fts
     JOIN chunks c ON c.id = chunks_fts.rowid
     JOIN documents d ON d.id = c.doc_id
     WHERE chunks_fts MATCH ?${f.sql}
     ORDER BY score LIMIT ?`,
    [q, ...f.params, k],
  ).rows as any[];
  // FTS5 bm25() is lower = better (negative); flip the sign so higher = better.
  return rows.map(r => ({...r, score: -r.score}));
}

/** JS brute-force cosine search (reference implementation and fallback). */
export function vectorSearchBrute(queryVec: Float32Array, model: string, k = 5, filter?: SearchFilter): Hit[] {
  const f = filterSql(filter);
  const rows = getDb().executeSync(
    `SELECT ${SELECT}, c.embedding AS emb
     FROM chunks c JOIN documents d ON d.id = c.doc_id
     WHERE c.embedding IS NOT NULL AND c.embed_model = ?${f.sql}`,
    [model, ...f.params],
  ).rows as any[];
  const scored = rows.map(r => ({
    id: r.id, file: r.file, page: r.page, heading: r.heading, text: r.text, parent: r.parent,
    score: dot(queryVec, fromBlob(r.emb)),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, k);
}

let sqliteVecOk = true;

/**
 * Exact cosine search done inside SQLite with sqlite-vec (about 10x faster than JS at 10k chunks,
 * and no vectors cross into JS). Falls back to the JS version if the extension is unavailable.
 */
export function vectorSearch(queryVec: Float32Array, model: string, k = 5, filter?: SearchFilter): Hit[] {
  if (sqliteVecOk) {
    try {
      const f = filterSql(filter);
      const rows = getDb().executeSync(
        `SELECT ${SELECT}, vec_distance_cosine(c.embedding, ?) AS dist
         FROM chunks c JOIN documents d ON d.id = c.doc_id
         WHERE c.embedding IS NOT NULL AND c.embed_model = ?${f.sql}
         ORDER BY dist LIMIT ?`,
        [toBlob(queryVec), model, ...f.params, k],
      ).rows as any[];
      return rows.map(r => ({id: r.id, file: r.file, page: r.page, heading: r.heading, text: r.text, parent: r.parent, score: 1 - r.dist}));
    } catch {
      sqliteVecOk = false;
    }
  }
  return vectorSearchBrute(queryVec, model, k, filter);
}

export function hybridSearch(query: string, queryVec: Float32Array, model: string, k = 5, filter?: SearchFilter): Hit[] {
  const pool = Math.max(20, k * 4);
  const lex = bm25Search(query, pool, filter);
  const vec = vectorSearch(queryVec, model, pool, filter);
  const byId = new Map<number, Hit>();
  [...lex, ...vec].forEach(h => byId.set(h.id, h));
  return rrf([lex, vec], 60, k).map(r => ({...byId.get(r.id)!, score: r.score, ranks: r.ranks}));
}
