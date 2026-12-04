import {getDb, useDb} from '../db';
import {addDocument, chunksToEmbed, latestDocId, setEmbedding} from '../db/repo';
import type {Embedder} from '../rag/embedder';
import {rrf} from '../rag/fusion';
import {bm25Search, type Hit} from '../rag/search';
import {resetVec0, syncVec0, vectorSearchBrutePaged, vectorSearchSqliteVec, vectorSearchVec0} from '../rag/vecsearch';
import {aggregateRetrieval, evidenceCoverage, firstHitRank, median} from './metrics';
import {ingestEvalDocs, questions} from './retrievalRun';
import {synthDocument} from './synth';

export const SCALE_DB = 'scale.db';
const K = 5;
const CHUNKS_PER_SYNTH_DOC = 50;
const emit = (tag: string, obj: unknown) => console.log(`EVAL_${tag} ${JSON.stringify(obj)}`);
const count = (sql: string) => (getDb().executeSync(sql).rows[0] as any).n as number;
const time = <T,>(f: () => T): [T, number] => {
  const t0 = Date.now();
  const r = f();
  return [r, Date.now() - t0];
};

function hybridFrom(lex: Hit[], vec: Hit[], k: number): Hit[] {
  const byId = new Map<number, Hit>();
  [...lex, ...vec].forEach(h => byId.set(h.id, h));
  return rrf([lex, vec], 60, k).map(r => ({...byId.get(r.id)!, score: r.score}));
}

/**
 * Grow scale.db to each tier (real eval docs + synthetic distractors, all really embedded), then measure
 * retrieval quality and search latency for each method. `fresh` wipes the DB first; otherwise it resumes.
 */
export async function runScaleEval(tiers: number[], fresh: boolean, embedder: Embedder, log: (s: string) => void) {
  useDb(SCALE_DB);
  if (fresh) {
    await ingestEvalDocs(400, embedder, SCALE_DB);
    resetVec0(384);
    log('scale.db reset with the 8 real documents');
  }
  const model = embedder.name;
  const main = questions.filter(q => q.type !== 'unanswerable' && q.type !== 'followup');
  const qvecs = new Map<string, Float32Array>();
  let queryEmbedMs: number[] = [];
  for (const q of main) {
    const t0 = Date.now();
    qvecs.set(q.id, await embedder.embedQuery(q.q));
    queryEmbedMs.push(Date.now() - t0);
  }

  for (const tier of tiers) {
    let insertMs = 0;
    let embedMs = 0;
    let docNo = count("SELECT COUNT(*) AS n FROM documents WHERE file_name LIKE 'synth_%'");
    const startChunks = count('SELECT COUNT(*) AS n FROM chunks');
    log(`tier ${tier}: growing from ${startChunks} chunks...`);
    let lastLog = Date.now();
    while (count('SELECT COUNT(*) AS n FROM chunks') < tier) {
      docNo++;
      const name = `synth_${String(docNo).padStart(5, '0')}.txt`;
      const need = Math.min(CHUNKS_PER_SYNTH_DOC, tier - count('SELECT COUNT(*) AS n FROM chunks'));
      const t0 = Date.now();
      addDocument(name, 'txt', null, synthDocument(docNo, need));
      insertMs += Date.now() - t0;
      const t1 = Date.now();
      for (const c of chunksToEmbed(latestDocId(name)!)) {
        setEmbedding(c.id, await embedder.embed(c.text), model);
      }
      embedMs += Date.now() - t1;
      if (Date.now() - lastLog > 60000) {
        lastLog = Date.now();
        const have = count('SELECT COUNT(*) AS n FROM chunks');
        log(`  ${have}/${tier} chunks (embed ${(embedMs / 1000).toFixed(0)} s)`);
        emit('SCALEPROG', {tier, have, embedMs});
      }
    }
    const chunks = count('SELECT COUNT(*) AS n FROM chunks');
    const [, vec0BuildMs] = time(() => syncVec0());
    const pragma = (name: string) => Number(Object.values(getDb().executeSync(`PRAGMA ${name}`).rows[0] as object)[0]);
    const dbBytes = pragma('page_count') * pragma('page_size');
    log(`tier ${tier}: ${chunks} chunks, grow ${((insertMs + embedMs) / 1000).toFixed(0)} s, db ${(dbBytes / 1e6).toFixed(1)} MB; measuring...`);

    // Quality (all methods exact, so vec0 and scan should agree; hybrid = bm25 + scan).
    const ranks: Record<string, (number | null)[]> = {bm25: [], vector: [], vec0: [], hybrid: []};
    const cov: Record<string, number[]> = {bm25: [], vector: [], vec0: [], hybrid: []};
    for (const q of main) {
      const v = qvecs.get(q.id)!;
      const lex = bm25Search(q.q, 20);
      const scan = vectorSearchSqliteVec(v, model, 20);
      const v0 = vectorSearchVec0(v, 20);
      const res: Record<string, Hit[]> = {bm25: lex, vector: scan, vec0: v0, hybrid: hybridFrom(lex, scan, 20)};
      for (const m of Object.keys(res)) {
        ranks[m].push(firstHitRank(res[m].slice(0, K), q.evidence));
        cov[m].push(evidenceCoverage(res[m], q.evidence, K));
      }
    }
    const quality = Object.fromEntries(Object.keys(ranks).map(m => [m, aggregateRetrieval(ranks[m], cov[m])]));

    // Latency (query embedding excluded) and agreement between implementations.
    const sample = main.slice(0, tier <= 10000 ? 20 : 8);
    const lat: Record<string, number[]> = {bm25: [], brute: [], scan: [], vec0: []};
    let agreeScan = 0;
    let agreeVec0 = 0;
    for (const q of sample) {
      const v = qvecs.get(q.id)!;
      const [, a] = time(() => bm25Search(q.q, K));
      const [br, b] = time(() => vectorSearchBrutePaged(v, model, K));
      const [sc, c] = time(() => vectorSearchSqliteVec(v, model, K));
      const [v0, d] = time(() => vectorSearchVec0(v, K));
      lat.bm25.push(a);
      lat.brute.push(b);
      lat.scan.push(c);
      lat.vec0.push(d);
      agreeScan += br[0]?.id === sc[0]?.id ? 1 : 0;
      agreeVec0 += br[0]?.id === v0[0]?.id ? 1 : 0;
    }
    const row = {
      tier, chunks, docs: count('SELECT COUNT(*) AS n FROM documents'), growSecs: Math.round((insertMs + embedMs) / 1000),
      insertMs, embedMs, embedMsPerChunk: Math.round((embedMs / Math.max(1, chunks - startChunks)) * 10) / 10,
      vec0BuildMs, dbBytes, queryEmbedMedianMs: median(queryEmbedMs),
      latencyMedianMs: {bm25: median(lat.bm25), bruteJs: median(lat.brute), sqliteVecScan: median(lat.scan), vec0: median(lat.vec0)},
      latencySample: sample.length, top1AgreeBruteVsScan: agreeScan / sample.length, top1AgreeBruteVsVec0: agreeVec0 / sample.length,
      quality,
    };
    emit('SCALE', row);
    const f = (x: number) => x.toFixed(2);
    log(
      `tier ${tier} ms/query: bm25 ${row.latencyMedianMs.bm25}, JS brute ${row.latencyMedianMs.bruteJs}, vec scan ${row.latencyMedianMs.sqliteVecScan}, vec0 ${row.latencyMedianMs.vec0}`,
    );
    log(
      `tier ${tier} hit@1/hit@5/MRR: bm25 ${f(quality.bm25.hit1)}/${f(quality.bm25.hit5)}/${f(quality.bm25.mrr)} | vector ${f(quality.vector.hit1)}/${f(quality.vector.hit5)}/${f(quality.vector.mrr)} | hybrid ${f(quality.hybrid.hit1)}/${f(quality.hybrid.hit5)}/${f(quality.hybrid.mrr)}`,
    );
  }
  emit('SCALEDONE', {tiers});
  useDb('rag.db');
}
