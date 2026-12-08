// Loads models and remembers the choice, so the app starts ready after a restart.
import {getDb} from '../db';
import {embedder, getProvider, llmLoaded, loadLlm, setProvider} from '../rag/engine';
import {adoptPushedModels, listModelFiles, type ModelFile} from './files';
import {embedderOptionsFor, embedModelName, setChosenKinds, type ModelKind} from './names';
import {DEFAULT_CTX, parseSaved, planRestore} from './restore';
import {ramTier} from './catalog';
import {memInfo} from '../voice/turnLog';

const get = (key: string): string | null => {
  const r = getDb().executeSync('SELECT value FROM settings WHERE key = ?', [key]).rows as any[];
  return r.length ? String(r[0].value) : null;
};
const put = (key: string, value: string | null) => {
  if (value === null) {
    getDb().executeSync('DELETE FROM settings WHERE key = ?', [key]);
  } else {
    getDb().executeSync('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]);
  }
};

let chatName: string | null = null;
let embedName: string | null = null;
let restoring = false;
let notice: string | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(f => f());

export const onModelsChanged = (f: () => void) => {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
};
export type OllamaSettings = {enabled: boolean; url: string; model: string; ctx: number};
export const DEFAULT_OLLAMA_URL = 'http://10.0.2.2:11434'; // the host machine, as seen from the Android emulator
export const getOllama = (): OllamaSettings => ({
  enabled: get('provider') === 'ollama',
  url: get('ollamaUrl') ?? DEFAULT_OLLAMA_URL,
  model: get('ollamaModel') ?? '',
  ctx: Number(get('ollamaCtx')) || 4096,
});
/** Remember the Ollama choice and switch the answer engine to it (or back to the phone model). */
/** Remember which kind (chat / search / voice) the user said a file is. */
export function loadModelKinds(): void {
  try {
    setChosenKinds(JSON.parse(get('modelKinds') ?? '{}'));
  } catch {
    setChosenKinds({});
  }
}
export function saveModelKind(name: string, kind: ModelKind): void {
  let cur: Record<string, ModelKind> = {};
  try {
    cur = JSON.parse(get('modelKinds') ?? '{}');
  } catch {}
  cur[name] = kind;
  put('modelKinds', JSON.stringify(cur));
  setChosenKinds(cur);
}
export const getVoiceModel = (): string | null => get('voiceModel');
export const saveVoiceModel = (name: string): void => put('voiceModel', name);

export function saveOllama(o: OllamaSettings): void {
  put('provider', o.enabled ? 'ollama' : 'device');
  put('ollamaUrl', o.url);
  put('ollamaModel', o.model);
  put('ollamaCtx', String(o.ctx));
  setProvider(o.enabled && o.model ? {kind: 'ollama', url: o.url, model: o.model, ctx: o.ctx} : {kind: 'device'});
  changed();
}
const applySavedProvider = () => {
  const o = getOllama();
  if (o.enabled && o.model) {
    setProvider({kind: 'ollama', url: o.url, model: o.model, ctx: o.ctx});
  }
};
export const currentModels = () => ({chat: getProvider().kind === 'ollama' ? `Ollama: ${(getProvider() as any).model}` : llmLoaded() ? chatName : null, embed: embedder.loaded ? embedName : null, restoring, notice});
export const savedContext = () => parseSaved(get).ctx;

export async function activateChat(m: ModelFile, ctx: number): Promise<void> {
  await loadLlm(ctx, m.path);
  chatName = m.name;
  put('chatModel', m.name);
  put('ctx', String(ctx));
  changed();
}

export async function activateEmbedder(m: ModelFile): Promise<void> {
  await embedder.configure(m.path, embedModelName(m.name), embedderOptionsFor(m.name));
  await embedder.load();
  embedName = embedder.name;
  put('embedModel', m.name);
  changed();
}

/** Forget a deleted model so it is not restored (and unloaded models stay unloaded). */
export function forgetModel(name: string): void {
  if (get('chatModel') === name) {
    put('chatModel', null);
  }
  if (get('embedModel') === name) {
    put('embedModel', null);
  }
}

/** Called once at startup: loads the embedder first (small), then the chat model. Failures become a notice, not a crash. */
export async function restoreModels(): Promise<void> {
  loadModelKinds();
  applySavedProvider();
  if (restoring || llmLoaded() || embedder.loaded) {
    return;
  }
  restoring = true;
  notice = null;
  changed();
  try {
    // Models copied over USB (adb push to Android/data/com.ragapp/files/models) are moved into the app on start.
    const adopted = await adoptPushedModels().catch(() => [] as string[]);
    if (adopted.length) {
      notice = `Added ${adopted.length} model file${adopted.length === 1 ? '' : 's'} copied to the phone.`;
      changed();
    }
    const tier = ramTier((await memInfo())?.totalMb ?? 0);
    const plan = planRestore(parseSaved(get), await listModelFiles(), tier);
    const problems: string[] = plan.missing.map(n => `${n} is no longer installed`);
    for (const step of [
      {m: plan.embed, run: (m: ModelFile) => activateEmbedder(m)},
      {m: plan.chat, run: (m: ModelFile) => activateChat(m, plan.ctx)},
    ]) {
      if (step.m) {
        try {
          await step.run(step.m);
        } catch (e: any) {
          problems.push(`Could not load ${step.m.name}: ${e?.message ?? String(e)}`);
        }
      }
    }
    notice = problems.length ? problems.join('. ') : null;
  } catch (e: any) {
    notice = 'Could not restore models: ' + (e?.message ?? String(e));
  }
  restoring = false;
  changed();
}

export {DEFAULT_CTX};
