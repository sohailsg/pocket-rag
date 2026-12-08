import {addNativeLogListener, initLlama, toggleNativeLog, type LlamaContext} from 'llama.rn';
import {Embedder} from './embedder';
import {safeStop} from './stop';
import {buildChatBody, ollamaChat, type Handle, type OllamaConfig} from './ollama';
import {bm25Search, hybridSearch, vectorSearch, type Hit, type SearchFilter} from './search';
import {fuseRanked} from './fusion';
import {chunksForDoc, listDocuments} from '../db/repo';
import {batchTexts, finalMessages, isSummaryRequest, mergeMessages, notesMessages, parseRequestedWords, pickDocument, planOutput, trimToSentence, wordCount, dedupeSentences} from './summary';
import {agentPrompt, buildAgentMessages, cleanReply, isAboutDocument, isSmallTalk, mergeChunks, pinBudgetChars, type AgentTurn} from './agent';
import type {Source} from './prompt';
import {buildMessages, buildRewriteMessages, cleanRewrite, expandFollowUpQuery, isCitationOnly, isNotFound, needsRewrite, parseCitations, quickConversationalReply, RETRY_NUDGE, type PromptVariant, type Turn} from './prompt';

export const LLM_PATH = '/data/data/com.ragapp/files/model.gguf';
export const embedder = new Embedder();

/**
 * Search used for answers. "vector" with EmbeddingGemma at chunk size 800 was best on the real COVID corpus
 * (hit@5 0.97, MRR 0.82 vs 0.92 / 0.75 hybrid) and tied or within 0.05 hit@1 on the two synthetic corpora.
 * Without an embedder the app falls back to keyword (BM25) search.
 */
export const SEARCH_MODE: 'vector' | 'hybrid' = 'vector';

/** 4 threads hits performance cores on mobile CPUs without thrashing efficiency cores. */
const N_THREADS = 4;
let llm: LlamaContext | null = null;
let llmCtx = 0;

let stopRequested = false;
/** Ask the running answer to stop. Safe to call at any time; the partial answer is returned with stopped = true. */
export function stopGeneration(): void {
  stopRequested = true;
  safeStop(llm);
  ollamaHandle?.abort();
}

/** Where answers are written: the model on this phone, or an Ollama server the user runs. */
export type Provider = {kind: 'device'} | {kind: 'ollama'; url: string; model: string; ctx: number};
let provider: Provider = {kind: 'device'};
let fallbackNote: string | null = null;
let ollamaHandle: Handle | null = null;
export const setProvider = (p: Provider) => {
  provider = p;
};
export const getProvider = () => provider;
/** True when a question can be answered now (a phone model is loaded, or an Ollama server is selected). */
export const canAnswer = () => llm !== null || provider.kind === 'ollama';
const effectiveCtx = () => (provider.kind === 'ollama' ? provider.ctx : llmCtx || 2048);

type GenOpts = {nPredict: number; temperature: number; penaltyRepeat?: number};
type Gen = {text: string; cut: boolean; promptTokens: number; tokens: number; tokensPerSec: number};

/** One model call, on the phone or on the Ollama server. A server that cannot be reached falls back to the phone model. */
async function generate(messages: any[], o: GenOpts, onToken?: (partial: string) => void): Promise<Gen> {
  if (provider.kind === 'ollama') {
    const cfg: OllamaConfig = {url: provider.url, model: provider.model};
    try {
      const r = await ollamaChat(cfg, buildChatBody(cfg, messages, {numPredict: o.nPredict, temperature: o.temperature, numCtx: provider.ctx, stop: STOP, repeatPenalty: o.penaltyRepeat}), onToken, h => {
        ollamaHandle = h;
      });
      return {text: r.text, cut: r.cut, promptTokens: r.promptTokens, tokens: r.tokens, tokensPerSec: r.tokensPerSec};
    } catch (e: any) {
      if (!llm || !/Cannot reach|too long/.test(e?.message ?? '')) {
        throw e;
      }
      fallbackNote = 'The Ollama server could not be reached, so the answer came from the model on this phone.';
    }
  }
  if (!llm) {
    throw new Error('No chat model loaded. Open the Models tab, add a .gguf model and press Load.');
  }
  let acc = '';
  const r = await llm.completion(
    {messages, n_predict: o.nPredict, temperature: o.temperature, stop: STOP, ...(o.penaltyRepeat ? {penalty_repeat: o.penaltyRepeat} : {}), ...NO_THINK},
    d => {
      acc += d.token;
      onToken?.(acc);
    },
  );
  return {text: (r.text || acc).trim(), cut: !!r.stopped_limit || !!r.truncated, promptTokens: r.timings?.prompt_n ?? 0, tokens: r.timings?.predicted_n ?? 0, tokensPerSec: r.timings?.predicted_per_second ?? 0};
}

export const llmLoaded = () => llm !== null;
export const llmContextSize = () => llmCtx;

/** KV cache precision. q8_0 halves the cache vs f16; llama.cpp needs flash attention for a quantized V cache. */
export type KvCache = 'f16' | 'q8_0';
export type LlmLoadOpts = {kv?: KvCache; captureLog?: boolean};
let llmKv: KvCache = 'f16';
export const llmKvCache = () => llmKv;
/** llama.cpp lines about flash attention / KV cache from the last load (only when captureLog was set). */
let loadLog: string[] = [];
export const lastLoadLog = () => loadLog;

export async function loadLlm(nCtx = 2048, path = LLM_PATH, opts: LlmLoadOpts = {}): Promise<void> {
  if (llm) {
    await llm.release();
    llm = null;
  }
  const kv = opts.kv ?? 'f16';
  loadLog = [];
  const sub = opts.captureLog ? addNativeLogListener((_l, text) => {
    // Skip llama_kv_cache's per-layer lines (one per layer; would overflow a logcat line).
    if (/flash|kv_cache|KV self|n_ctx|type_k|type_v|recurrent|RS buffer|CPU.*buffer size/i.test(text) && !/layer\s+\d+:/.test(text)) {
      loadLog.push(text.trim());
    }
  }) : null;
  if (sub) {
    await toggleNativeLog(true).catch(() => {});
  }
  try {
    llm = await initLlama({
      model: path,
      n_ctx: nCtx,
      n_gpu_layers: 0,
      n_parallel: 1,
      n_batch: 512,
      n_ubatch: 512,
      flash_attn_type: 'auto',
      use_mmap: true, // weights are paged in from the file, not copied into anonymous memory
      ...(kv === 'q8_0' ? {cache_type_k: 'q8_0', cache_type_v: 'q8_0'} : {}),
      ...(N_THREADS ? {n_threads: N_THREADS} : {}),
    });
  } finally {
    if (sub) {
      await toggleNativeLog(false).catch(() => {});
      sub.remove();
    }
  }
  llmCtx = nCtx;
  llmKv = kv;
}

export type AnswerResult = {
  answer: string;
  notFound: boolean;
  retried: boolean; // the first reply was only a citation, so the model was asked again
  rewritten: string | null;
  sources: Hit[]; // passages actually shown to the model, numbered [1..n]
  cited: number[];
  retrievalMs: number;
  rewriteMs: number;
  ttftMs: number;
  totalMs: number;
  tokens: number;
  tokensPerSec: number;
  mode: 'hybrid' | 'vector' | 'bm25';
  stopped: boolean; // the user pressed Stop; `answer` may be partial or empty
  summaryOf: string | null; // set when this was a whole-document summary of that file
  note: string | null; // e.g. the requested length did not fit the memory setting
  promptTokens?: number; // tokens the model had to read before answering
  cutOff: boolean; // ran out of tokens; the text was trimmed back to the last full sentence
};

export type AgentReply = {
  reply: string;
  /** What the model was sent for this turn; keep it in the history so the next turn extends the same prompt. */
  sent: string;
  usedDocs: boolean;
  sources: Source[];
  stopped: boolean;
  promptTokens?: number;
  tokens: number;
  tokensPerSec: number;
  ttftMs: number;
  totalMs: number;
};

type Knowledge = {files: string[]; docNames: string[]; docText: string | null; chars: number};

/** What the agent knows: the documents' names, and their whole text when it fits in the chat model's context. */
function agentKnowledge(): Knowledge {
  const files = listDocuments().map(d => d.file_name);
  const docNames = files.map(f => f.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' '));
  if (!files.length) {
    return {files, docNames, docText: null, chars: 0};
  }
  const parts = files.map(f => ({f, text: mergeChunks(chunksForDoc(f).map(c => c.text))}));
  const text = parts.length === 1 ? parts[0].text : parts.map(p => `# ${p.f}\n${p.text}`).join('\n\n');
  return {files, docNames, docText: text.length <= pinBudgetChars(effectiveCtx()) ? text : null, chars: text.length};
}

/** For the Talk screen: which documents the agent has, and whether it reads them whole or searches them. */
export function agentDocStatus(): {files: string[]; whole: boolean; chars: number; budget: number} {
  const k = agentKnowledge();
  return {files: k.files, whole: !!k.docText, chars: k.chars, budget: pinBudgetChars(effectiveCtx())};
}

/** The context size the on-device model needs to read the documents whole, when the current one is too small (else null). */
export function agentCtxNeeded(): number | null {
  if (!llm || provider.kind === 'ollama') {
    return null;
  }
  const k = agentKnowledge();
  if (!k.files.length || k.docText) {
    return null;
  }
  return [4096, 8192].find(n => n > effectiveCtx() && k.chars <= pinBudgetChars(n)) ?? null;
}

let agentWarm: Promise<unknown> | null = null;
/**
 * Start reading the persona (and the whole document) now, while the user is still speaking, so the first answer only
 * has to read the question. converse() waits for it: two model calls must never run at once.
 */
export function warmAgent(): void {
  if (!llm || provider.kind === 'ollama' || agentWarm) {
    return;
  }
  const k = agentKnowledge();
  const messages = [{role: 'system', content: agentPrompt(k.docNames, k.docText)}, {role: 'user', content: 'Hi'}];
  agentWarm = generate(messages, {nPredict: 1, temperature: 0})
    .catch(() => undefined)
    .finally(() => {
      agentWarm = null;
    });
}

/** The opening chunks of the most recent document: for "what is this about?" and when a search finds nothing. */
function openingNotes(files: string[], n = 3): Source[] {
  return files.length ? chunksForDoc(files[0]).slice(0, n).map(c => ({file: files[0], page: c.page, heading: c.heading, text: c.text})) : [];
}

/**
 * One turn of the voice agent: a natural reply that remembers the conversation. A document that fits is read whole
 * (no search); a bigger one is searched, and onSearch fires first (time to say "let me check").
 */
export async function converse(o: {
  utterance: string;
  history: AgentTurn[];
  onSearch?: () => void;
  onToken?: (partial: string) => void;
  onMark?: (m: 'retrieved' | 'firstToken') => void;
}): Promise<AgentReply> {
  if (!canAnswer()) {
    throw new Error('No chat model loaded. Open the Models tab and pick a chat model.');
  }
  const t0 = Date.now();
  if (agentWarm) {
    await agentWarm;
  }
  stopRequested = false;
  const k = agentKnowledge();
  const chat = isSmallTalk(o.utterance);
  const usedDocs = k.files.length > 0 && !chat;
  let notes: Source[] | null = null;
  if (usedDocs && !k.docText) {
    o.onSearch?.();
    if (isAboutDocument(o.utterance)) {
      notes = openingNotes(k.files);
    } else {
      // A short follow-up ("and on weekends?") is searched together with the previous question.
      const said = o.history.map(t => ({question: t.said, answer: t.answer}));
      const q = needsRewrite(said, o.utterance) ? expandFollowUpQuery(said, o.utterance) : o.utterance;
      const lists = [await searchHits(o.utterance, 3)];
      if (q !== o.utterance) {
        lists.push(await searchHits(q, 3));
      }
      const hits = lists.length === 1 ? lists[0].slice(0, 3) : fuseRanked(lists, 60, 3);
      notes = hits.length ? hits : openingNotes(k.files);
    }
  }
  o.onMark?.('retrieved');
  const {messages, sent} = buildAgentMessages({utterance: o.utterance, history: o.history, notes, docNames: k.docNames, docText: k.docText});
  const sources = notes ?? [];
  const done = (reply: string, extra: Partial<AgentReply> = {}): AgentReply => ({
    reply, sent, usedDocs, sources, stopped: stopRequested, tokens: 0, tokensPerSec: 0, ttftMs: 0, totalMs: Date.now() - t0, ...extra,
  });
  if (stopRequested) {
    return done('');
  }
  const g0 = Date.now();
  let first = 0;
  const res = await generate(messages, {nPredict: 90, temperature: 0.5, penaltyRepeat: 1.1}, partial => {
    if (!first) {
      first = Date.now();
      o.onMark?.('firstToken');
    }
    o.onToken?.(cleanReply(partial));
  });
  let reply = cleanReply(res.text);
  if (res.cut && !stopRequested) {
    reply = trimToSentence(reply);
  }
  return done(reply, {promptTokens: res.promptTokens || undefined, tokens: res.tokens, tokensPerSec: res.tokensPerSec, ttftMs: first ? first - g0 : 0});
}

async function searchHits(q: string, k: number, filter?: SearchFilter): Promise<Hit[]> {
  if (!embedder.loaded) {
    return bm25Search(q, Math.max(k, 6), filter);
  }
  const vec = await embedder.embedQuery(q);
  return SEARCH_MODE === 'vector' ? vectorSearch(vec, embedder.name, Math.max(k, 6), filter) : hybridSearch(q, vec, embedder.name, Math.max(k, 6), filter);
}

/** Qwen3.5-style models think before answering by default; that burns the token budget and is not wanted for RAG answers. */
const NO_THINK = {enable_thinking: false} as const;
const STOP = ['</s>', '<|im_end|>', '<|end_of_text|>', '<|eot_id|>', '<|endoftext|>', '<|end|>'];

export async function ask(o: {
  question: string;
  history: Turn[];
  k?: number;
  filter?: SearchFilter;
  variant?: PromptVariant;
  brief?: boolean;
  onToken?: (partial: string) => void;
  onStage?: (text: string) => void;
  /** Timing hooks for voice-turn measurement: search done, first model token. */
  onMark?: (m: 'retrieved' | 'firstToken') => void;
}): Promise<AnswerResult> {
  if (!canAnswer()) {
    throw new Error('No chat model loaded. Open the Models tab, add a .gguf model and press Load.');
  }
  const t0 = Date.now();
  stopRequested = false;
  fallbackNote = null;
  let query = o.question;
  let rewritten: string | null = null;
  let rewriteMs = 0;
  let retrievalMs = 0;
  let sources: Hit[] = [];
  const mode: 'hybrid' | 'vector' | 'bm25' = embedder.loaded ? SEARCH_MODE : 'bm25';
  const stoppedResult = (answer = ''): AnswerResult => ({
    answer, notFound: false, retried: false, rewritten, sources, cited: [], retrievalMs, rewriteMs,
    ttftMs: 0, totalMs: Date.now() - t0, tokens: 0, tokensPerSec: 0, mode, stopped: true, summaryOf: null, note: null, cutOff: false,
  });

  if (isSummaryRequest(o.question)) {
    const docName = pickDocument(o.question, listDocuments());
    if (docName) {
      return summarize(o.question, docName, t0, o.onStage, o.onToken);
    }
  }

  if (o.brief) {
    const docs = listDocuments();
    const quick = quickConversationalReply(o.question, docs.length > 0);
    const instant =
      quick ??
      (docs.length === 0
        ? "You haven't imported any documents yet. Open the Library tab to add a file, then ask me about it."
        : null);
    if (instant) {
      o.onToken?.(instant);
      return {
        answer: instant,
        notFound: false,
        retried: false,
        rewritten: null,
        sources: [],
        cited: [],
        retrievalMs: 0,
        rewriteMs: 0,
        ttftMs: Date.now() - t0,
        totalMs: Date.now() - t0,
        tokens: 0,
        tokensPerSec: 0,
        mode,
        stopped: false,
        summaryOf: null,
        note: null,
        cutOff: false,
      };
    }
  }

  // 1) Multi-turn: resolve follow-ups. In brief/voice mode, expand locally in 0 ms to preserve the LLM KV cache.
  if (needsRewrite(o.history, o.question)) {
    if (o.brief) {
      rewritten = expandFollowUpQuery(o.history, o.question);
    } else {
      const r0 = Date.now();
      const r = await generate(buildRewriteMessages(o.history, o.question), {nPredict: 48, temperature: 0});
      query = cleanRewrite(r.text, o.question);
      rewritten = query;
      rewriteMs = Date.now() - r0;
      if (stopRequested) {
        return stoppedResult();
      }
    }
  }

  // 2) Retrieve.
  const k = o.k ?? (o.brief ? 2 : 4);
  const s0 = Date.now();
  const searchOne = async (q: string): Promise<Hit[]> => {
    if (!embedder.loaded) {
      return bm25Search(q, Math.max(k, 6), o.filter);
    }
    const vec = await embedder.embedQuery(q);
    return SEARCH_MODE === 'vector'
      ? vectorSearch(vec, embedder.name, Math.max(k, 6), o.filter)
      : hybridSearch(q, vec, embedder.name, Math.max(k, 6), o.filter);
  };
  // Search with the original question too, so a poor rewrite cannot derail retrieval.
  const lists = [await searchOne(o.question)];
  if (rewritten && rewritten.toLowerCase() !== o.question.toLowerCase()) {
    lists.push(await searchOne(rewritten));
  }
  const hits: Hit[] = lists.length === 1 ? lists[0].slice(0, k) : fuseRanked(lists, 60, k);
  retrievalMs = Date.now() - s0;
  o.onMark?.('retrieved');
  if (stopRequested) {
    return stoppedResult();
  }

  // 3) Generate with a strict, cited prompt. Leave room for the answer in the context window.
  // Parent-child chunking: show the model the larger parent passage (skipped in brief voice mode for low latency).
  const seen = new Set<string>();
  const ctxHits = hits
    .map(h => ({...h, text: o.brief ? h.text : (h.parent ?? h.text)}))
    .filter(h => (seen.has(h.text) ? false : (seen.add(h.text), true)));
  const fullBudget = Math.max(600, Math.floor((effectiveCtx() - 600) * 3));
  const budgetChars = o.brief ? Math.min(1200, fullBudget) : fullBudget;
  const {messages, used} = buildMessages({
    question: o.question,
    sources: ctxHits,
    history: o.history,
    historyTurns: o.brief ? 1 : 2,
    maxContextChars: budgetChars,
    variant: o.variant ?? (o.brief ? 'voice' : 'fewshot'),
    brief: o.brief,
  });
  const used_hits = ctxHits.slice(0, used.length);
  sources = used_hits;
  const g0 = Date.now();
  let first = 0;
  const res = await generate(messages, {nPredict: o.brief ? 110 : 400, temperature: 0.1}, partial => {
    if (!first) {
      first = Date.now();
      o.onMark?.('firstToken');
    }
    o.onToken?.(partial);
  });
  let answer = res.text.trim();
  const cutOff = res.cut;
  if (cutOff && !stopRequested) {
    answer = trimToSentence(answer);
  }
  if (stopRequested) {
    return {...stoppedResult(answer), ttftMs: first ? first - g0 : 0, tokens: res.tokens, tokensPerSec: res.tokensPerSec};
  }
  let retried = false;
  if (isCitationOnly(answer)) {
    // Degenerate reply such as "[1]": ask once more, explicitly requesting a sentence.
    retried = true;
    const again = await generate([...messages, {role: 'assistant', content: answer || '[1]'}, {role: 'user', content: RETRY_NUDGE}], {nPredict: 300, temperature: 0.3});
    if (!isCitationOnly(again.text.trim())) {
      answer = again.text.trim();
    }
  }
  const tokens = res.tokens;
  return {
    answer,
    notFound: isNotFound(answer),
    retried,
    rewritten,
    sources: used_hits,
    cited: parseCitations(answer, used_hits.length),
    retrievalMs,
    rewriteMs,
    ttftMs: first ? first - g0 : 0,
    totalMs: Date.now() - t0,
    tokens,
    tokensPerSec: res.tokensPerSec,
    mode,
    promptTokens: res.promptTokens || undefined,
    stopped: false,
    summaryOf: null,
    note: fallbackNote,
    cutOff,
  };
}

/**
 * Map-reduce summary of one whole document: condense it part by part (in reading order), merge the notes if they
 * are still too long, then write the final summary with a token budget that fits the context window.
 */
async function summarize(
  question: string,
  docName: string,
  t0: number,
  onStage?: (t: string) => void,
  onToken?: (p: string) => void,
): Promise<AnswerResult> {
  const mode: 'hybrid' | 'vector' | 'bm25' = embedder.loaded ? SEARCH_MODE : 'bm25';
  const base = (): AnswerResult => ({
    answer: '', notFound: false, retried: false, rewritten: null, sources: [], cited: [], retrievalMs: 0, rewriteMs: 0,
    ttftMs: 0, totalMs: Date.now() - t0, tokens: 0, tokensPerSec: 0, mode, stopped: false, summaryOf: docName, note: null, cutOff: false,
  });
  const texts = chunksForDoc(docName).map(c => c.text.trim()).filter(Boolean);
  if (!texts.length) {
    return {...base(), answer: NOT_FOUND_EMPTY};
  }
  const docWords = texts.reduce((n, t) => n + wordCount(t), 0);
  const asked = parseRequestedWords(question);
  const plan = planOutput(asked, effectiveCtx(), docWords);
  const note = plan.capped
    ? `Shortened to about ${plan.words} words so it fits the memory setting${asked ? ` (you asked for ${asked})` : ''}. Choose "More" or "Most" memory in Models for longer summaries.`
    : asked && plan.words < asked * 0.95
      ? `The document has only about ${docWords} words, so the summary is about ${plan.words} words; a longer one would just repeat it.`
      : null;
  const run = async (messages: any[], nPredict: number, stream?: (p: string) => void) => {
    const r = await generate(messages, {nPredict, temperature: 0.2, penaltyRepeat: 1.2}, stream);
    return {text: r.text, cut: r.cut, tokens: r.tokens};
  };
  // Input per call: window minus instructions (~250) and the notes it writes (~300) tokens, 3 chars per token.
  const inChars = Math.max(800, Math.floor((effectiveCtx() - 600) * 3));
  let level = batchTexts(texts, inChars);
  const total = level.length;
  let notes: string[] = [];
  for (let i = 0; i < level.length; i++) {
    onStage?.(`Reading part ${i + 1} of ${total}…`);
    const r = await run(notesMessages(level[i], i + 1, total), 300);
    if (stopRequested) {
      return {...base(), stopped: true};
    }
    notes.push(trimToSentence(r.text));
  }
  // Notes too long for the final call: condense them further until they fit.
  for (let pass = 0; pass < 4 && notes.join('\n').length > plan.notesChars && notes.length > 1; pass++) {
    const groups = batchTexts(notes, Math.min(inChars, plan.notesChars));
    const next: string[] = [];
    for (let i = 0; i < groups.length; i++) {
      onStage?.(`Condensing notes ${i + 1} of ${groups.length}…`);
      const r = await run(mergeMessages(groups[i]), 300);
      if (stopRequested) {
        return {...base(), stopped: true};
      }
      next.push(trimToSentence(r.text));
    }
    notes = next;
  }
  let joined = notes.join('\n');
  if (joined.length > plan.notesChars) {
    joined = joined.slice(0, plan.notesChars);
  }
  onStage?.('Writing the summary…');
  const g0 = Date.now();
  const fin = await run(finalMessages(question, joined, plan.words), plan.tokens, onToken);
  const answer = dedupeSentences(fin.cut ? trimToSentence(fin.text) : fin.text);
  const stopped = stopRequested;
  const secs = (Date.now() - g0) / 1000;
  return {
    ...base(), answer, stopped, cutOff: fin.cut, tokens: fin.tokens, tokensPerSec: secs ? fin.tokens / secs : 0,
    totalMs: Date.now() - t0, note: note ?? (wordCount(answer) < plan.words * 0.5 ? 'The small model wrote a shorter summary than requested. Ask again for more detail on specific parts.' : null),
  };
}

const NOT_FOUND_EMPTY = 'That document has no readable text to summarise.';
