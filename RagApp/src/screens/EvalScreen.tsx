import React, {useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, TouchableOpacity, View, type ScrollViewInstance} from 'react-native';
import {embedder} from '../rag/engine';
import {listModelFiles} from '../models/files';
import {activateEmbedder, getOllama} from '../models/manager';
import {listOllamaModels} from '../rag/ollama';
import {COVID_CORPUS, EVAL_DIR, HARD_CORPUS, MAIN_CORPUS, runRetrievalEval} from '../eval/retrievalRun';
import {runGenerationEval, type GenConfig} from '../eval/generationRun';
import {LLM_PATH} from '../rag/engine';
import {transcribeFile} from '../voice/stt';
import {wordErrors} from '../voice/wer';
import {runScaleEval} from '../eval/scaleRun';
import {runQuantEval} from '../eval/quantRun';
import {GEMMA_PATH, makeGemmaEmbedder} from '../rag/embedder';
import {runVoiceBench} from '../eval/voiceBench';
import {resetPhase1, runPhase1} from '../eval/phase1Run';
import {runAgentBench} from '../eval/agentBench';

const M05 = {label: 'qwen2.5-0.5b-q4', modelPath: LLM_PATH};
const M15 = {label: 'qwen2.5-1.5b-q4', modelPath: LLM_PATH.replace('model.gguf', 'model15.gguf')};
/** Path of a model imported through the Models tab (release build), falling back to the old pushed file. */
async function modelPath(match: string, fallback: string): Promise<string> {
  const f = (await listModelFiles()).find(m => m.name.toLowerCase().includes(match));
  return f?.path ?? fallback;
}
const base = {nCtx: 2048, chunkSize: 400, k: 4};

export default function EvalScreen() {
  const [lines, setLines] = useState<string[]>(['Push the eval docs to files/eval/ first, then press Run.']);
  const [busy, setBusy] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const log = (s: string) => {
    setLines(l => [...l, s]);
    setTimeout(() => scroll.current?.scrollToEnd({animated: false}), 0);
  };

  const run = async () => {
    setBusy(true);
    try {
      if (!embedder.loaded) {
        log('loading embedder...');
        await embedder.load();
      }
      const t0 = Date.now();
      await runRetrievalEval(embedder, log);
      log(`done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    } catch (e: any) {
      log('ERROR: ' + (e?.message ?? String(e)));
    } finally {
      setBusy(false);
    }
  };

  const gen = async (cfg: GenConfig) => {
    setBusy(true);
    try {
      const t0 = Date.now();
      await runGenerationEval(cfg, embedder, log);
      log(`generation eval done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    } catch (e: any) {
      log('ERROR: ' + (e?.message ?? String(e)));
    } finally {
      setBusy(false);
    }
  };

  const guarded = async (name: string, f: () => Promise<void>) => {
    setBusy(true);
    try {
      const t0 = Date.now();
      await f();
      log(`${name} done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    } catch (e: any) {
      log('ERROR: ' + (e?.message ?? String(e)));
    } finally {
      setBusy(false);
    }
  };

  const gemma = () =>
    guarded('Gemma retrieval eval', async () => {
      const g = makeGemmaEmbedder();
      log('loading EmbeddingGemma...');
      await g.load();
      await runRetrievalEval(g, log);
      await g.unload();
    });

  const parentChild = () =>
    guarded('parent-child retrieval eval', async () => {
      if (!embedder.loaded) {
        await embedder.load();
      }
      await runRetrievalEval(embedder, log, {parentRatio: 4, sizes: [200, 400]});
    });

  const quant = () =>
    guarded('int8 eval', async () => {
      if (!embedder.loaded) {
        await embedder.load();
      }
      await runQuantEval(embedder, log);
    });

  const ctxSizes = () =>
    guarded('context-size eval', async () => {
      for (const [nCtx, k] of [[2048, 4], [4096, 8], [8192, 16]]) {
        await runGenerationEval({...M15, nCtx, chunkSize: 400, k, variants: ['fewshot']}, embedder, log);
      }
    });

  const full = () =>
    guarded('full 92-question eval', async () => {
      await runGenerationEval({...M15, ...base, variants: ['fewshot'], full: true}, embedder, log);
    });

  const hardRetrieval = () =>
    guarded('hard-corpus retrieval (MiniLM, Gemma)', async () => {
      if (!embedder.loaded) {
        await embedder.load();
      }
      await runRetrievalEval(embedder, log, {corpus: HARD_CORPUS});
      await runRetrievalEval(embedder, log, {corpus: HARD_CORPUS, parentRatio: 4, sizes: [200, 400]});
      const g = makeGemmaEmbedder();
      log('loading EmbeddingGemma...');
      await g.load();
      await runRetrievalEval(g, log, {corpus: HARD_CORPUS});
      await g.unload();
    });

  const parentGen = () =>
    guarded('parent-child generation (92 q)', async () => {
      await runGenerationEval({...M15, ...base, chunkSize: 200, parentRatio: 4, variants: ['fewshot'], full: true}, embedder, log);
    });

  const hardGen = () =>
    guarded('hard-corpus generation (45 q)', async () => {
      await runGenerationEval({...M15, ...base, variants: ['fewshot'], full: true, corpus: HARD_CORPUS}, embedder, log);
    });

  const covidRetrieval = () =>
    guarded('COVID retrieval (MiniLM, Gemma)', async () => {
      if (!embedder.loaded) {
        await embedder.load();
      }
      await runRetrievalEval(embedder, log, {corpus: COVID_CORPUS});
      const g = makeGemmaEmbedder(await modelPath('embeddinggemma', GEMMA_PATH));
      log('loading EmbeddingGemma...');
      await g.load();
      await runRetrievalEval(g, log, {corpus: COVID_CORPUS});
      await g.unload();
    });

  // Passages are long (~570 chars, 3-5 per question): 1.5B model, 4k context, chunk 800, k 4. EmbeddingGemma retrieved best on this
  // corpus (hit@5 0.97 vs MiniLM 0.88), so it is the search model here; the saved MiniLM choice is restored afterwards.
  // Voice input accuracy: 40 questions spoken by a synthetic voice (pushed to eval/wav/), transcribed by whisper, scored by word error.
  const voiceRun = () =>
    guarded('Voice input (40 spoken questions)', async () => {
      const qs = MAIN_CORPUS.questions.filter((q: any) => !q.follow_of).slice(0, 40);
      let errs = 0;
      let total = 0;
      for (const q of qs as any[]) {
        const t0 = Date.now();
        const heard = await transcribeFile(`${EVAL_DIR}wav/${q.id}.wav`);
        const w = wordErrors(q.q, heard);
        errs += w.errors;
        total += w.refWords;
        log(`EVAL_STT ${JSON.stringify({id: q.id, ref: q.q, heard, errors: w.errors, words: w.refWords, ms: Date.now() - t0})}`);
      }
      log(`EVAL_STTDONE ${JSON.stringify({questions: qs.length, wer: +(errs / total).toFixed(4), errors: errs, words: total})}`);
    });

  // Phase 0: 10 recorded questions through the full voice path, with per-stage timing (TTFA) and peak memory.
  const voiceBench = () => guarded('Voice turn bench (10 turns)', () => runVoiceBench(log, 10));
  // Phase 1: 6 model/context/KV/embedder arms x (10 voice turns + 30 q accuracy). Resumes after a kill; Reset starts over.
  const phase1 = () => guarded('Phase 1 sweep', () => runPhase1(log));
  // Voice agent: a scripted conversation (chit-chat, document questions, follow-up, memory) with timing.
  const agentBench = () => guarded('Agent conversation', () => runAgentBench(log));

  const covidGen = () =>
    guarded('COVID generation (59 q)', async () => {
      const files = await listModelFiles();
      const gemma = files.find(m => m.name.toLowerCase().includes('embeddinggemma'));
      const minilm = files.find(m => m.name.toLowerCase().includes('minilm'));
      const modelPath15 = await modelPath('1.5b', M15.modelPath);
      if (gemma) {
        await activateEmbedder(gemma);
      }
      try {
        await runGenerationEval(
          {...M15, label: `${M15.label}+${gemma ? 'gemma' : 'minilm'}`, modelPath: modelPath15, nCtx: 4096, chunkSize: 800, k: 4, variants: ['fewshot'], full: true, corpus: COVID_CORPUS},
          embedder,
          log,
        );
      } finally {
        if (gemma && minilm) {
          await activateEmbedder(minilm);
        }
      }
    });

  // One chat model against both corpora with the app's default retrieval (EmbeddingGemma, vector, chunk 800).
  // main: 92 q, 2k context. covid: 59 q, 4k context (long passages). Same prompt and k for every model.
  const modelRun = (match: string, label: string) =>
    guarded(`${label}: main 92 + COVID 59`, async () => {
      const files = await listModelFiles();
      const chat = files.find(m => m.name.toLowerCase().includes(match));
      const gemma = files.find(m => m.name.toLowerCase().includes('embeddinggemma'));
      const minilm = files.find(m => m.name.toLowerCase().includes('minilm'));
      if (!chat || !gemma) {
        throw new Error(`Import ${match} and EmbeddingGemma in the Models tab first.`);
      }
      await activateEmbedder(gemma);
      try {
        for (const [corpus, nCtx] of [[MAIN_CORPUS, 2048], [COVID_CORPUS, 4096]] as const) {
          await runGenerationEval(
            {label: `${label}+gemma`, modelPath: chat.path, nCtx, chunkSize: 800, k: 4, variants: ['fewshot'], full: true, corpus},
            embedder,
            log,
          );
        }
      } finally {
        if (minilm) {
          await activateEmbedder(minilm);
        }
      }
    });

  // Ollama models on the PC, same questions, retrieval and prompt as the phone models. Needs the server reachable.
  const OLLAMA_MODELS = ['qwen3.5:9b', 'qwen2.5:14b', 'llama3.2:latest', 'mistral:latest'];
  const ollamaRun = (only?: string) =>
    guarded(`Ollama ${only ?? 'models'}: main 92 + COVID 59 each`, async () => {
      const o = getOllama();
      const files = await listModelFiles();
      const gemma = files.find(m => m.name.toLowerCase().includes('embeddinggemma'));
      const minilm = files.find(m => m.name.toLowerCase().includes('minilm'));
      if (!gemma) {
        throw new Error('Import EmbeddingGemma in the Models tab first.');
      }
      const have = await listOllamaModels(o.url);
      await activateEmbedder(gemma);
      try {
        for (const name of OLLAMA_MODELS.filter(m => have.includes(m) && (!only || m === only))) {
          for (const [corpus, nCtx] of [[MAIN_CORPUS, 2048], [COVID_CORPUS, 4096]] as const) {
            await runGenerationEval(
              {label: `ollama-${name}+gemma`, modelPath: '', nCtx, chunkSize: 800, k: 4, variants: ['fewshot'], full: true, corpus, ollama: {url: o.url, model: name}},
              embedder,
              log,
            );
          }
        }
      } finally {
        if (minilm) {
          await activateEmbedder(minilm);
        }
      }
    });

  const scale = async (tiers: number[], fresh: boolean) => {
    setBusy(true);
    try {
      if (!embedder.loaded) {
        await embedder.load();
      }
      const t0 = Date.now();
      await runScaleEval(tiers, fresh, embedder, log);
      log(`scale eval done in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
    } catch (e: any) {
      log('ERROR: ' + (e?.message ?? String(e)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.root}>
      <TouchableOpacity style={[s.btn, busy && s.off]} disabled={busy} onPress={run}>
        <Text style={s.btnText}>{busy ? 'Running...' : 'Run retrieval eval'}</Text>
      </TouchableOpacity>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => gen({...M05, ...base, variants: ['strict', 'soft', 'fewshot']})}>
          <Text style={s.btnText}>Gen 0.5B (3 prompts)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => gen({...M15, ...base, variants: ['soft', 'fewshot']})}>
          <Text style={s.btnText}>Gen 1.5B (2 prompts)</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => scale([1000, 10000], true)}>
          <Text style={s.btnText}>Scale 1k + 10k</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => scale([100000], false)}>
          <Text style={s.btnText}>Scale to 100k</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={gemma}>
          <Text style={s.btnText}>Retrieval: Gemma</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={parentChild}>
          <Text style={s.btnText}>Retrieval: parent-child</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={quant}>
          <Text style={s.btnText}>int8 vs float32</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={ctxSizes}>
          <Text style={s.btnText}>Ctx 2k/4k/8k (1.5B)</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={full}>
          <Text style={s.btnText}>Full 92 q (1.5B few-shot)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={hardRetrieval}>
          <Text style={s.btnText}>Hard retrieval</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={parentGen}>
          <Text style={s.btnText}>Gen: parent-child</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={hardGen}>
          <Text style={s.btnText}>Gen: hard corpus</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={covidRetrieval}>
          <Text style={s.btnText}>COVID retrieval</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={voiceRun}>
          <Text style={s.btnText}>Voice input test</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={covidGen}>
          <Text style={s.btnText}>COVID generation</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={voiceBench}>
          <Text style={s.btnText}>Voice turn bench</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={phase1}>
          <Text style={s.btnText}>Phase 1 sweep</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => { resetPhase1(); log('phase 1 progress cleared'); }}>
          <Text style={s.btnText}>Phase 1 reset</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={agentBench}>
          <Text style={s.btnText}>Agent conversation</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => modelRun('qwen2.5-1.5b', 'qwen2.5-1.5b-q4')}>
          <Text style={s.btnText}>Run: Qwen2.5 1.5B</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => modelRun('qwen3.5-2b', 'qwen3.5-2b-q4km')}>
          <Text style={s.btnText}>Run: Qwen3.5 2B</Text>
        </TouchableOpacity>
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => ollamaRun()}>
          <Text style={s.btnText}>Run: Ollama models</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => ollamaRun('mistral:latest')}>
          <Text style={s.btnText}>Run: Ollama Mistral only</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.btn, s.half, busy && s.off]} disabled={busy} onPress={() => modelRun('qwen3.5-4b', 'qwen3.5-4b-q4km')}>
          <Text style={s.btnText}>Run: Qwen3.5 4B</Text>
        </TouchableOpacity>
      </View>
      <ScrollView ref={scroll} style={s.log}>
        {lines.map((l, i) => (
          <Text key={i} style={s.line}>
            {l}
          </Text>
        ))}
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  btn: {backgroundColor: '#2196F3', padding: 12, borderRadius: 8, alignItems: 'center'},
  off: {opacity: 0.5},
  row: {flexDirection: 'row', gap: 8, marginTop: 8},
  half: {flex: 1},
  btnText: {color: '#fff', fontWeight: '600'},
  log: {flex: 1, marginTop: 10, backgroundColor: '#f4f4f4', padding: 8, borderRadius: 6},
  line: {fontFamily: 'monospace', fontSize: 11, marginBottom: 2},
});
