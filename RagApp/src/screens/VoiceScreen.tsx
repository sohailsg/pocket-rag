// Full-screen voice agent: tap once, then just talk. It listens, thinks, answers out loud and listens again.
import React, {useEffect, useRef, useState} from 'react';
import {Animated, DeviceEventEmitter, Easing, ScrollView, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {Btn, C} from '../ui/kit';
import {agentCtxNeeded, agentDocStatus, canAnswer, converse, stopGeneration, warmAgent} from '../rag/engine';
import {listModelFiles} from '../models/files';
import {AGENT_NAME, compactHistory, filler, isGoodbye, type AgentTurn} from '../rag/agent';
import {cancelListening, ensureMic, listenOnce, setKeepAwake, warmUpStt} from '../voice/stt';
import {isSpeaking, queueSentences, speakRemaining, speakStreaming, stopSpeaking, warmUpTts, whenSilent} from '../voice/tts';
import {hasSpoken, NOTHING_SPOKEN} from '../voice/speakable';
import {VoiceTurn} from '../voice/turnLog';
import {activateChat, currentModels, onModelsChanged} from '../models/manager';
import type {Tab} from '../../App';

type Phase = 'idle' | 'starting' | 'listening' | 'thinking' | 'speaking';
const COLOR: Record<Phase, string> = {idle: '#90A4AE', starting: '#90A4AE', listening: '#1E88E5', thinking: '#FFB300', speaking: '#43A047'};
const LABEL: Record<Phase, string> = {
  idle: 'Tap to talk',
  starting: 'Getting ready…',
  listening: 'Listening…',
  thinking: 'Thinking…',
  speaking: 'Speaking · tap to interrupt',
};
const PULSE_MS: Record<Phase, number> = {idle: 0, starting: 900, listening: 1100, thinking: 450, speaking: 650};

type Shown = {question: string; answer: string; firstSoundS?: number; docs?: boolean};

export default function VoiceScreen({active, go}: {active: boolean; go: (t: Tab) => void}) {
  const [phase, setPhaseState] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const [heard, setHeard] = useState('');
  const [reply, setReply] = useState('');
  const [turns, setTurns] = useState<Shown[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const on = useRef(false);
  const history = useRef<AgentTurn[]>([]);
  const [cur, setCur] = useState(currentModels());
  useEffect(() => onModelsChanged(() => setCur(currentModels())), []);
  // Which documents the agent has read; refreshed whenever the tab opens (a file may have been imported meanwhile).
  const [docs, setDocs] = useState(() => agentDocStatus());
  useEffect(() => {
    if (active) {
      setDocs(agentDocStatus());
    }
  }, [active, cur]);

  // As soon as the tab is open with a chat model: make sure the model can hold the whole document, then read it
  // in the background, so the first question only has to read the question.
  const [prep, setPrep] = useState<string | null>(null);
  useEffect(() => {
    if (!active || !cur.chat || cur.restoring || on.current) {
      return;
    }
    const need = agentCtxNeeded();
    if (!need) {
      warmAgent();
      return;
    }
    setPrep('Getting ready to read your whole document…');
    (async () => {
      const f = (await listModelFiles()).find(m => m.name === cur.chat);
      if (f) {
        await activateChat(f, need);
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        setPrep(null);
        setDocs(agentDocStatus());
        warmAgent();
      });
  }, [active, cur.chat, cur.restoring]);

  // The orb breathes; faster while thinking.
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const ms = PULSE_MS[phase];
    if (!ms) {
      scale.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(scale, {toValue: phase === 'thinking' ? 1.06 : 1.12, duration: ms, easing: Easing.inOut(Easing.quad), useNativeDriver: true}),
        Animated.timing(scale, {toValue: 1, duration: ms, easing: Easing.inOut(Easing.quad), useNativeDriver: true}),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, scale]);

  // Leaving the tab ends the conversation, so the mic never stays open in the background.
  useEffect(() => {
    if (!active && on.current) {
      end();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  useEffect(() => () => setKeepAwake(false), []);

  const end = (msg?: string) => {
    on.current = false;
    setKeepAwake(false);
    cancelListening().catch(() => {});
    stopGeneration();
    stopSpeaking();
    setPhase('idle');
    setNote(msg ?? null);
  };

  const interrupt = () => {
    stopGeneration();
    stopSpeaking();
  };

  const start = async () => {
    if (!canAnswer()) {
      setNote('Pick a chat model on the Models tab first.');
      return;
    }
    on.current = true;
    setNote(null);
    setPhase('starting');
    setKeepAwake(true);
    warmUpTts();
    warmUpStt();
    warmAgent(); // read the persona and document while the mic opens and the user speaks
    try {
      await ensureMic();
    } catch (e: any) {
      end(e?.message ?? String(e));
      return;
    }
    let quiet = 0;
    let n = turns.length;
    try {
      while (on.current) {
        setPhase('listening');
        const h = await listenOnce(12000, 700);
        if (!on.current || h.reason === 'cancelled') {
          break;
        }
        if (!h.text) {
          if (++quiet >= 3) {
            end('I paused because I did not hear anything. Tap to talk again.');
            return;
          }
          continue;
        }
        quiet = 0;
        setHeard(h.text);
        setReply('');
        if (isGoodbye(h.text)) {
          queueSentences(['Okay, talk to you later!']);
          setReply('Okay, talk to you later!');
          await whenSilent();
          end();
          return;
        }
        setPhase('thinking');
        const model = currentModels();
        const turn = new VoiceTurn({source: 'mic', mode: 'agent', stt: 'whisper', sttMs: h.ms, model: model.chat, embed: model.embed, heard: h.text}, h.reason === 'speech' ? h.silenceMs : 0);
        turn.mark('speechEnd', h.clipAt);
        turn.mark('transcript');
        let firstSound = 0;
        const sub = DeviceEventEmitter.addListener('TtsAudioStart', (e: {at: number}) => {
          if (!firstSound) {
            firstSound = e.at;
            setPhase(phaseRef.current === 'thinking' ? 'speaking' : phaseRef.current);
          }
        });
        let spoken = NOTHING_SPOKEN;
        const turnNo = n++;
        history.current = compactHistory(history.current);
        const res = await converse({
          utterance: h.text,
          history: history.current,
          // Say "let me check" right away while the documents are searched and the answer is prepared.
          onSearch: () => {
            queueSentences([filler(turnNo)]);
            turn.mark('firstSentence');
          },
          onMark: m => turn.mark(m),
          onToken: partial => {
            setReply(partial);
            spoken = speakStreaming(partial, spoken);
            if (hasSpoken(spoken)) {
              turn.mark('firstSentence');
            }
          },
        });
        if (!res.stopped) {
          speakRemaining(res.reply, spoken);
        }
        setReply(res.reply);
        if (isSpeaking()) {
          setPhase('speaking');
          await whenSilent();
        }
        sub.remove();
        if (res.reply) {
          history.current = [...history.current, {said: h.text, sent: res.sent, answer: res.reply}];
          const firstSoundS = firstSound ? Math.max(0, (firstSound - h.clipAt) / 1000) : undefined;
          setTurns(t => [...t, {question: h.text, answer: res.reply, firstSoundS, docs: res.usedDocs}]);
        }
        turn.finish({agent: true, usedDocs: res.usedDocs, reply: res.reply, promptTokens: res.promptTokens ?? null, tokens: res.tokens, tps: Math.round(res.tokensPerSec * 10) / 10, stopped: res.stopped});
      }
    } catch (e: any) {
      end(e?.message ?? String(e));
      return;
    }
    if (on.current) {
      end();
    }
  };

  const tapOrb = () => {
    const p = phaseRef.current;
    if (p === 'idle') {
      start();
    } else if (p === 'thinking' || p === 'speaking') {
      interrupt(); // stop talking; the loop goes straight back to listening
    } else if (p === 'listening') {
      end();
    }
  };

  const newConversation = () => {
    end();
    history.current = [];
    setTurns([]);
    setHeard('');
    setReply('');
  };

  const last = turns.length ? turns[turns.length - 1] : null;
  const live = phase !== 'idle';
  return (
    <View style={s.root}>
      <View style={s.header}>
        <Text style={s.title}>{AGENT_NAME}</Text>
        <Text style={s.sub}>Offline voice assistant · {cur.chat ?? 'no chat model'}</Text>
        <Text style={s.sub} numberOfLines={2}>
          {docs.files.length === 0
            ? 'No documents yet: add one on the Library tab'
            : docs.whole
              ? `Has read: ${docs.files.join(', ')}`
              : `Searches: ${docs.files.join(', ')} (too long to read whole)`}
        </Text>
      </View>

      <ScrollView style={s.history} contentContainerStyle={s.historyContent}>
        {turns.slice(0, -1).map((t, i) => (
          <View key={i} style={s.oldTurn}>
            <Text style={s.oldYou}>{t.question}</Text>
            <Text style={s.oldBot}>{t.answer}</Text>
          </View>
        ))}
      </ScrollView>

      <View style={s.center}>
        <TouchableOpacity onPress={tapOrb} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={LABEL[phase]}>
          <Animated.View style={[s.orb, {backgroundColor: COLOR[phase], transform: [{scale}]}]}>
            <Text style={s.orbIcon}>{phase === 'speaking' ? '◼' : phase === 'thinking' ? '…' : '🎙'}</Text>
          </Animated.View>
        </TouchableOpacity>
        <Text style={[s.phase, {color: COLOR[phase] === '#90A4AE' ? C.muted : COLOR[phase]}]} accessibilityLiveRegion="polite">
          {LABEL[phase]}
        </Text>
      </View>

      <View style={s.captions}>
        {!!heard && <Text style={s.you}>“{heard}”</Text>}
        {!!(reply || last?.answer) && <Text style={s.bot}>{reply || last?.answer}</Text>}
        {!live && last?.firstSoundS != null && (
          <Text style={s.meta}>
            Replied in {last.firstSoundS.toFixed(1)} s{last.docs ? ' · used your documents' : ''}
          </Text>
        )}
        {!heard && !live && <Text style={s.hint}>Tap the mic and just talk. Ask about your documents, or say hi. Say “goodbye” to finish.</Text>}
        {prep && <Text style={s.meta}>{prep}</Text>}
        {note && <Text style={s.note}>{note}</Text>}
        {note && /Models tab/.test(note) && <Btn label="Open Models" kind="ghost" onPress={() => go('models')} />}
      </View>

      <View style={s.controls}>
        {live ? <Btn label="End conversation" kind="danger" onPress={() => end()} /> : <Btn label="New conversation" kind="ghost" onPress={newConversation} disabled={turns.length === 0} />}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  root: {flex: 1},
  header: {alignItems: 'center', marginTop: 4},
  title: {fontSize: 26, fontWeight: '800', color: C.text},
  sub: {color: C.muted, fontSize: 13},
  history: {flexGrow: 0, maxHeight: 150, marginTop: 6},
  historyContent: {paddingVertical: 4},
  oldTurn: {marginBottom: 8},
  oldYou: {color: C.muted, fontStyle: 'italic'},
  oldBot: {color: C.text},
  center: {alignItems: 'center', justifyContent: 'center', flex: 1, minHeight: 230},
  orb: {width: 170, height: 170, borderRadius: 85, alignItems: 'center', justifyContent: 'center', elevation: 6},
  orbIcon: {fontSize: 54, color: '#fff'},
  phase: {marginTop: 18, fontSize: 18, fontWeight: '700'},
  captions: {minHeight: 140, paddingHorizontal: 4},
  you: {fontSize: 16, color: C.muted, fontStyle: 'italic', marginBottom: 8, textAlign: 'center'},
  bot: {fontSize: 20, color: C.text, lineHeight: 28, textAlign: 'center'},
  meta: {color: C.muted, fontSize: 12, textAlign: 'center', marginTop: 6},
  hint: {color: C.muted, textAlign: 'center', fontSize: 15},
  note: {color: C.danger, textAlign: 'center', marginTop: 6},
  controls: {paddingVertical: 8},
});
