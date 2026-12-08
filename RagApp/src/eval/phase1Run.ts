// Phase 1 (docs/VOICE_RAG_PLAN.md): find a chat-model profile that fits a 4 GB phone. Each arm changes one thing so the
// saving can be attributed: embedder (Gemma -> MiniLM), context + KV cache (2k f16 -> 1k q8_0), quantization, model size.
// Per arm: 10 timed voice turns (TTFA + memory, same as the Phase 0 bench) and a 30-question accuracy subset in voice mode.
// Results are P1_ARM lines (evalset/report_phase1.py). Finished arms are remembered, so a killed run resumes.
import {getDb, useDb} from '../db';
import {ask, embedder, lastLoadLog, loadLlm, type KvCache} from '../rag/engine';
import type {Turn} from '../rag/prompt';
import {adoptPushedModels, listModelFiles} from '../models/files';
import {activateEmbedder} from '../models/manager';
import {exitReasons, logLine, logMem, startPeak, stopPeak} from '../voice/turnLog';
import {percentile} from '../voice/timing';
import {benchTurns} from './voiceBench';
import {pickSubset} from './generationRun';
import {keywordScore, referenceRecall} from './metrics';
import {ingestEvalDocs, MAIN_CORPUS} from './retrievalRun';

export type Arm = {id: string; file: string; nCtx: number; kv: KvCache; embed: 'gemma' | 'minilm'};

export const PHASE1_ARMS: Arm[] = [
  {id: 'ref-2b-q4-2k-f16-gemma', file: 'Qwen3.5-2B-Q4_K_M.gguf', nCtx: 2048, kv: 'f16', embed: 'gemma'},
  {id: '2b-q4-2k-f16-minilm', file: 'Qwen3.5-2B-Q4_K_M.gguf', nCtx: 2048, kv: 'f16', embed: 'minilm'},
  {id: '2b-q4-1k-q8-minilm', file: 'Qwen3.5-2B-Q4_K_M.gguf', nCtx: 1024, kv: 'q8_0', embed: 'minilm'},
  {id: '2b-q3km-1k-q8-minilm', file: 'Qwen3.5-2B-Q3_K_M.gguf', nCtx: 1024, kv: 'q8_0', embed: 'minilm'},
  {id: '2b-iq2m-1k-q8-minilm', file: 'Qwen3.5-2B-UD-IQ2_M.gguf', nCtx: 1024, kv: 'q8_0', embed: 'minilm'},
  {id: '0.8b-q4-1k-q8-minilm', file: 'Qwen3.5-0.8B-Q4_K_M.gguf', nCtx: 1024, kv: 'q8_0', embed: 'minilm'},
];

const CHUNK = 800; // Library default
const DONE_KEY = 'phase1Done';
const RUN_KEY = 'phase1Run';
const setting = (k: string): string | null => {
  const r = getDb().executeSync('SELECT value FROM settings WHERE key = ?', [k]).rows as any[];
  return r.length ? r[0].value : null;
};
const put = (k: string, v: string | null) => getDb().executeSync('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [k, v]);

/** Forget finished arms so the next sweep starts from the first arm. */
export function resetPhase1(): void {
  useDb('rag.db');
  put(DONE_KEY, null);
  put(RUN_KEY, null);
}

type Acc = {correct: number; n: number; byType: Record<string, [number, number]>; overRefusals: number; hallucinated: number; totalMs: number[]; tps: number[]; promptTokens: number[]};

/** The 30-question stratified subset, answered the way a voice turn answers (brief prompt, k 2). */
async function accuracy(arm: Arm, run: string, log: (s: string) => void): Promise<Acc> {
  const byId = new Map(MAIN_CORPUS.questions.map(q => [q.id, q]));
  const qs = pickSubset(MAIN_CORPUS.questions);
  const a: Acc = {correct: 0, n: 0, byType: {}, overRefusals: 0, hallucinated: 0, totalMs: [], tps: [], promptTokens: []};
  for (const q of qs) {
    const history: Turn[] = [];
    if (q.follow_of) {
      const parent = byId.get(q.follow_of)!;
      history.push({question: parent.q, answer: parent.evidence[0]?.text ?? ''});
    }
    let row: any;
    try {
      const r = await ask({question: q.q, history, brief: true});
      const answerable = q.type !== 'unanswerable';
      const recall = q.reference ? referenceRecall(r.answer, q.reference) : null;
      const ok = answerable ? !r.notFound && (recall !== null ? recall >= 0.5 : keywordScore(r.answer, q.keywords)) : r.notFound;
      a.correct += ok ? 1 : 0;
      a.overRefusals += answerable && r.notFound ? 1 : 0;
      a.hallucinated += !answerable && !r.notFound ? 1 : 0;
      a.totalMs.push(r.totalMs);
      a.tps.push(r.tokensPerSec);
      if (r.promptTokens) {
        a.promptTokens.push(r.promptTokens);
      }
      const t = (a.byType[q.type] ??= [0, 0]);
      t[0] += ok ? 1 : 0;
      t[1] += 1;
      row = {run, arm: arm.id, id: q.id, type: q.type, q: q.q, answer: r.answer, auto: ok, notFound: r.notFound, ttftMs: r.ttftMs, totalMs: r.totalMs, promptTokens: r.promptTokens ?? null, tps: Math.round(r.tokensPerSec * 10) / 10};
    } catch (e: any) {
      row = {run, arm: arm.id, id: q.id, type: q.type, error: e?.message ?? String(e)};
    }
    a.n++;
    logLine('P1_GEN', row);
    log(`${arm.id} acc ${a.n}/${qs.length} ${q.id} ${row.auto ? 'ok' : row.error ? 'ERR' : 'x'}`);
  }
  return a;
}

const median = (xs: number[]) => percentile(xs, 50);
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null);

export async function runPhase1(log: (s: string) => void, arms = PHASE1_ARMS): Promise<void> {
  useDb('rag.db');
  const run = setting(RUN_KEY) ?? `p1-${Date.now()}`;
  put(RUN_KEY, run);
  const done = new Set<string>(JSON.parse(setting(DONE_KEY) ?? '[]'));
  logLine('P1_EXIT', {run, exits: await exitReasons(5)});

  const moved = await adoptPushedModels().catch(() => [] as string[]);
  if (moved.length) {
    log(`moved pushed models into the app: ${moved.join(', ')}`);
  }
  const files = await listModelFiles();
  const find = (re: RegExp) => files.find(f => re.test(f.name));
  const embedFiles = {gemma: find(/embeddinggemma/i), minilm: find(/minilm/i)};
  for (const arm of arms) {
    if (!files.some(f => f.name === arm.file)) {
      throw new Error(`missing model file ${arm.file}: push it to <external app dir>/models/`);
    }
    if (!embedFiles[arm.embed]) {
      throw new Error(`missing ${arm.embed} embedding model`);
    }
  }

  let ingestedWith: string | null = null;
  for (const arm of arms) {
    if (done.has(arm.id)) {
      log(`skip ${arm.id} (done in this run)`);
      continue;
    }
    log(`== arm ${arm.id}`);
    useDb('rag.db'); // settings live here
    const file = files.find(f => f.name === arm.file)!;
    await logMem('arm_start', {run, arm: arm.id});
    if (!embedder.loaded || !embedder.name.toLowerCase().includes(arm.embed === 'gemma' ? 'gemma' : 'minilm')) {
      await activateEmbedder(embedFiles[arm.embed]!);
    }
    const t0 = Date.now();
    await loadLlm(arm.nCtx, file.path, {kv: arm.kv, captureLog: true});
    const loadMs = Date.now() - t0;
    for (const line of lastLoadLog()) {
      logLine('P1_LOADLOG', {run, arm: arm.id, line}); // one per line: logcat cuts lines at ~4 KB
    }
    const loaded = await logMem('llm_loaded', {run, arm: arm.id});

    useDb('eval.db');
    try {
      if (ingestedWith !== embedder.name) {
        log(`ingesting eval docs at ${CHUNK} with ${embedder.name}...`);
        await ingestEvalDocs(CHUNK, embedder);
        ingestedWith = embedder.name;
      }
      const cfg = {run, arm: arm.id, source: 'file', stt: 'whisper', model: arm.file, embed: embedder.name, nCtx: arm.nCtx, kv: arm.kv, chunk: CHUNK};
      const bench = await benchTurns(cfg, 10, log);
      startPeak();
      const acc = await accuracy(arm, run, log);
      const accPeak = await stopPeak();
      const ttfa = bench.ttfaMs.filter((x): x is number => x != null);
      const result = {
        run, ...arm, bytes: file.bytes, loadMs, rssAfterLoadMb: loaded?.rssMb ?? null,
        ttfaMedianMs: median(ttfa), ttfaP90Ms: percentile(ttfa, 90),
        peakRssMb: Math.max(bench.peakRssMb, accPeak?.peakRssMb ?? 0),
        minAvailMb: Math.min(bench.minAvailMb, accPeak && accPeak.minAvailMb >= 0 ? accPeak.minAvailMb : Infinity),
        correct: acc.correct, n: acc.n, byType: acc.byType, overRefusals: acc.overRefusals, hallucinated: acc.hallucinated,
        answerMsAvg: avg(acc.totalMs), tpsAvg: acc.tps.length ? Math.round((acc.tps.reduce((s, x) => s + x, 0) / acc.tps.length) * 10) / 10 : null,
        promptTokensAvg: avg(acc.promptTokens),
      };
      logLine('P1_ARM', result);
      log(`${arm.id}: ${acc.correct}/${acc.n} correct, TTFA median ${result.ttfaMedianMs} ms, peak RSS ${result.peakRssMb} MB`);
    } finally {
      useDb('rag.db');
    }
    done.add(arm.id);
    put(DONE_KEY, JSON.stringify([...done]));
  }
  logLine('P1_DONE', {run});
  log('phase 1 sweep done; collect with: adb logcat -d -s ReactNativeJS | grep -E "P1_|VOICE_"');
}
