// Download-once model catalog (plan Phase 4) and RAM-tier choice (Phase 1). Pure: no React Native imports. Unit-tested.
// Every file is pinned to a Hugging Face commit and checked against its SHA-256 after download, so a changed or
// corrupted upstream file is rejected instead of loaded. Sizes, hashes and licences were read from the HF API (2026-12-08).
import type {ModelKind} from './names';

export type CatalogEntry = {
  id: string;
  file: string; // name in the app's model folder (also decides the vector tag for search models: keep stable)
  kind: ModelKind;
  label: string;
  repo: string;
  revision: string; // pinned commit
  path: string; // file name in the repo
  sha256: string;
  bytes: number;
  license: string;
};

export const CATALOG: CatalogEntry[] = [
  {id: 'qwen3.5-2b-q4km', file: 'Qwen3.5-2B-Q4_K_M.gguf', kind: 'chat', label: 'Qwen3.5 2B (Q4_K_M)', repo: 'unsloth/Qwen3.5-2B-GGUF', revision: 'f6d5376be1edb4d416d56da11e5397a961aca8ae', path: 'Qwen3.5-2B-Q4_K_M.gguf', sha256: 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223', bytes: 1280835840, license: 'Apache-2.0'},
  {id: 'qwen3.5-2b-q3km', file: 'Qwen3.5-2B-Q3_K_M.gguf', kind: 'chat', label: 'Qwen3.5 2B (Q3_K_M)', repo: 'unsloth/Qwen3.5-2B-GGUF', revision: 'f6d5376be1edb4d416d56da11e5397a961aca8ae', path: 'Qwen3.5-2B-Q3_K_M.gguf', sha256: '8b049f98461020b7e15797e13413fc63b9b500ffa883c74618b618ecbc2bfccf', bytes: 1107149056, license: 'Apache-2.0'},
  {id: 'qwen3.5-2b-iq2m', file: 'Qwen3.5-2B-UD-IQ2_M.gguf', kind: 'chat', label: 'Qwen3.5 2B (2-bit IQ2_M)', repo: 'unsloth/Qwen3.5-2B-GGUF', revision: 'f6d5376be1edb4d416d56da11e5397a961aca8ae', path: 'Qwen3.5-2B-UD-IQ2_M.gguf', sha256: '7df5673b6c1a8efb3b5f5988a506d991ab936b3e00ad29f94e0f75cfbf8599da', bytes: 859857152, license: 'Apache-2.0'},
  {id: 'qwen3.5-0.8b-q4km', file: 'Qwen3.5-0.8B-Q4_K_M.gguf', kind: 'chat', label: 'Qwen3.5 0.8B (Q4_K_M)', repo: 'unsloth/Qwen3.5-0.8B-GGUF', revision: '6ab461498e2023f6e3c1baea90a8f0fe38ab64d0', path: 'Qwen3.5-0.8B-Q4_K_M.gguf', sha256: 'bd258782e35f7f458f8aced1adc053e6e92e89bc735ba3be89d38a06121dc517', bytes: 532517120, license: 'Apache-2.0'},
  {id: 'embeddinggemma-q8', file: 'embeddinggemma-300m-q8.gguf', kind: 'search', label: 'EmbeddingGemma 300M (Q8_0)', repo: 'ggml-org/embeddinggemma-300M-GGUF', revision: '0f741b5a6585bd53aeb15cd1372c56f2a0f65e12', path: 'embeddinggemma-300M-Q8_0.gguf', sha256: 'b5ce9d77a3fc4b3b39ccb5643c36777911cc4eb46a66962eadfa3f5f60490d63', bytes: 333590944, license: 'Gemma Terms of Use'},
  {id: 'minilm-f16', file: 'minilm-l6-v2-f16.gguf', kind: 'search', label: 'all-MiniLM-L6-v2 (F16)', repo: 'leliuga/all-MiniLM-L6-v2-GGUF', revision: 'ddf2e25d5b8530422e7b14aa39f33a657ff9aec0', path: 'all-MiniLM-L6-v2.F16.gguf', sha256: '797b70c4edf85907fe0a49eb85811256f65fa0f7bf52166b147fd16be2be4662', bytes: 45949216, license: 'Apache-2.0'},
  {id: 'whisper-base-en-q5', file: 'ggml-base.en-q5_1.bin', kind: 'voice', label: 'Whisper base.en (q5_1)', repo: 'ggerganov/whisper.cpp', revision: '5359861c739e955e79d9a303bcbc70fb988958b1', path: 'ggml-base.en-q5_1.bin', sha256: '4baf70dd0d7c4247ba2b81fafd9c01005ac77c2f9ef064e00dcf195d0e2fdd2f', bytes: 59721011, license: 'MIT'},
];

export const downloadUrl = (e: CatalogEntry) => `https://huggingface.co/${e.repo}/resolve/${e.revision}/${e.path}`;
export const byId = (id: string): CatalogEntry => {
  const e = CATALOG.find(x => x.id === id);
  if (!e) {
    throw new Error(`unknown catalog entry ${id}`);
  }
  return e;
};

export type RamTier = 'lean' | 'standard';
/**
 * Android reports ~3.6-3.9 GB total on a "4 GB" phone and ~5.5+ GB on a "6 GB" one; 5 000 MB splits them.
 * Phase 0/1 on a 4 GB emulator: the standard set peaks at ~2.3 GB app RSS and makes Android kill other apps.
 */
export const LEAN_BELOW_MB = 5000;
export const ramTier = (totalMb: number): RamTier => (totalMb > 0 && totalMb < LEAN_BELOW_MB ? 'lean' : 'standard');

export type ModelSet = {tier: RamTier; chat: CatalogEntry; search: CatalogEntry; voice: CatalogEntry; why: string};

/**
 * What to install for this phone. Lean: Phase 1 sweep arm "2b-q3km-1k-q8-minilm" was the first under the 2.2 GB RSS
 * target (1 904 MB) with unchanged accuracy (23/30 vs 23/30). Context size and KV-cache type barely change memory for
 * Qwen3.5 (only 1 in 4 layers has a KV cache), so both tiers keep the 2k context.
 * TODO(phase 1): confirm the lean chat model against the IQ2_M and 0.8B arms once the sweep has finished.
 */
export function recommendedSet(tier: RamTier): ModelSet {
  return tier === 'lean'
    ? {tier, chat: byId('qwen3.5-2b-q3km'), search: byId('minilm-f16'), voice: byId('whisper-base-en-q5'), why: 'Smaller files so answers fit in the memory of a 4 GB phone.'}
    : {tier, chat: byId('qwen3.5-2b-q4km'), search: byId('embeddinggemma-q8'), voice: byId('whisper-base-en-q5'), why: 'The most accurate set from the evaluation.'};
}

export const setEntries = (s: ModelSet): CatalogEntry[] => [s.search, s.chat, s.voice];

/** Entries of the set that are not installed yet (an installed file of the same name and size counts as present). */
export function missing(s: ModelSet, installed: {name: string; bytes: number}[]): CatalogEntry[] {
  return setEntries(s).filter(e => !installed.some(f => f.name === e.file && f.bytes === e.bytes));
}

export const totalBytes = (es: CatalogEntry[]) => es.reduce((n, e) => n + e.bytes, 0);

/** Free space to ask for: the files plus room for one .part copy being renamed and some margin for the database. */
export const spaceNeeded = (es: CatalogEntry[]) => totalBytes(es) + 300 * 1024 * 1024;
