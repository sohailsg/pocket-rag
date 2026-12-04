import {getDb, useDb} from '../db';
import type {Embedder} from '../rag/embedder';
import {dequantizeInt8, dot, fromBlob, quantizeInt8} from '../rag/vec';
import {aggregateRetrieval, firstHitRank, median} from './metrics';
import {questions} from './retrievalRun';
import {SCALE_DB} from './scaleRun';

const K = 5;
const emit = (tag: string, obj: unknown) => console.log(`EVAL_${tag} ${JSON.stringify(obj)}`);

type Scored = {id: number; score: number};

/** Keep only the best k (descending) while streaming over 100k scores: memory stays O(k) per query. */
function pushTop(top: Scored[], item: Scored, k: number): void {
  if (top.length < k || item.score > top[top.length - 1].score) {
    top.push(item);
    top.sort((a, b) => b.score - a.score);
    if (top.length > k) {
      top.pop();
    }
  }
}

/**
 * float32 vs int8 vectors on the scale.db corpus: ranking quality, top-5 overlap and storage size.
 * Stored vectors are quantized (symmetric, per-vector scale) and dequantized for scoring; the query stays float32.
 */
export async function runQuantEval(embedder: Embedder, log: (s: string) => void) {
  useDb(SCALE_DB);
  const db = getDb();
  const model = embedder.name;
  const total = (db.executeSync('SELECT COUNT(*) AS n FROM chunks WHERE embed_model = ?', [model]).rows[0] as any).n as number;
  const main = questions.filter(q => q.type !== 'unanswerable' && q.type !== 'followup');
  const qv = new Map<string, Float32Array>();
  for (const q of main) {
    qv.set(q.id, await embedder.embedQuery(q.q));
  }
  log(`quant: ${total} vectors, ${main.length} queries`);

  const fScores = new Map<string, Scored[]>(main.map(q => [q.id, []]));
  const iScores = new Map<string, Scored[]>(main.map(q => [q.id, []]));
  let quantMs = 0;
  let maxAbsErr = 0;
  let last = 0;
  let dim = 0;
  for (;;) {
    const rows = db.executeSync(
      'SELECT id, embedding AS emb FROM chunks WHERE id > ? AND embed_model = ? AND embedding IS NOT NULL ORDER BY id LIMIT 2000',
      [last, model],
    ).rows as any[];
    if (!rows.length) {
      break;
    }
    for (const r of rows) {
      const f = fromBlob(r.emb);
      dim = f.length;
      const t0 = Date.now();
      const {q, scale} = quantizeInt8(f);
      const d = dequantizeInt8(q, scale);
      quantMs += Date.now() - t0;
      if (r.id % 997 === 0) {
        for (let i = 0; i < f.length; i++) {
          maxAbsErr = Math.max(maxAbsErr, Math.abs(f[i] - d[i]));
        }
      }
      for (const qq of main) {
        const v = qv.get(qq.id)!;
        pushTop(fScores.get(qq.id)!, {id: r.id, score: dot(v, f)}, K);
        pushTop(iScores.get(qq.id)!, {id: r.id, score: dot(v, d)}, K);
      }
    }
    last = rows[rows.length - 1].id;
  }

  const idsToHits = (ids: number[]) =>
    (db.executeSync(
      `SELECT c.id, d.file_name AS file, c.text FROM chunks c JOIN documents d ON d.id = c.doc_id WHERE c.id IN (${ids.map(() => '?').join(',')})`,
      ids,
    ).rows as any[]).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));

  const fr: (number | null)[] = [];
  const ir: (number | null)[] = [];
  const overlap: number[] = [];
  const top1same: number[] = [];
  for (const q of main) {
    const fi = fScores.get(q.id)!.map(x => x.id);
    const ii = iScores.get(q.id)!.map(x => x.id);
    fr.push(firstHitRank(idsToHits(fi), q.evidence));
    ir.push(firstHitRank(idsToHits(ii), q.evidence));
    overlap.push(fi.filter(x => ii.includes(x)).length / K);
    top1same.push(fi[0] === ii[0] ? 1 : 0);
  }
  const row = {
    vectors: total, dim, bytesPerVecFloat32: dim * 4, bytesPerVecInt8: dim + 4, vectorMBFloat32: (total * dim * 4) / 1e6,
    vectorMBInt8: (total * (dim + 4)) / 1e6, quantMsPerVec: quantMs / Math.max(1, total), maxAbsErrSampled: maxAbsErr,
    float32: aggregateRetrieval(fr), int8: aggregateRetrieval(ir),
    top5OverlapMean: overlap.reduce((a, b) => a + b, 0) / overlap.length, top1AgreeMean: top1same.reduce((a, b) => a + b, 0) / top1same.length,
    medianOverlap: median(overlap),
  };
  emit('QUANT', row);
  log(
    `int8 vs float32 @${total}: hit@1 ${row.int8.hit1.toFixed(2)} vs ${row.float32.hit1.toFixed(2)}, hit@5 ${row.int8.hit5.toFixed(2)} vs ${row.float32.hit5.toFixed(2)}, MRR ${row.int8.mrr.toFixed(3)} vs ${row.float32.mrr.toFixed(3)}, top-5 overlap ${row.top5OverlapMean.toFixed(3)}, vectors ${row.vectorMBFloat32.toFixed(1)} MB -> ${row.vectorMBInt8.toFixed(1)} MB`,
  );
  useDb('rag.db');
}
