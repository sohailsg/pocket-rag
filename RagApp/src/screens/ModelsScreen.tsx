import React, {useCallback, useEffect, useState} from 'react';
import {Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {Btn, C, Chip, MIN_TAP} from '../ui/kit';
import {pick, types} from '@react-native-documents/picker';
import {deleteModelFile, importModelFile, listModelFiles, type ModelFile} from '../models/files';
import {embedModelName, formatBytes, modelKind, type ModelKind} from '../models/names';
import {activateChat, activateEmbedder, currentModels, forgetModel, getOllama, getVoiceModel, onModelsChanged, saveModelKind, saveOllama, saveVoiceModel, savedContext} from '../models/manager';
import {listOllamaModels} from '../rag/ollama';
import {getVoice, setVoice, speakAnswer, type Voice} from '../voice/tts';
import {embedder, llmContextSize, llmLoaded} from '../rag/engine';
import {chunksNeedingEmbedding, setEmbedding} from '../db/repo';
import {missing, ramTier, recommendedSet, setEntries, spaceNeeded, totalBytes, type RamTier} from '../models/catalog';
import {cancelDownloads, downloadAll, progressText} from '../models/download';
import {memInfo} from '../voice/turnLog';

const START_MSG = 'Add a chat model and a search model to begin.';
const CTX: [number, string][] = [[2048, 'Standard (2k)'], [4096, 'More (4k)'], [8192, 'Most (8k)']];

export default function ModelsScreen() {
  const [models, setModels] = useState<ModelFile[]>([]);
  const [ctx, setCtx] = useState(savedContext());
  const [cur, setCur] = useState(currentModels());
  const chat = cur.chat;
  const emb = cur.embed;
  useEffect(() => onModelsChanged(() => setCur(currentModels())), []);
  const [voice, setVoiceState] = useState<Voice>(getVoice());
  const pickVoice = (v: Voice) => {
    setVoice(v);
    setVoiceState(v);
    speakAnswer('Hello. This is how I will read your answers.');
  };
  const [oll, setOll] = useState(getOllama());
  const [found, setFound] = useState<string[]>([]);
  const [ollMsg, setOllMsg] = useState<string | null>(null);
  const setOllama = (patch: Partial<typeof oll>) => {
    const next = {...oll, ...patch};
    setOll(next);
    saveOllama(next);
  };
  const findOllama = async () => {
    setOllMsg('Looking for models…');
    try {
      const names = await listOllamaModels(oll.url);
      setFound(names);
      setOllMsg(names.length ? `Found ${names.length} model${names.length === 1 ? '' : 's'}. Tap one to use it.` : 'The server has no models. Run: ollama pull <name>');
    } catch (e: any) {
      setOllMsg(`Cannot reach ${oll.url}. Check the address, that Ollama is running, and OLLAMA_HOST allows this device. (${e?.message ?? e})`);
    }
  };
  const [msg, setMsg] = useState(START_MSG);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const files = await listModelFiles();
    setModels(files);
    return files;
  }, []);
  const [tier, setTier] = useState<RamTier | null>(null);
  const [ramMb, setRamMb] = useState(0);
  useEffect(() => {
    memInfo().then(m => {
      setRamMb(m?.totalMb ?? 0);
      setTier(ramTier(m?.totalMb ?? 0));
    });
  }, []);
  const [downloading, setDownloading] = useState(false);
  useEffect(() => {
    refresh().catch(e => setMsg('Error: ' + e.message));
  }, [refresh]);

  const run = async (label: string, f: () => Promise<void>) => {
    setBusy(true);
    setMsg(label + '...');
    try {
      const t0 = Date.now();
      await f();
      setMsg(`${label}: done in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    } catch (e: any) {
      setMsg(`${label} failed: ${e?.message ?? String(e)}`);
    }
    setBusy(false);
  };

  // The section the file is added from decides what kind it is, whatever it is called.
  const addModel = (kind: ModelKind) =>
    run('Importing model', async () => {
      const [f] = await pick({type: [types.allFiles]});
      const name = f.name ?? 'model.gguf';
      if (kind === 'voice' && !/^ggml-.+\.bin$/i.test(name)) {
        throw new Error('Voice input models are Whisper files named like ggml-base.en-q5_1.bin');
      }
      if (kind !== 'voice' && !/\.gguf$/i.test(name)) {
        throw new Error('Chat and search models are .gguf files');
      }
      await importModelFile(f.uri, name);
      saveModelKind(name, kind);
      await refresh();
    }).catch(() => undefined);

  const [voiceModel, setVoiceModelState] = useState(getVoiceModel());
  const chooseVoiceModel = (name: string) => {
    saveVoiceModel(name);
    setVoiceModelState(name);
  };

  const pickChat = (m: ModelFile) => run(`Loading ${m.name}`, () => activateChat(m, ctx));

  const pickEmbedder = (m: ModelFile) => run(`Loading embedder ${m.name}`, () => activateEmbedder(m));

  const reembed = () =>
    run('Re-embedding library', async () => {
      const todo = chunksNeedingEmbedding(embedder.name);
      let n = 0;
      for (const c of todo) {
        setEmbedding(c.id, await embedder.embed(c.text), embedder.name);
        if (++n % 25 === 0) {
          setMsg(`Re-embedding ${n}/${todo.length}...`);
        }
      }
    });

  // Download whatever of the recommended set is missing, then put each file to use.
  const downloadRecommended = (todo: ReturnType<typeof missing>) =>
    run('Downloading models', async () => {
      setDownloading(true);
      try {
        await downloadAll(todo, p => setMsg(progressText(p)));
      } finally {
        setDownloading(false);
      }
      todo.forEach(e => saveModelKind(e.file, e.kind));
      const files = await refresh();
      const file = (name: string) => files.find(f => f.name === name);
      for (const e of todo) {
        const f = file(e.file);
        if (!f) {
          continue;
        }
        if (e.kind === 'search') {
          setMsg('Loading the search model…');
          await activateEmbedder(f);
        } else if (e.kind === 'chat') {
          setMsg('Loading the chat model…');
          await activateChat(f, ctx);
        } else {
          chooseVoiceModel(f.name);
        }
      }
    });

  const confirmDownload = (todo: ReturnType<typeof missing>) =>
    Alert.alert(
      'Download models?',
      `${todo.map(e => `${e.label} (${formatBytes(e.bytes)})`).join('\n')}\n\nThis downloads ${formatBytes(totalBytes(todo))} once; use Wi-Fi. The phone needs ${formatBytes(spaceNeeded(todo))} free. After that everything works offline.`,
      [
        {text: 'Cancel', style: 'cancel'},
        {text: 'Download', onPress: () => downloadRecommended(todo)},
      ],
    );

  const recommended = () => {
    if (!tier) {
      return null;
    }
    const set = recommendedSet(tier);
    const todo = missing(set, models);
    const installed = (name: string) => !todo.some(e => e.file === name);
    return (
      <View style={s.section}>
        <Text style={s.sectionTitle}>Recommended for this phone</Text>
        <Text style={s.muted}>{ramMb ? `${(ramMb / 1024).toFixed(1)} GB memory. ` : ''}{set.why}</Text>
        {setEntries(set).map(e => (
          <Text key={e.id} style={s.cardLine}>
            {installed(e.file) ? '✓ ' : '• '}
            {e.label} · {formatBytes(e.bytes)}
            {installed(e.file) ? ' · installed' : ''}
          </Text>
        ))}
        {todo.length === 0 ? (
          <Text style={s.muted}>All recommended models are installed.</Text>
        ) : downloading ? (
          <Btn label="Stop download (it resumes next time)" onPress={() => cancelDownloads()} kind="ghost" />
        ) : (
          <Btn label={`Download ${formatBytes(totalBytes(todo))}`} onPress={() => confirmDownload(todo)} disabled={busy} />
        )}
      </View>
    );
  };

  const remove = (m: ModelFile) =>
    Alert.alert(`Delete ${m.name}?`, `This frees ${formatBytes(m.bytes)} on the phone. You would need to add the file again to use it.`, [
      {text: 'Cancel', style: 'cancel'},
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          run(`Deleting ${m.name}`, async () => {
            await deleteModelFile(m.name);
            forgetModel(m.name);
            await refresh();
          }),
      },
    ]);

  const ofKind = (k: ModelKind) => models.filter(m => modelKind(m.name) === k);

  const row = (m: ModelFile, kind: ModelKind) => {
    // The chat model in use can be reloaded when a different memory size is picked.
    const reloadable = kind === 'chat' && llmLoaded() && ctx !== llmContextSize();
    const active = kind === 'chat' ? chat === m.name : kind === 'search' ? emb === embedModelName(m.name) : (voiceModel ?? ofKind('voice')[0]?.name) === m.name;
    return (
      <View key={m.name} style={s.item}>
        <View style={{flex: 1}}>
          <Text style={s.name}>{m.name}</Text>
          <Text style={s.muted}>{formatBytes(m.bytes)}{active ? ' · in use' : ''}</Text>
        </View>
        <TouchableOpacity
          style={[s.small, (busy || (active && !reloadable)) && s.off]}
          disabled={busy || (active && !reloadable)}
          onPress={() => (kind === 'chat' ? pickChat(m) : kind === 'search' ? pickEmbedder(m) : chooseVoiceModel(m.name))}
          accessibilityRole="button"
          accessibilityLabel={`Use ${m.name}`}>
          <Text style={s.btnText}>{active ? (reloadable ? 'Reload' : '✓ Used') : 'Use'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[s.smallGhost, busy && s.off]} disabled={busy} onPress={() => remove(m)} accessibilityRole="button" accessibilityLabel={`Delete ${m.name}`}>
          <Text style={s.delText}>Delete</Text>
        </TouchableOpacity>
      </View>
    );
  };

  const section = (title: string, hint: string, kind: ModelKind, addLabel: string, extra?: React.ReactNode) => (
    <View style={s.section}>
      <Text style={s.sectionTitle}>{title}</Text>
      <Text style={s.muted}>{hint}</Text>
      {ofKind(kind).length === 0 && <Text style={s.empty}>None added yet.</Text>}
      {ofKind(kind).map(m => row(m, kind))}
      <Btn label={addLabel} onPress={() => addModel(kind)} disabled={busy} kind="ghost" />
      {extra}
    </View>
  );

  return (
    <View style={s.root}>
      <ScrollView keyboardShouldPersistTaps="handled">
        <View style={s.card}>
          <Text style={s.cardLine}>Chat model: <Text style={s.bold}>{chat ?? (llmLoaded() ? 'loaded' : 'none')}</Text>{llmLoaded() ? ` · memory ${llmContextSize()} tokens` : ''}</Text>
          <Text style={s.cardLine}>Search model: <Text style={s.bold}>{emb ?? 'none'}</Text></Text>
          <Text style={s.cardLine}>Voice input: <Text style={s.bold}>{voiceModel ?? ofKind('voice')[0]?.name ?? 'none'}</Text></Text>
          <Text style={s.cardLine}>Voice output: <Text style={s.bold}>{voice === 'natural' ? 'natural voice' : 'phone voice'}</Text></Text>
        </View>

        {recommended()}

        {section(
          '1. Chat model',
          'Writes the answers. A .gguf file, for example Qwen3.5 2B.',
          'chat',
          '+ Add chat model (.gguf)',
          <View>
            <Text style={s.label}>Memory for the chat model (more = longer passages, slower, uses more RAM)</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{flexGrow: 0, marginBottom: 6}}>
              {CTX.map(([n, name]) => (
                <Chip key={n} label={name} on={ctx === n} onPress={() => setCtx(n)} />
              ))}
            </ScrollView>
            <Text style={s.cardLine}>Answers are written by: <Text style={s.bold}>{oll.enabled && oll.model ? `Ollama server (${oll.model})` : 'the model on this phone'}</Text></Text>
            <View style={{flexDirection: 'row', marginVertical: 6}}>
              <Chip label="This phone" on={!oll.enabled} onPress={() => setOllama({enabled: false})} />
              <Chip label="Ollama server" on={oll.enabled} onPress={() => setOllama({enabled: true})} />
            </View>
            {oll.enabled && (
              <View>
                <Text style={s.muted}>Only your question and a few matching passages are sent to this server. If it cannot be reached, the phone model answers instead.</Text>
                <TextInput style={s.input} value={oll.url} onChangeText={t => setOllama({url: t})} autoCapitalize="none" autoCorrect={false} placeholder="http://10.0.2.2:11434" accessibilityLabel="Ollama server address" />
                <TextInput style={s.input} value={oll.model} onChangeText={t => setOllama({model: t})} autoCapitalize="none" autoCorrect={false} placeholder="model name, for example qwen3.5:9b" accessibilityLabel="Ollama model name" />
                <Btn label="Find models on the server" onPress={findOllama} kind="ghost" />
                {ollMsg && <Text style={s.muted}>{ollMsg}</Text>}
                <View style={{flexDirection: 'row', flexWrap: 'wrap'}}>
                  {found.map(n => (
                    <Chip key={n} label={n} on={oll.model === n} onPress={() => setOllama({model: n})} />
                  ))}
                </View>
              </View>
            )}
          </View>,
        )}

        {section(
          '2. Search model',
          'Finds the right passages in your documents. A small .gguf such as EmbeddingGemma or MiniLM.',
          'search',
          '+ Add search model (.gguf)',
          <Btn label="Re-index documents for the current search model" onPress={reembed} disabled={busy || !emb} kind="ghost" />,
        )}

        {section('3. Voice input', 'Listens to your voice for the 🎙 Talk conversation mode. A Whisper file named like ggml-base.en-q5_1.bin.', 'voice', '+ Add voice input model (.bin)')}

        <View style={s.section}>
          <Text style={s.sectionTitle}>4. Voice output</Text>
          <Text style={s.muted}>Reads answers aloud. Both voices are built in, so there is nothing to add.</Text>
          <View style={{flexDirection: 'row', marginVertical: 6}}>
            <Chip label="Natural voice" on={voice === 'natural'} onPress={() => pickVoice('natural')} />
            <Chip label="Phone voice" on={voice === 'phone'} onPress={() => pickVoice('phone')} />
          </View>
        </View>

        <Text style={s.status} accessibilityLiveRegion="polite">{cur.restoring ? 'Loading the models you used last time…' : cur.notice ?? (msg === START_MSG && cur.chat && cur.embed ? 'Models ready. They load automatically next time.' : msg)}</Text>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  section: {borderTopWidth: 1, borderColor: '#ddd', paddingTop: 10, marginTop: 6},
  sectionTitle: {fontSize: 18, fontWeight: '700', color: C.text, marginBottom: 2},
  empty: {color: C.muted, fontStyle: 'italic', marginVertical: 4},
  input: {borderWidth: 1, borderColor: C.line, borderRadius: 8, paddingHorizontal: 10, minHeight: MIN_TAP, marginVertical: 4, color: C.text},
  root: {flex: 1},
  btn: {backgroundColor: '#2196F3', padding: 12, borderRadius: 8, alignItems: 'center', marginVertical: 6},
  small: {backgroundColor: C.primary, minHeight: MIN_TAP, minWidth: 64, justifyContent: 'center', alignItems: 'center', borderRadius: 24, marginLeft: 6},
  smallGhost: {minHeight: MIN_TAP, minWidth: 72, justifyContent: 'center', alignItems: 'center'},
  delText: {color: C.danger, fontWeight: '700'},
  card: {backgroundColor: C.soft, borderRadius: 12, padding: 12, marginVertical: 8, minHeight: 72},
  cardLine: {color: C.text, marginVertical: 2},
  bold: {fontWeight: '700'},
  danger: {backgroundColor: '#c62828'},
  off: {opacity: 0.5},
  btnText: {color: '#fff', fontWeight: '600'},
  row: {flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 6},
  label: {color: C.muted, marginBottom: 6},
  chip: {paddingVertical: 6, paddingHorizontal: 12, borderWidth: 1, borderColor: '#2196F3', borderRadius: 16},
  chipOn: {backgroundColor: '#2196F3'},
  chipTextOn: {color: '#fff'},
  muted: {color: C.muted, marginBottom: 6},
  list: {flex: 1, borderWidth: 1, borderColor: '#ddd', marginBottom: 6},
  item: {flexDirection: 'row', alignItems: 'center', padding: 8, borderBottomWidth: 1, borderColor: '#eee'},
  name: {fontWeight: '600'},
  status: {color: C.text, marginTop: 4, minHeight: 36},
});
