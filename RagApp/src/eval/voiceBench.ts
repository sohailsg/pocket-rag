// Phase 0 baseline: a reproducible 10-turn voice session from pre-recorded questions (eval/wav/<id>.wav), run through the
// same path as hands-free Chat (whisper -> search -> brief answer -> sentence-streamed TTS), with stage timing and memory.
import {useDb} from '../db';
import {ask, embedder, llmContextSize, llmLoaded} from '../rag/engine';
import type {Turn} from '../rag/prompt';
import {adoptPushedModels, listModelFiles} from '../models/files';
import {isEmbeddingModel} from '../models/names';
import {activateChat, activateEmbedder, currentModels} from '../models/manager';
import {transcribeFile, warmUpStt} from '../voice/stt';
import {hasSpoken, NOTHING_SPOKEN} from '../voice/speakable';
import {speakRemaining, speakStreaming, warmUpTts, whenSilent} from '../voice/tts';
import {wordErrors} from '../voice/wer';
import {exitReasons, logLine, logMem, VoiceTurn} from '../voice/turnLog';
import {EVAL_DIR, ingestEvalDocs, MAIN_CORPUS} from './retrievalRun';

/** Chunk size the Library imports with by default (LibraryScreen), so the bench searches the same way the app does. */
const APP_CHUNK = 800;

/** Ten questions spread over the 40 that have recordings (every 4th), so all eval documents are covered. */
export function benchQuestions(all = MAIN_CORPUS.questions, n = 10) {
  const recorded = all.filter(q => !q.follow_of).slice(0, 40);
  const step = recorded.length / n;
  return Array.from({length: Math.min(n, recorded.length)}, (_, i) => recorded[Math.floor(i * step)]);
}

/** Loads the saved/default models if nothing is loaded yet: EmbeddingGemma (else MiniLM) and Qwen3.5-2B (else any chat model) at 2k. */
export async function ensureModels(log: (s: string) => void): Promise<void> {
  const adopted = await adoptPushedModels().catch(() => [] as string[]);
  if (adopted.length) {
    log(`moved pushed models into the app: ${adopted.join(', ')}`);
  }
  const files = await listModelFiles();
  if (!embedder.loaded) {
    const e = files.find(f => isEmbeddingModel(f.name) && /embeddinggemma/i.test(f.name)) ?? files.find(f => isEmbeddingModel(f.name));
    if (!e) {
      throw new Error('No embedding model installed (Models tab).');
    }
    log(`loading ${e.name}...`);
    await activateEmbedder(e);
  }
  if (!llmLoaded()) {
    const chats = files.filter(f => !isEmbeddingModel(f.name) && /\.gguf$/i.test(f.name));
    const c = chats.find(f => /qwen3\.5-2b/i.test(f.name)) ?? chats[0];
    if (!c) {
      throw new Error('No chat model installed (Models tab).');
    }
    log(`loading ${c.name} (n_ctx 2048)...`);
    await activateChat(c, 2048);
  }
}

export async function runVoiceBench(log: (s: string) => void, n = 10): Promise<void> {
  const run = `vb${Date.now()}`;
  const exits = await exitReasons(5);
  logLine('VOICE_EXIT', {run, exits});
  const lowKills = exits.filter(e => e.reason === 'low_memory').length;
  log(`recent app exits: ${exits.map(e => e.reason).join(', ') || 'none'}${lowKills ? ` (${lowKills} low-memory kill)` : ''}`);
  await logMem('start', {run});

  await ensureModels(log);
  await logMem('models_loaded', {run, model: currentModels().chat, embed: currentModels().embed, nCtx: llmContextSize()});

  useDb('eval.db');
  try {
    log(`ingesting eval docs at ${APP_CHUNK}...`);
    await ingestEvalDocs(APP_CHUNK, embedder);
    await logMem('ingested', {run});

    const models = currentModels();
    const cfg = {run, source: 'file', stt: 'whisper', model: models.chat, embed: models.embed, nCtx: llmContextSize(), chunk: APP_CHUNK};
    await benchTurns(cfg, n, log);
    await logMem('end', {run});
    logLine('VOICE_BENCH', {...cfg, phase: 'done'});
    log('voice bench done; collect with: adb logcat -d -s ReactNativeJS | grep VOICE_');
  } finally {
    useDb('rag.db');
  }
}

export type TurnSummary = {ttfaMs: (number | null)[]; peakRssMb: number; minAvailMb: number};

/**
 * The timed turns themselves; models must be loaded and eval docs ingested into the current db. `cfg` is copied into
 * every VOICE_TURN line (it must include `run`). Returns the TTFA of each turn and the memory peak over all turns.
 */
export async function benchTurns(cfg: Record<string, unknown>, n: number, log: (s: string) => void): Promise<TurnSummary> {
  const run = cfg.run;
  const out: TurnSummary = {ttfaMs: [], peakRssMb: 0, minAvailMb: Infinity};
  // The Chat tab warms both engines when it opens; do the same so turn 1 is not charged for loading them.
  warmUpTts();
  warmUpStt();
  const qs = benchQuestions(MAIN_CORPUS.questions, n);
  await transcribeFile(`${EVAL_DIR}wav/${qs[0].id}.wav`);
  await logMem('voice_warm', {run});

  logLine('VOICE_BENCH', {...cfg, phase: 'start', turns: qs.length});
  const history: Turn[] = [];
  for (const [i, q] of qs.entries()) {
    const turn = new VoiceTurn({...cfg, turn: i + 1, id: q.id});
    turn.onMem = m => {
      out.peakRssMb = Math.max(out.peakRssMb, m.peakRssMb ?? 0);
      out.minAvailMb = Math.min(out.minAvailMb, m.minAvailMb ?? Infinity);
    };
    turn.mark('speechEnd');
    const heard = await transcribeFile(`${EVAL_DIR}wav/${q.id}.wav`);
    turn.mark('transcript');
    let spoken = NOTHING_SPOKEN;
    const res = await ask({
      question: heard,
      history,
      brief: true,
      onMark: m => turn.mark(m),
      onToken: p => {
        spoken = speakStreaming(p, spoken);
        if (hasSpoken(spoken)) {
          turn.mark('firstSentence');
        }
      },
    });
    if (!res.stopped && hasSpoken(speakRemaining(res.answer, spoken))) {
      turn.mark('firstSentence');
    }
    await whenSilent();
    const w = wordErrors(q.q, heard);
    await turn.finish({
      heard, sttErrors: w.errors, sttWords: w.refWords, answer: res.answer, notFound: res.notFound,
      promptTokens: res.promptTokens ?? null, tokens: res.tokens, tps: Math.round(res.tokensPerSec * 10) / 10, sources: res.sources.length,
    });
    const st = turn.marks;
    out.ttfaMs.push(st.firstAudio && st.speechEnd ? st.firstAudio - st.speechEnd : null);
    log(`turn ${i + 1}/${qs.length} ${q.id}: TTFA ${st.firstAudio && st.speechEnd ? st.firstAudio - st.speechEnd : '-'} ms`);
    history.push({question: heard, answer: res.answer});
  }
  return out;
}
