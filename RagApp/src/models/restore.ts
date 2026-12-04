// Pure logic for remembering which models were in use (unit-tested).
import type {ModelFile} from './files';
import {isEmbeddingModel} from './names';

export type SavedModels = {chat: string | null; embed: string | null; ctx: number};
export const DEFAULT_CTX = 2048;
const VALID_CTX = [2048, 4096, 8192];

export function parseSaved(get: (key: string) => string | null): SavedModels {
  const ctx = Number(get('ctx'));
  return {chat: get('chatModel'), embed: get('embedModel'), ctx: VALID_CTX.includes(ctx) ? ctx : DEFAULT_CTX};
}

export type RestorePlan = {chat: ModelFile | null; embed: ModelFile | null; ctx: number; missing: string[]};

/** Match saved names against the files that are actually installed; a deleted file is reported, never loaded. */
export function planRestore(saved: SavedModels, files: ModelFile[]): RestorePlan {
  const missing: string[] = [];
  const find = (name: string | null, wantEmbedding: boolean) => {
    if (!name) {
      return null;
    }
    const f = files.find(x => x.name === name && isEmbeddingModel(x.name) === wantEmbedding);
    if (!f) {
      missing.push(name);
    }
    return f ?? null;
  };
  // First run (nothing saved): prefer EmbeddingGemma, the best search model in the evaluation.
  const embed = saved.embed ? find(saved.embed, true) : files.find(x => isEmbeddingModel(x.name) && /embeddinggemma/i.test(x.name)) ?? null;
  return {chat: find(saved.chat, false), embed, ctx: saved.ctx, missing};
}
