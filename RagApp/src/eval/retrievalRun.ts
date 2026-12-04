import qdata from './questions.json';
import hardData from './questions_hard.json';
import covidData from './questions_covid.json';
import {getDb, useDb} from '../db';
import {addDocument, chunksToEmbed, latestDocId, setEmbedding} from '../db/repo';
import {chunkPages, chunkParentChild} from '../ingest/chunker';
import {extractPages, kindOf} from '../ingest/extract';
import {bm25Search, hybridSearch, vectorSearch, type Hit, type Mode} from '../rag/search';
import type {Embedder} from '../rag/embedder';
import {aggregateRetrieval, evidenceCoverage, firstHitRank, median, type EvalQuestion} from './metrics';

export const EVAL_DIR = '/storage/emulated/0/Android/data/com.ragapp/files/eval/'; // external app dir: adb push works on a release build
export const EVAL_DB = 'eval.db';
export const questions = qdata.questions as EvalQuestion[];
const docNames = qdata.docs as string[];

/** A document set plus its questions. `hard` = near-duplicate manuals and country policies. */
export type Corpus = {name: string; dir: string; docs: string[]; questions: EvalQuestion[]};
export const MAIN_CORPUS: Corpus = {name: 'main', dir: EVAL_DIR, docs: docNames, questions};
export const HARD_CORPUS: Corpus = {
  name: 'hard',
  dir: '/storage/emulated/0/Android/data/com.ragapp/files/eval_hard/',
  docs: hardData.docs as string[],
  questions: hardData.questions as EvalQuestion[],
};

/** RAGBench covidqa: real scientific passages as .md files, 59 questions. Files live in the app's external files dir (adb push works on a release build). */
export const COVID_CORPUS: Corpus = {
  name: 'covid',
  dir: '/storage/emulated/0/Android/data/com.ragapp/files/eval_covid/',
  docs: covidData.docs as string[],
  questions: covidData.questions as EvalQuestion[],
};

export const CHUNK_SIZES = [200, 400, 800];
const MODES: Mode[] = ['bm25', 'vector', 'hybrid'];
const K = 5;

/** Emit a machine-readable line that can be collected with `adb logcat -s ReactNativeJS`. */
const emit = (tag: string, obj: unknown) => console.log(`EVAL_${tag} ${JSON.stringify(obj)}`);

export async function ingestEvalDocs(chunkSize: number, embedder: Embedder, dbName: string = EVAL_DB, parentRatio = 0, corpus: Corpus = MAIN_CORPUS) {
  useDb(dbName);
  const db = getDb();
  db.executeSync('DELETE FROM documents');
  const overlap = Math.round(chunkSize * 0.15);
  let chunks = 0;
  let ingestMs = 0;
  let embedMs = 0;
  for (const name of corpus.docs) {
    const t0 = Date.now();
    const pages = await extractPages('file://' + corpus.dir + name, name);
    const cs = parentRatio
      ? chunkParentChild(pages, {childSize: chunkSize, parentSize: chunkSize * parentRatio})
      : chunkPages(pages, {chunkSize, overlap});
    addDocument(name, kindOf(name), null, cs);
    ingestMs += Date.now() - t0;
    chunks += cs.length;
    const id = latestDocId(name)!;
    const t1 = Date.now();
    for (const c of chunksToEmbed(id)) {
      setEmbedding(c.id, await embedder.embed(c.text), embedder.name);
    }
    embedMs += Date.now() - t1;
  }
  return {chunkSize, overlap, parentRatio, chunks, ingestMs, embedMs};
}

/** What the model would read: the parent passage when there is one, once per parent, best K. */
function collapse(hits: Hit[]) {
  const seen = new Set<string>();
  const out: {file: string; text: string}[] = [];
  for (const h of hits) {
    const text = h.parent ?? h.text;
    if (!seen.has(text)) {
      seen.add(text);
      out.push({file: h.file, text});
    }
  }
  return out.slice(0, K);
}

async function runSearch(mode: Mode, query: string, embedder: Embedder, pool: number) {
  if (mode === 'bm25') {
    return collapse(bm25Search(query, pool));
  }
  const vec = await embedder.embedQuery(query);
  return collapse(mode === 'vector' ? vectorSearch(vec, embedder.name, pool) : hybridSearch(query, vec, embedder.name, pool));
}

/** Retrieval benchmark: every answerable question, three modes, three chunk sizes. No LLM needed. */
export async function runRetrievalEval(
  embedder: Embedder,
  log: (s: string) => void,
  opts: {parentRatio?: number; sizes?: number[]; corpus?: Corpus} = {},
) {
  const parentRatio = opts.parentRatio ?? 0;
  const corpus = opts.corpus ?? MAIN_CORPUS;
  const byId = new Map(corpus.questions.map(q => [q.id, q]));
  const answerable = corpus.questions.filter(q => q.type !== 'unanswerable');
  const summary: any[] = [];
  for (const size of opts.sizes ?? CHUNK_SIZES) {
    log(`chunk ${size}: ingesting...`);
    const ing = await ingestEvalDocs(size, embedder, EVAL_DB, parentRatio, corpus);
    emit('INGEST', {embedder: embedder.name, corpus: corpus.name, ...ing});
    log(`chunk ${size}: ${ing.chunks} chunks, ingest ${ing.ingestMs} ms, embed ${ing.embedMs} ms`);
    for (const mode of MODES) {
      // follow-ups are run twice: raw (elliptical) and with the previous question prepended (oracle context)
      const variants: {label: string; qs: {q: EvalQuestion; text: string}[]}[] = [
        {label: 'main', qs: answerable.filter(q => q.type !== 'followup').map(q => ({q, text: q.q}))},
        {label: 'followup_raw', qs: answerable.filter(q => q.type === 'followup').map(q => ({q, text: q.q}))},
        {
          label: 'followup_ctx',
          qs: answerable.filter(q => q.type === 'followup').map(q => ({q, text: byId.get(q.follow_of!)!.q + ' ' + q.q})),
        },
      ];
      const perQ: Record<string, number | null> = {};
      const result: Record<string, any> = {};
      const times: number[] = [];
      for (const v of variants) {
        const ranks: (number | null)[] = [];
        const cov: number[] = [];
        for (const {q, text} of v.qs) {
          const t0 = Date.now();
          const hits = await runSearch(mode, text, embedder, parentRatio ? K * 4 : K);
          times.push(Date.now() - t0);
          const r = firstHitRank(hits, q.evidence);
          ranks.push(r);
          cov.push(evidenceCoverage(hits, q.evidence, K));
          perQ[`${v.label}:${q.id}`] = r;
        }
        result[v.label] = aggregateRetrieval(ranks, cov);
      }
      // by question type (main variant only)
      const byType: Record<string, any> = {};
      for (const t of ['exact', 'paraphrase', 'multi']) {
        const ranks = variants[0].qs.filter(x => x.q.type === t).map(x => perQ[`main:${x.q.id}`]);
        byType[t] = aggregateRetrieval(ranks);
      }
      const row = {embedder: embedder.name, corpus: corpus.name, arm: parentRatio ? `parent x${parentRatio}` : 'flat', chunkSize: size, mode, chunks: ing.chunks, medianQueryMs: median(times), ...result, byType};
      summary.push(row);
      emit('ROW', row);
      emit('PERQ', {chunkSize: size, mode, ranks: perQ});
      const m = result.main;
      log(
        `chunk ${size} ${mode}: hit@1 ${m.hit1.toFixed(2)} hit@3 ${m.hit3.toFixed(2)} hit@5 ${m.hit5.toFixed(2)} MRR ${m.mrr.toFixed(
          2,
        )} | followup raw ${result.followup_raw.hit5.toFixed(2)} ctx ${result.followup_ctx.hit5.toFixed(2)} | ${median(times)} ms/q`,
      );
    }
  }
  emit('DONE', {rows: summary.length});
  useDb('rag.db');
  return summary;
}
