// Pure helpers for telling embedding models from chat models and configuring them. Unit-tested.
import type {EmbedderOptions} from '../rag/embedder';

/** Embedding models are recognised by file name (GGUF metadata is not read on the JS side). */
const looksLikeEmbedding = (n: string) => /(minilm|embed|bge|e5-|gte-|nomic|^gemma\.gguf$)/i.test(n);
const looksLikeSpeech = (n: string) => /^ggml-.+\.bin$/i.test(n);

export type ModelKind = 'chat' | 'search' | 'voice';
/** What the user chose when adding a file; it wins over the guess from the file name. */
let chosen: Record<string, ModelKind> = {};
export const setChosenKinds = (k: Record<string, ModelKind>) => {
  chosen = {...k};
};
export const modelKind = (n: string): ModelKind => chosen[n] ?? (looksLikeSpeech(n) ? 'voice' : looksLikeEmbedding(n) ? 'search' : 'chat');
export function isEmbeddingModel(fileName: string): boolean {
  return modelKind(fileName) === 'search';
}

/** The name stored in chunks.embed_model: vectors from different models must never be mixed. */
export function embedModelName(fileName: string): string {
  return fileName.replace(/\.gguf$/i, '');
}

export function embedderOptionsFor(fileName: string): EmbedderOptions {
  if (/gemma/i.test(fileName)) {
    return {queryPrefix: 'task: search result | query: ', docPrefix: 'title: none | text: ', nCtx: 1024};
  }
  if (/nomic/i.test(fileName)) {
    return {queryPrefix: 'search_query: ', docPrefix: 'search_document: ', nCtx: 1024};
  }
  if (/e5-/i.test(fileName)) {
    return {queryPrefix: 'query: ', docPrefix: 'passage: ', nCtx: 512};
  }
  return {};
}

export function formatBytes(n: number): string {
  if (n >= 1e9) {
    return (n / 1e9).toFixed(2) + ' GB';
  }
  return Math.round(n / 1e6) + ' MB';
}

/** Whisper speech-to-text models are ggml-*.bin files; they are used by the microphone button, not the chat. */
export const isSpeechModel = (fileName: string): boolean => modelKind(fileName) === 'voice';
