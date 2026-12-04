import {useDb} from '../db';
import {ask, getProvider, loadLlm, setProvider} from '../rag/engine';
import type {Embedder} from '../rag/embedder';
import type {PromptVariant, Turn} from '../rag/prompt';
import {ingestEvalDocs, MAIN_CORPUS, type Corpus} from './retrievalRun';
import {keywordScore, referenceRecall, type EvalQuestion} from './metrics';

const emit = (tag: string, obj: unknown) => console.log(`EVAL_${tag} ${JSON.stringify(obj)}`);

/** Quota per question type; questions are picked evenly spread over the list so every document is covered. */
const QUOTA: Record<string, number> = {exact: 8, paraphrase: 6, multi: 4, unanswerable: 6, followup: 6};

export function pickSubset(all: EvalQuestion[], quota = QUOTA): EvalQuestion[] {
  const out: EvalQuestion[] = [];
  for (const [type, n] of Object.entries(quota)) {
    const of = all.filter(q => q.type === type);
    const step = of.length / Math.min(n, of.length);
    for (let i = 0; i < Math.min(n, of.length); i++) {
      out.push(of[Math.floor(i * step)]);
    }
  }
  return out;
}

export type GenConfig = {
  label: string; // e.g. "qwen2.5-0.5b"
  modelPath: string;
  nCtx: number;
  variants: PromptVariant[];
  chunkSize: number;
  k: number;
  full?: boolean; // all questions instead of the subset
  parentRatio?: number; // >0: parent-child chunking, the model reads parent passages
  corpus?: Corpus;
  ollama?: {url: string; model: string}; // answer with this Ollama model instead of a phone model
};

export async function runGenerationEval(cfg: GenConfig, embedder: Embedder, log: (s: string) => void) {
  const corpus = cfg.corpus ?? MAIN_CORPUS;
  const byId = new Map(corpus.questions.map(q => [q.id, q]));
  const qs = cfg.full ? corpus.questions : pickSubset(corpus.questions);
  useDb('eval.db');
  if (!embedder.loaded) {
    await embedder.load();
  }
  log(`ingesting eval docs at ${cfg.chunkSize}...`);
  await ingestEvalDocs(cfg.chunkSize, embedder, undefined, cfg.parentRatio ?? 0, corpus);
  const savedProvider = getProvider();
  if (cfg.ollama) {
    setProvider({kind: 'ollama', url: cfg.ollama.url, model: cfg.ollama.model, ctx: cfg.nCtx});
    log(`using Ollama ${cfg.ollama.model} at ${cfg.ollama.url} (num_ctx ${cfg.nCtx})`);
  } else {
    log(`loading ${cfg.label} (n_ctx ${cfg.nCtx})...`);
    const tl = Date.now();
    await loadLlm(cfg.nCtx, cfg.modelPath);
    emit('GENLOAD', {model: cfg.label, nCtx: cfg.nCtx, loadMs: Date.now() - tl});
  }

  for (const variant of cfg.variants) {
    let ok = 0;
    let n = 0;
    for (const q of qs) {
      // Follow-ups get the previous turn as history: the parent question with its gold sentence as the answer.
      const history: Turn[] = [];
      if (q.follow_of) {
        const parent = byId.get(q.follow_of)!;
        history.push({question: parent.q, answer: parent.evidence[0]?.text ?? ''});
      }
      let row: any;
      try {
        const r = await ask({question: q.q, history, k: cfg.k, variant});
        if (cfg.ollama && r.note) {
          throw new Error(`Ollama unavailable, phone model answered instead: ${r.note}`); // never mix the two in one result
        }
        const answerable = q.type !== 'unanswerable';
        const recall = q.reference ? referenceRecall(r.answer, q.reference) : null;
        const correct = answerable ? !r.notFound && (recall !== null ? recall >= 0.5 : keywordScore(r.answer, q.keywords)) : r.notFound;
        row = {
          model: cfg.label, variant, nCtx: cfg.nCtx, chunkSize: cfg.chunkSize, k: cfg.k, corpus: corpus.name, parentRatio: cfg.parentRatio ?? 0,
          id: q.id, type: q.type, q: q.q, answer: r.answer, reference: q.reference, refRecall: recall === null ? undefined : Math.round(recall * 100) / 100, notFound: r.notFound, auto: correct,
          retrievalHit: answerable ? r.sources.some(s => q.evidence.some(e => s.file === e.doc && s.text.replace(/\s+/g, ' ').includes(e.text.replace(/\s+/g, ' ')))) : null,
          cited: r.cited, retried: r.retried, rewritten: r.rewritten,
          retrievalMs: r.retrievalMs, rewriteMs: r.rewriteMs, ttftMs: r.ttftMs, totalMs: r.totalMs,
          tokens: r.tokens, tps: Math.round(r.tokensPerSec * 10) / 10,
        };
        ok += correct ? 1 : 0;
      } catch (e: any) {
        row = {model: cfg.label, variant, id: q.id, type: q.type, error: e?.message ?? String(e)};
      }
      n++;
      emit('GEN', row);
      log(`${cfg.label}/${variant} ${n}/${qs.length} ${q.id} ${row.auto ? 'ok' : row.error ? 'ERR' : 'x'} (${row.totalMs ?? '-'} ms)`);
    }
    log(`== ${cfg.label} ${variant}: auto-correct ${ok}/${n}`);
  }
  emit('GENDONE', {model: cfg.label});
  setProvider(savedProvider);
  useDb('rag.db');
}
