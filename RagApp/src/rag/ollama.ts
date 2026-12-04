// Client for an Ollama server (user-run). Streams NDJSON from POST /api/chat. React Native's fetch cannot stream a
// response body, so this uses XMLHttpRequest and reads the growing responseText.
import type {Msg} from './prompt';

export type OllamaConfig = {url: string; model: string};
export type OllamaResult = {text: string; cut: boolean; promptTokens: number; tokens: number; tokensPerSec: number; promptMs: number};

export const normalizeUrl = (u: string): string => {
  const t = u.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(t) ? t : `http://${t}`;
};

/** Split newly received NDJSON text into complete JSON objects; returns the unfinished tail to keep. */
export function parseNdjson(buffer: string): {items: any[]; rest: string} {
  const lines = buffer.split('\n');
  const rest = lines.pop() ?? '';
  const items: any[] = [];
  for (const l of lines) {
    if (l.trim()) {
      try {
        items.push(JSON.parse(l));
      } catch {
        // a damaged line is skipped; the final "done" object carries the totals
      }
    }
  }
  return {items, rest};
}

export type ChatBody = {model: string; messages: Msg[]; stream: true; think: false; options: Record<string, unknown>; keep_alive: string};

export function buildChatBody(cfg: OllamaConfig, messages: Msg[], o: {numPredict: number; temperature: number; numCtx: number; stop?: string[]; repeatPenalty?: number}): ChatBody {
  return {
    model: cfg.model,
    messages,
    stream: true,
    think: false, // reasoning models: answer directly
    keep_alive: '30m',
    options: {num_predict: o.numPredict, temperature: o.temperature, num_ctx: o.numCtx, ...(o.stop ? {stop: o.stop} : {}), ...(o.repeatPenalty ? {repeat_penalty: o.repeatPenalty} : {})},
  };
}

export type Handle = {abort: () => void};

export function ollamaChat(
  cfg: OllamaConfig,
  body: ChatBody,
  onToken: ((partial: string) => void) | undefined,
  register?: (h: Handle) => void,
): Promise<OllamaResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let seen = 0;
    let buf = '';
    let text = '';
    let final: any = null;
    let aborted = false;
    const eat = () => {
      buf += xhr.responseText.slice(seen);
      seen = xhr.responseText.length;
      const {items, rest} = parseNdjson(buf);
      buf = rest;
      for (const it of items) {
        if (it.error) {
          reject(new Error(String(it.error)));
          return;
        }
        if (it.message?.content) {
          text += it.message.content;
          onToken?.(text);
        }
        if (it.done) {
          final = it;
        }
      }
    };
    xhr.open('POST', `${normalizeUrl(cfg.url)}/api/chat`);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onprogress = eat;
    xhr.onload = () => {
      eat();
      if (xhr.status >= 400 && !final) {
        reject(new Error(`Ollama server answered ${xhr.status}: ${xhr.responseText.slice(0, 200)}`));
        return;
      }
      const evalNs = final?.eval_duration ?? 0;
      resolve({
        text: text.trim(),
        cut: final?.done_reason === 'length',
        promptTokens: final?.prompt_eval_count ?? 0,
        tokens: final?.eval_count ?? 0,
        tokensPerSec: evalNs ? (final.eval_count / evalNs) * 1e9 : 0,
        promptMs: Math.round((final?.prompt_eval_duration ?? 0) / 1e6),
      });
    };
    xhr.onerror = () => reject(new Error(`Cannot reach the Ollama server at ${normalizeUrl(cfg.url)}. Check the address and that the phone can reach it.`));
    xhr.ontimeout = () => reject(new Error('The Ollama server took too long to answer.'));
    xhr.onabort = () => {
      aborted = true;
      resolve({text: text.trim(), cut: false, promptTokens: 0, tokens: 0, tokensPerSec: 0, promptMs: 0});
    };
    xhr.timeout = 15 * 60 * 1000;
    register?.({abort: () => !aborted && xhr.abort()});
    xhr.send(JSON.stringify(body));
  });
}

/** Names of the models installed on the server (for the settings screen). */
export async function listOllamaModels(url: string): Promise<string[]> {
  const res = await fetch(`${normalizeUrl(url)}/api/tags`);
  if (!res.ok) {
    throw new Error(`Server answered ${res.status}`);
  }
  return ((await res.json()).models ?? []).map((m: any) => String(m.name));
}
