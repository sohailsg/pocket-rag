import React, {useEffect, useRef, useState} from 'react';
import {Modal, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View, type ScrollViewInstance} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {listDocuments} from '../db/repo';
import {buildFilter, DATE_RANGES, type DateRange} from '../rag/filter';
import {ask, canAnswer, stopGeneration, type AnswerResult} from '../rag/engine';
import type {Turn} from '../rag/prompt';
import {exampleQuestions, formatDetails, groupSources, type SourceGroup} from '../ui/helpers';
import {Btn, C, Chip, MIN_TAP, SetupCard, useSetup} from '../ui/kit';
import {currentModels, onModelsChanged} from '../models/manager';
import type {Tab} from '../../App';
import {cancelListening, ensureMic, listenOnce, setKeepAwake, warmUpStt} from '../voice/stt';
import {nextStep} from '../voice/conversation';
import {VoiceTurn} from '../voice/turnLog';
import {hasSpoken, NOTHING_SPOKEN} from '../voice/speakable';
import {getAutoSpeak, isSpeaking, onSpeaking, setAutoSpeak, speakAnswer, speakRemaining, speakStreaming, stopSpeaking, warmUpTts, whenSilent} from '../voice/tts';

type Item = {q: string; a: string; res?: AnswerResult; pending?: boolean; failed?: boolean; stage?: string};
const DATE_LABEL: Record<DateRange, string> = {any: 'Any date', '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days'};

export default function ChatScreen({active, go}: {active: boolean; go: (t: Tab) => void}) {
  // Bottom sheets draw over the system navigation bar on Android (edge-to-edge); keep their buttons above it.
  const sheetPad = {paddingBottom: 20 + useSafeAreaInsets().bottom};
  const [items, setItems] = useState<Item[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [files, setFiles] = useState<string[]>([]); // all imported file names
  const [picked, setPicked] = useState<string[]>([]); // files the search is limited to (empty = all)
  const [range, setRange] = useState<DateRange>('any');
  const [sheet, setSheet] = useState(false);
  const [open, setOpen] = useState<SourceGroup | null>(null);
  const [details, setDetails] = useState<number[]>([]);
  const [auto, setAuto] = useState(getAutoSpeak());
  const [, speakTick] = useState(0);
  useEffect(() => onSpeaking(() => speakTick(n => n + 1)), []);
  const [voiceMsg, setVoiceMsg] = useState<string | null>(null);
  const talking = useRef(false);
  const [talk, setTalk] = useState(false);
  const [talkStage, setTalkStage] = useState('');
  // Seconds spent in the current stage, shown while thinking so a wait reads as progress, not a hang.
  const [stageSecs, setStageSecs] = useState(0);
  useEffect(() => {
    setStageSecs(0);
    if (!talkStage.startsWith('Thinking')) {
      return;
    }
    const t0 = Date.now();
    const id = setInterval(() => setStageSecs(Math.floor((Date.now() - t0) / 1000)), 500);
    return () => clearInterval(id);
  }, [talkStage]);
  const endTalk = (msg?: string) => {
    talking.current = false;
    setTalk(false);
    setTalkStage('');
    setKeepAwake(false);
    cancelListening().catch(() => {});
    stopGeneration();
    stopSpeaking();
    if (msg) {
      setVoiceMsg(msg);
    }
  };
  useEffect(() => () => setKeepAwake(false), []);
  /** 1-to-1 hands-free voice conversation: listen, answer in text + spoken audio, then listen again. */
  const startTalk = async () => {
    if (talking.current) {
      endTalk('Voice conversation ended.');
      return;
    }
    if (!canAnswer()) {
      setVoiceMsg('Load a chat model on the Models tab first.');
      return;
    }
    stopSpeaking();
    warmUpTts();
    setKeepAwake(true);
    talking.current = true;
    setVoiceMsg(null);
    setTalk(true);
    setTalkStage('Preparing voice…');
    try {
      await ensureMic();
    } catch (e: any) {
      endTalk(e?.message ?? String(e));
      return;
    }
    if (!talking.current) {
      return;
    }
    let quiet = 0;
    try {
      while (talking.current) {
        setTalkStage('Listening… speak now');
        const h = await listenOnce();
        if (!talking.current || h.reason === 'cancelled') {
          break;
        }
        quiet = h.text ? 0 : quiet + 1;
        const step = nextStep(h.text, quiet);
        if (step === 'end') {
          endTalk(h.text ? 'Voice conversation ended.' : 'I did not hear anything, so I stopped listening.');
          return;
        }
        if (step === 'retry') {
          continue;
        }
        setTalkStage(`Thinking… “${h.text}”`);
        const cur0 = currentModels();
        const turn = new VoiceTurn({source: 'mic', stt: 'whisper', sttMs: h.ms, model: cur0.chat, embed: cur0.embed, heard: h.text}, h.reason === 'speech' ? h.silenceMs : 0);
        turn.mark('speechEnd', h.clipAt);
        turn.mark('transcript');
        await send(h.text, {brief: true, speak: true, turn});
        if (!talking.current) {
          turn.finish({cut: true});
          break;
        }
        if (isSpeaking()) {
          setTalkStage('Speaking…');
          await whenSilent();
        }
        turn.finish({cut: !talking.current});
        if (talking.current) {
          await new Promise<void>(r => setTimeout(() => r(), 150));
        }
      }
    } catch (e: any) {
      endTalk(e?.message ?? String(e));
    }
  };
  const [readingIdx, setReadingIdx] = useState<number | null>(null);
  const toggleAuto = () => {
    const next = !auto;
    setAuto(next);
    setAutoSpeak(next);
    if (!next) {
      stopSpeaking();
    }
  };
  const scroll = useRef<ScrollViewInstance>(null);
  const setup = useSetup(active);
  const [, tick] = useState(0);
  const [cur, setCur] = useState(currentModels());
  useEffect(() => onModelsChanged(() => { setCur(currentModels()); tick(n => n + 1); }), []);

  useEffect(() => {
    if (active) {
      setFiles(listDocuments().map(d => d.file_name));
      tick(n => n + 1); // re-read llmLoaded()
      warmUpTts();
      warmUpStt();
    }
  }, [active]);

  const toggle = (f: string) => setPicked(p => (p.includes(f) ? p.filter(x => x !== f) : [...p, f]));
  const activeFilters = picked.filter(f => files.includes(f)).length + (range === 'any' ? 0 : 1);
  const modelReady = canAnswer();

  const itemsRef = useRef(items);
  itemsRef.current = items;

  const send = async (text?: string, opts?: {brief?: boolean; speak?: boolean; turn?: VoiceTurn}) => {
    const q = (text ?? input).trim();
    if (!q || busy) {
      return;
    }
    setInput('');
    setBusy(true);
    setStopping(false);
    stopSpeaking();
    let spoken = NOTHING_SPOKEN;
    const speak = opts?.speak ?? auto;
    const history: Turn[] = itemsRef.current.filter(i => i.res && !i.res.stopped).map(i => ({question: i.q, answer: i.a}));
    const idx = itemsRef.current.length;
    setItems(p => [...p, {q, a: '', pending: true}]);
    setTimeout(() => scroll.current?.scrollToEnd({animated: true}), 50);
    try {
      const res = await ask({
        question: q,
        history,
        filter: buildFilter(picked.filter(f => files.includes(f)), range),
        brief: opts?.brief,
        onMark: m => opts?.turn?.mark(m),
        onStage: stage => setItems(p => p.map((it, i) => (i === idx ? {...it, stage} : it))),
        onToken: partial => {
          setItems(p => p.map((it, i) => (i === idx ? {...it, a: partial} : it)));
          if (speak) {
            setReadingIdx(idx);
            spoken = speakStreaming(partial, spoken);
            if (hasSpoken(spoken)) {
              opts?.turn?.mark('firstSentence');
            }
          }
        },
      });
      setItems(p => p.map((it, i) => (i === idx ? {q, a: res.answer, res} : it)));
      if (speak && !res.stopped) {
        setReadingIdx(idx);
        if (hasSpoken(speakRemaining(res.answer, spoken))) { // flush any trailing sentence or unpunctuated reply
          opts?.turn?.mark('firstSentence');
        }
      }
      if (opts?.turn) {
        Object.assign(opts.turn.meta, {promptTokens: res.promptTokens ?? null, tokens: res.tokens, tps: Math.round(res.tokensPerSec * 10) / 10, sources: res.sources.length, answerChars: res.answer.length, stopped: res.stopped});
      }
    } catch (e: any) {
      setItems(p => p.map((it, i) => (i === idx ? {q, a: e?.message ?? String(e), failed: true} : it)));
    }
    setBusy(false);
    setTimeout(() => scroll.current?.scrollToEnd({animated: true}), 100);
  };

  const stop = () => {
    setStopping(true);
    stopGeneration();
  };

  const noModelError = (a: string) => /model/i.test(a) && /(load|Models)/i.test(a);

  return (
    <View style={s.root}>
      <View style={s.top}>
        <TouchableOpacity onPress={() => setSheet(true)} accessibilityRole="button" accessibilityLabel={`Filters, ${activeFilters} active`} style={s.filterBtn}>
          <Text style={s.filterText}>Filters{activeFilters ? ` (${activeFilters})` : ''}</Text>
        </TouchableOpacity>
        <Chip label="Read answers aloud" on={auto} onPress={toggleAuto} />
        <Btn label="New chat" kind="ghost" onPress={() => { stopSpeaking(); setItems([]); setDetails([]); }} disabled={busy || items.length === 0} />
      </View>

      {!modelReady && (
        <View style={s.banner}>
          <Text style={s.bannerText}>{cur.restoring ? 'Loading the models you used last time…' : cur.notice ?? 'No chat model is loaded yet.'}</Text>
          {!cur.restoring && <Btn label="Open Models" onPress={() => go('models')} />}
        </View>
      )}

      <ScrollView ref={scroll} style={s.list} keyboardShouldPersistTaps="handled">
        {items.length === 0 && (
          <View>
            <SetupCard steps={setup.steps} next={setup.next} go={t => go(t)} />
            {!setup.next && (
              <View style={s.empty}>
                <Text style={s.emptyTitle}>Ask about your documents</Text>
                <Text style={s.muted}>Answers come only from what you imported, with the source shown. Try:</Text>
                {exampleQuestions(files).map(q => (
                  <TouchableOpacity key={q} onPress={() => send(q)} accessibilityRole="button" style={[s.example, !modelReady && s.exampleOff]} disabled={!modelReady}>
                    <Text style={s.exampleText}>{q}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>
        )}
        {items.map((it, i) => (
          <View key={i} style={s.item}>
            <View style={s.qBubble}>
              <Text style={s.q}>{it.q}</Text>
            </View>
            {it.pending && !it.a ? (
              <Text style={s.working} accessibilityLiveRegion="polite">{it.stage ? `${it.stage} Summaries read the whole document, so this takes a few minutes.` : 'Searching your documents and reading the best passages… this can take a few seconds.'}</Text>
            ) : (
              <Text style={[s.a, it.failed && s.err]} selectable>
                {it.a}
                {it.pending ? ' ▍' : ''}
              </Text>
            )}
            {it.res && it.a && !it.failed && (
              <TouchableOpacity
                onPress={() => {
                  if (readingIdx === i && isSpeaking()) {
                    stopSpeaking();
                  } else {
                    setReadingIdx(i);
                    speakAnswer(it.a);
                  }
                }}
                accessibilityRole="button"
                style={s.detailsBtn}>
                <Text style={s.detailsText}>{readingIdx === i && isSpeaking() ? '■ Stop reading' : '🔊 Read aloud'}</Text>
              </TouchableOpacity>
            )}
            {it.res?.note && <Text style={s.stoppedNote}>{it.res.note}</Text>}
            {it.res?.stopped && <Text style={s.stoppedNote}>{it.a ? 'Stopped. This answer is incomplete.' : 'Stopped before an answer was written.'}</Text>}
            {it.failed && noModelError(it.a) && <Btn label="Open Models" onPress={() => go('models')} style={{alignSelf: 'flex-start', marginTop: 6}} />}
            {it.res && (
              <View>
                <View style={s.sources}>
                  {groupSources(it.res.sources, it.res.cited).map(g => (
                    <TouchableOpacity key={g.key} onPress={() => setOpen(g)} accessibilityRole="button" accessibilityLabel={`Source ${g.label}. Show passage`} style={[s.src, g.cited && s.srcCited]}>
                      <Text style={[s.srcText, g.cited && {color: C.primary}]} numberOfLines={1}>{g.label}</Text>
                    </TouchableOpacity>
                  ))}
                  {it.res.summaryOf && <Text style={s.muted}>Summary of the whole document: {it.res.summaryOf}</Text>}
                  {it.res.sources.length === 0 && !it.res.stopped && !it.res.summaryOf && <Text style={s.muted}>No matching passages found</Text>}
                </View>
                <TouchableOpacity onPress={() => setDetails(d => (d.includes(i) ? d.filter(x => x !== i) : [...d, i]))} accessibilityRole="button" style={s.detailsBtn}>
                  <Text style={s.detailsText}>{details.includes(i) ? 'Hide details' : 'Details'}</Text>
                </TouchableOpacity>
                {details.includes(i) && <Text style={s.meta} selectable>{formatDetails(it.res)}</Text>}
              </View>
            )}
          </View>
        ))}
      </ScrollView>

      {talk && (
        <TouchableOpacity
          activeOpacity={isSpeaking() ? 0.7 : 1}
          disabled={!isSpeaking()}
          onPress={stopSpeaking}
          accessibilityRole={isSpeaking() ? 'button' : 'text'}
          style={s.talkBar}>
          <Text style={s.talkText} accessibilityLiveRegion="polite">{talkStage}{stageSecs > 0 ? `  ${stageSecs} s` : ''}</Text>
          {isSpeaking() && (
            <View style={s.talkInterrupt}>
              <Text style={s.talkInterruptText}>Speak now</Text>
            </View>
          )}
        </TouchableOpacity>
      )}
      {voiceMsg && <Text style={s.muted} accessibilityLiveRegion="polite">{voiceMsg}</Text>}
      <View style={s.inputRow}>
        <TextInput
          style={s.input}
          value={input}
          onChangeText={setInput}
          placeholder={talk ? 'Voice chat active' : 'Ask about your documents'}
          accessibilityLabel="Question"
          onSubmitEditing={() => send()}
          editable={!busy && !talk}
          returnKeyType="send"
        />
        {(!busy || talk) && (
          <Btn label={talk ? '■ End' : '🎙 Talk'} kind={talk ? 'danger' : 'ghost'} onPress={startTalk} style={s.talkBtn} />
        )}
        {!talk &&
          (busy ? (
            <Btn label={stopping ? 'Stopping…' : '■ Stop'} kind="danger" onPress={stop} disabled={stopping} style={s.sendBtn} />
          ) : (
            <Btn label="Send" onPress={() => send()} disabled={!input.trim()} style={s.sendBtn} />
          ))}
      </View>

      <Modal visible={sheet} transparent animationType="slide" onRequestClose={() => setSheet(false)}>
        <View style={s.scrim}>
          <View style={[s.sheet, sheetPad]}>
            <Text style={s.sheetTitle}>Filters</Text>
            <Text style={s.label}>Imported</Text>
            <View style={s.wrap}>
              {DATE_RANGES.map(r => (
                <Chip key={r} label={DATE_LABEL[r]} on={range === r} onPress={() => setRange(r)} />
              ))}
            </View>
            <Text style={s.label}>Only search in these files {picked.length ? '' : '(all files)'}</Text>
            <ScrollView style={{maxHeight: 220}}>
              <View style={s.wrap}>
                {files.map(f => (
                  <Chip key={f} label={f} on={picked.includes(f)} onPress={() => toggle(f)} />
                ))}
                {files.length === 0 && <Text style={s.muted}>No documents imported yet</Text>}
              </View>
            </ScrollView>
            <View style={s.sheetBtns}>
              <Btn label="Clear" kind="ghost" onPress={() => { setPicked([]); setRange('any'); }} />
              <Btn label="Done" onPress={() => setSheet(false)} />
            </View>
          </View>
        </View>
      </Modal>

      <Modal visible={!!open} transparent animationType="slide" onRequestClose={() => setOpen(null)}>
        <View style={s.scrim}>
          <View style={[s.sheet, sheetPad]}>
            <Text style={s.sheetTitle}>{open?.label}</Text>
            <ScrollView style={{maxHeight: 360}}>
              {open?.passages.map(p => (
                <View key={p.n} style={{marginBottom: 12}}>
                  <Text style={s.muted}>[{p.n}]{p.heading ? ` ${p.heading}` : ''}</Text>
                  <Text style={s.passage} selectable>{p.text.replace(/^#{1,6}\s*/gm, '')}</Text>
                </View>
              ))}
            </ScrollView>
            <Btn label="Close" onPress={() => setOpen(null)} />
          </View>
        </View>
      </Modal>
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  top: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6},
  filterBtn: {minHeight: MIN_TAP, justifyContent: 'center', paddingHorizontal: 4},
  filterText: {color: C.primary, fontWeight: '700', fontSize: 16},
  banner: {backgroundColor: '#FFF4E0', borderRadius: 12, padding: 12, marginBottom: 8, gap: 8},
  bannerText: {color: '#6b3b00', fontWeight: '600'},
  list: {flex: 1},
  empty: {paddingVertical: 16},
  emptyTitle: {fontSize: 20, fontWeight: '700', color: C.text, marginBottom: 6},
  example: {minHeight: MIN_TAP, justifyContent: 'center', borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 14, marginTop: 8},
  exampleText: {color: C.text},
  exampleOff: {opacity: 0.45},
  item: {paddingVertical: 10},
  qBubble: {alignSelf: 'flex-end', backgroundColor: C.soft, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 8, maxWidth: '88%', marginBottom: 8},
  q: {color: C.text, fontWeight: '600'},
  a: {fontSize: 16, lineHeight: 23, color: C.text},
  err: {color: C.danger},
  stoppedNote: {color: C.muted, fontStyle: 'italic', marginTop: 4},
  working: {color: C.muted, fontStyle: 'italic'},
  sources: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8},
  src: {minHeight: 40, maxWidth: '100%', justifyContent: 'center', borderWidth: 1, borderColor: C.line, borderRadius: 20, paddingHorizontal: 12},
  srcCited: {borderColor: C.primary, backgroundColor: C.soft},
  srcText: {color: C.muted, fontSize: 13},
  detailsBtn: {minHeight: MIN_TAP, justifyContent: 'center', alignSelf: 'flex-start'},
  detailsText: {color: C.muted, textDecorationLine: 'underline'},
  meta: {color: C.muted, fontSize: 12, marginBottom: 6},
  muted: {color: C.muted},
  talkBar: {minHeight: MIN_TAP, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: C.soft, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8, marginTop: 4},
  talkText: {color: C.primary, fontWeight: '600', flex: 1},
  talkInterrupt: {paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: C.primary, marginLeft: 8},
  talkInterruptText: {color: C.onPrimary, fontWeight: '600', fontSize: 13},
  talkBtn: {minWidth: 88},
  inputRow: {flexDirection: 'row', gap: 8, alignItems: 'center', paddingTop: 8},
  sendBtn: {minWidth: 104},
  input: {flex: 1, borderWidth: 1, borderColor: '#bbb', borderRadius: 24, paddingHorizontal: 16, height: MIN_TAP + 4},
  scrim: {flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end'},
  sheet: {backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 20, gap: 8},
  sheetTitle: {fontSize: 18, fontWeight: '700', color: C.text},
  label: {color: C.muted, marginTop: 8},
  wrap: {flexDirection: 'row', flexWrap: 'wrap', rowGap: 8},
  sheetBtns: {flexDirection: 'row', justifyContent: 'space-between', marginTop: 12},
  passage: {color: C.text, lineHeight: 21},
});
