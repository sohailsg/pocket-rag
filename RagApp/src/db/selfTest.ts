import {getDb} from './index';
import {toFtsQuery} from '../rag/query';

export type SelfTestResult = {ok: boolean; lines: string[]};

/** Verifies the schema, FTS5/BM25 ranking, and sqlite-vec on a scratch database. */
export function runDbSelfTest(): SelfTestResult {
  const lines: string[] = [];
  let ok = true;
  const check = (name: string, pass: boolean, detail = '') => {
    lines.push(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
    ok = ok && pass;
  };
  try {
    const db = getDb('rag_selftest.db');
    db.executeSync('DELETE FROM documents');
    const doc = db.executeSync(
      'INSERT INTO documents(file_name,file_type,imported_at) VALUES (?,?,?)',
      ['a.txt', 'txt', Date.now()],
    );
    const docId = doc.insertId as number;
    const texts = [
      'The refund policy allows returns within thirty days of purchase.',
      'Our office is closed on public holidays and weekends.',
      'Refund requests need the original receipt and the order number.',
    ];
    texts.forEach((t, i) =>
      db.executeSync('INSERT INTO chunks(doc_id,chunk_index,text) VALUES (?,?,?)', [docId, i, t]),
    );
    const n = db.executeSync('SELECT COUNT(*) AS n FROM chunks').rows[0].n;
    check('insert chunks', n === 3, `count=${n}`);

    const hits = db.executeSync(
      `SELECT c.id, c.text, bm25(chunks_fts) AS score
       FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.rowid
       WHERE chunks_fts MATCH ? ORDER BY score LIMIT 5`,
      [toFtsQuery('refund receipt')],
    ).rows;
    check('FTS5 BM25 search', hits.length === 2 && String(hits[0].text).includes('receipt'), `top="${String(hits[0]?.text).slice(0, 40)}"`);

    db.executeSync('DELETE FROM documents WHERE id = ?', [docId]);
    const left = db.executeSync('SELECT COUNT(*) AS n FROM chunks').rows[0].n;
    check('cascade delete', left === 0, `chunks left=${left}`);
    const ftsLeft = db.executeSync(
      'SELECT COUNT(*) AS n FROM chunks_fts WHERE chunks_fts MATCH ?', ['refund'],
    ).rows[0].n;
    check('FTS index cleaned by trigger', ftsLeft === 0, `fts rows=${ftsLeft}`);

    try {
      const v = db.executeSync('SELECT vec_version() AS v').rows[0].v;
      const d = db.executeSync(
        "SELECT vec_distance_cosine('[1,0,0]', '[0,1,0]') AS d",
      ).rows[0].d;
      check('sqlite-vec', true, `version=${v}, cosine dist([1,0,0],[0,1,0])=${d}`);
    } catch (e: any) {
      check('sqlite-vec', false, e?.message ?? String(e));
    }
  } catch (e: any) {
    check('self-test', false, e?.message ?? String(e));
  }
  return {ok, lines};
}
