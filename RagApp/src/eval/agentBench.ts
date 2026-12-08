// Scripted conversation with the voice agent (no microphone needed): each line goes through the same brain and voice as
// the Talk tab, and the reply, whether documents were used, and the time to first sound are logged as AGENT_TURN lines.
// Documents: eval/agent/doc.md (adb push), ingested into its own agent.db so the user's Library is untouched.
import {DeviceEventEmitter} from 'react-native';
import {useDb} from '../db';
import {converse, embedder, warmAgent} from '../rag/engine';
import {compactHistory, filler, type AgentTurn} from '../rag/agent';
import {hasSpoken, NOTHING_SPOKEN} from '../voice/speakable';
import {queueSentences, speakRemaining, speakStreaming, warmUpTts, whenSilent} from '../voice/tts';
import {logLine, VoiceTurn} from '../voice/turnLog';
import {EVAL_DIR, ingestEvalDocs} from './retrievalRun';
import {ensureModels} from './voiceBench';

/** Chit-chat, document questions, a vague follow-up, memory, thanks: what a live demo goes through. */
export const AGENT_SCRIPT = [
  'Hi there!',
  'Can you read the file I uploaded?',
  'What is this document about?',
  'How many days of annual leave do I get?',
  'Can you tell me a bit more about that?',
  'What is the most important point in it?',
  'Thanks, that is helpful.',
  'What did I ask you first?',
];

export async function runAgentBench(log: (s: string) => void, script = AGENT_SCRIPT): Promise<void> {
  const run = `ag${Date.now()}`;
  await ensureModels(log);
  try {
    log('ingesting eval/agent/doc.md into agent.db...');
    await ingestEvalDocs(800, embedder, 'agent.db', 0, {name: 'agent', dir: `${EVAL_DIR}agent/`, docs: ['doc.md'], questions: []});
    warmUpTts();
    warmAgent();
    let history: AgentTurn[] = [];
    for (const [i, utterance] of script.entries()) {
      const turn = new VoiceTurn({run, mode: 'agent', source: 'text', turn: i + 1, heard: utterance});
      const t0 = Date.now();
      turn.mark('speechEnd', t0);
      turn.mark('transcript', t0);
      let firstSound = 0;
      const sub = DeviceEventEmitter.addListener('TtsAudioStart', (e: {at: number}) => {
        firstSound = firstSound || e.at;
      });
      let spoken = NOTHING_SPOKEN;
      history = compactHistory(history);
      const res = await converse({
        utterance,
        history,
        onSearch: () => {
          queueSentences([filler(i)]);
          turn.mark('firstSentence');
        },
        onMark: m => turn.mark(m),
        onToken: p => {
          spoken = speakStreaming(p, spoken);
          if (hasSpoken(spoken)) {
            turn.mark('firstSentence');
          }
        },
      });
      speakRemaining(res.reply, spoken);
      await whenSilent();
      sub.remove();
      history.push({said: utterance, sent: res.sent, answer: res.reply});
      const row = {run, i: i + 1, you: utterance, reply: res.reply, docs: res.usedDocs, firstSoundMs: firstSound ? firstSound - t0 : null, ttftMs: res.ttftMs, promptTokens: res.promptTokens ?? null, tps: Math.round(res.tokensPerSec * 10) / 10};
      logLine('AGENT_TURN', row);
      log(`${i + 1}. you: ${utterance}\n   ${res.usedDocs ? '[docs] ' : ''}${res.reply}  (first sound ${row.firstSoundMs ?? '-'} ms)`);
      await turn.finish({agent: true, usedDocs: res.usedDocs});
    }
    log('agent conversation done; collect with: adb logcat -d -s ReactNativeJS | grep AGENT_TURN');
  } finally {
    useDb('rag.db'); // eslint-disable-line react-hooks/rules-of-hooks -- not a React hook
  }
}
